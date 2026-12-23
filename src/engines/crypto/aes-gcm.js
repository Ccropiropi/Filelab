/**
 * FILELAB AES-256-GCM Authenticated Encryption Engine
 * Enforces unique CSPRNG 96-bit nonces per operation & per chunk, with strict AAD binding.
 */
import { AuthenticationError, toUint8Array } from "../../core/validation.js";

const DEFAULT_CHUNK_SIZE = 4 * 1024 * 1024; // 4 MiB chunks

export function buildChunkAad(fileId, chunkIndex, isFinal) {
    return new TextEncoder().encode(`FLAB-DATA-v1|${fileId}|${chunkIndex}|${isFinal ? 1 : 0}`);
}

export function buildMetaAad(fileId) {
    return new TextEncoder().encode(`FLAB-META-v1|${fileId}`);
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
 * Encrypt arbitrary Blob or Uint8Array into framed AES-256-GCM chunks:
 * Each frame: [nonce (12 bytes)][cipherLen (uint32 BE)][ciphertext+tag (cipherLen bytes)]
 */
export async function encryptPayloadFramed(input, dek, fileId, chunkSize = DEFAULT_CHUNK_SIZE) {
    const blob = input instanceof Blob ? input : new Blob([await toUint8Array(input)]);
    const total = blob.size;
    const frames = [];
    let chunkCount = 0;

    if (total === 0) {
        const aad = buildChunkAad(fileId, 0, true);
        const { iv, ciphertext } = await encryptAesGcmBytes(new Uint8Array(0), dek, aad);
        const frame = new Uint8Array(12 + 4 + ciphertext.byteLength);
        frame.set(iv, 0);
        new DataView(frame.buffer).setUint32(12, ciphertext.byteLength, false);
        frame.set(ciphertext, 16);
        frames.push(frame);
        chunkCount = 1;
    } else {
        for (let offset = 0; offset < total; offset += chunkSize) {
            const end = Math.min(offset + chunkSize, total);
            const isFinal = end >= total;
            const plainChunk = new Uint8Array(await blob.slice(offset, end).arrayBuffer());
            const aad = buildChunkAad(fileId, chunkCount, isFinal);
            const { iv, ciphertext } = await encryptAesGcmBytes(plainChunk, dek, aad);
            const frame = new Uint8Array(12 + 4 + ciphertext.byteLength);
            frame.set(iv, 0);
            new DataView(frame.buffer).setUint32(12, ciphertext.byteLength, false);
            frame.set(ciphertext, 16);
            frames.push(frame);
            chunkCount++;
        }
    }

    return { frames, chunkCount, chunkSize };
}

/**
 * Decrypt framed AES-256-GCM payload section, verifying chunk count, order, and finality.
 */
export async function decryptPayloadFramed(payloadBytes, dek, fileId, expectedChunkCount) {
    const dv = new DataView(payloadBytes.buffer, payloadBytes.byteOffset, payloadBytes.byteLength);
    let pos = 0;
    const plainParts = [];
    let chunkIndex = 0;

    while (pos < payloadBytes.byteLength) {
        if (pos + 16 > payloadBytes.byteLength) {
            throw new AuthenticationError("Truncated encrypted payload frame header");
        }
        const iv = payloadBytes.subarray(pos, pos + 12);
        const cipherLen = dv.getUint32(pos + 12, false);
        pos += 16;
        if (pos + cipherLen > payloadBytes.byteLength) {
            throw new AuthenticationError("Truncated encrypted payload frame ciphertext");
        }
        const cipherChunk = payloadBytes.subarray(pos, pos + cipherLen);
        pos += cipherLen;

        const isFinal = pos === payloadBytes.byteLength;
        const aad = buildChunkAad(fileId, chunkIndex, isFinal);
        const plain = await decryptAesGcmBytes(cipherChunk, iv, dek, aad, `chunk #${chunkIndex}`);
        plainParts.push(plain);
        chunkIndex++;
    }

    if (expectedChunkCount !== undefined && chunkIndex !== expectedChunkCount) {
        throw new AuthenticationError(
            `Payload chunk count mismatch: expected ${expectedChunkCount}, got ${chunkIndex}`
        );
    }

    return new Blob(plainParts, { type: "application/octet-stream" });
}
