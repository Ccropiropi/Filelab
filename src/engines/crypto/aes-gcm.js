/**
 * FILELAB AES-256-GCM Authenticated Encryption Engine
 * Supports true incremental OPFS streaming encryption and decryption so only
 * one chunk buffer (~4 MiB) resides on the JS heap at a time.
 */
import { AuthenticationError, toBlob, ValidationError } from "../../core/validation.js";
import { opfsCreateTempStream } from "../../storage/opfs.js";

export const DEFAULT_CHUNK_SIZE = 4 * 1024 * 1024; // 4 MiB chunks
export const MIN_CHUNK_SIZE = 64 * 1024;
export const MAX_CHUNK_SIZE = 16 * 1024 * 1024;
const GCM_TAG_BYTES = 16;

export function buildChunkAad(fileId, chunkIndex, isFinal) {
    return new TextEncoder().encode(`FLAB-DATA-v1|${fileId}|${chunkIndex}|${isFinal ? 1 : 0}`);
}

export function buildMetaAad(fileId, { algorithm = "AES-256-GCM", chunkSize = DEFAULT_CHUNK_SIZE, chunkCount = 1 } = {}) {
    return new TextEncoder().encode(`FLAB-META-v1|${fileId}|${algorithm}|${chunkSize}|${chunkCount}`);
}

export async function encryptAesGcmBytes(plaintextBytes, dek, aadBytes) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const cipherBuf = await crypto.subtle.encrypt(
        {
            name: "AES-GCM",
            iv,
            additionalData: aadBytes,
            tagLength: 128
        },
        dek,
        plaintextBytes
    );
    return {
        iv,
        ciphertext: new Uint8Array(cipherBuf)
    };
}

export async function decryptAesGcmBytes(ciphertextBytes, iv, dek, aadBytes, contextLabel = "payload") {
    try {
        const plainBuf = await crypto.subtle.decrypt(
            {
                name: "AES-GCM",
                iv,
                additionalData: aadBytes,
                tagLength: 128
            },
            dek,
            ciphertextBytes
        );
        return new Uint8Array(plainBuf);
    } catch {
        throw new AuthenticationError(
            `AES-256-GCM authentication failed on ${contextLabel}: wrong key or modified ciphertext/header`
        );
    }
}

/**
 * Incrementally read one chunk from Blob/Uint8Array, encrypt with AES-256-GCM,
 * and write framed output directly into an OPFS (or fallback) stream sink.
 */
export async function streamEncryptPayloadToSink(input, dek, fileId, sink, chunkSize = DEFAULT_CHUNK_SIZE) {
    if (!Number.isInteger(chunkSize) || chunkSize < MIN_CHUNK_SIZE || chunkSize > MAX_CHUNK_SIZE) {
        throw new ValidationError(`Invalid chunkSize ${chunkSize}`);
    }
    const blob = toBlob(input);
    const total = blob.size;
    let chunkCount = 0;

    if (total === 0) {
        const aad = buildChunkAad(fileId, 0, true);
        const { iv, ciphertext } = await encryptAesGcmBytes(new Uint8Array(0), dek, aad);
        const frame = new Uint8Array(16 + ciphertext.byteLength);
        frame.set(iv, 0);
        new DataView(frame.buffer).setUint32(12, ciphertext.byteLength, false);
        frame.set(ciphertext, 16);
        await sink.write(frame);
        chunkCount = 1;
    } else {
        for (let offset = 0; offset < total; offset += chunkSize) {
            const end = Math.min(offset + chunkSize, total);
            const isFinal = end >= total;
            const plainChunk = new Uint8Array(await blob.slice(offset, end).arrayBuffer());
            const aad = buildChunkAad(fileId, chunkCount, isFinal);
            const { iv, ciphertext } = await encryptAesGcmBytes(plainChunk, dek, aad);
            const frame = new Uint8Array(16 + ciphertext.byteLength);
            frame.set(iv, 0);
            new DataView(frame.buffer).setUint32(12, ciphertext.byteLength, false);
            frame.set(ciphertext, 16);
            await sink.write(frame);
            chunkCount++;
        }
    }

    return { chunkCount, chunkSize };
}

/**
 * Incrementally decrypt framed AES-256-GCM payload directly from a container Blob slice
 * into a temporary OPFS stream, exposing the file ONLY after every chunk & finality check passes.
 */
export async function streamDecryptPayloadFromBlob(
    containerInput,
    payloadOffset,
    dek,
    fileId,
    expectedChunkCount,
    chunkSize = DEFAULT_CHUNK_SIZE
) {
    const containerBlob = toBlob(containerInput);
    const containerSize = containerBlob.size;

    if (payloadOffset >= containerSize) {
        throw new AuthenticationError("Encrypted container payload section is empty");
    }

    const sink = await opfsCreateTempStream("flab_dec", "temp");
    let pos = payloadOffset;
    let chunkIndex = 0;
    const maxFrameCipherLen = chunkSize + GCM_TAG_BYTES;

    try {
        while (pos < containerSize) {
            if (pos + 16 > containerSize) {
                throw new AuthenticationError("Truncated encrypted payload frame header");
            }
            const hdrBuf = await containerBlob.slice(pos, pos + 16).arrayBuffer();
            const hdrBytes = new Uint8Array(hdrBuf);
            const iv = hdrBytes.subarray(0, 12);
            const cipherLen = new DataView(hdrBuf).getUint32(12, false);
            pos += 16;

            if (cipherLen < GCM_TAG_BYTES || cipherLen > maxFrameCipherLen) {
                throw new AuthenticationError(
                    `Invalid encrypted frame size ${cipherLen} (expected ${GCM_TAG_BYTES}..${maxFrameCipherLen})`
                );
            }
            if (pos + cipherLen > containerSize) {
                throw new AuthenticationError("Truncated encrypted payload frame ciphertext");
            }

            const cipherBuf = await containerBlob.slice(pos, pos + cipherLen).arrayBuffer();
            pos += cipherLen;

            const isFinal = pos === containerSize;
            const aad = buildChunkAad(fileId, chunkIndex, isFinal);
            const plain = await decryptAesGcmBytes(new Uint8Array(cipherBuf), iv, dek, aad, `chunk #${chunkIndex}`);
            await sink.write(plain);
            chunkIndex++;
        }

        if (expectedChunkCount !== undefined && chunkIndex !== expectedChunkCount) {
            throw new AuthenticationError(
                `Payload chunk count mismatch: expected ${expectedChunkCount}, got ${chunkIndex}`
            );
        }

        const file = await sink.closeAndGetFile();
        return { file, cleanup: sink.cleanup };
    } catch (err) {
        await sink.abortAndCleanup();
        throw err;
    }
}
