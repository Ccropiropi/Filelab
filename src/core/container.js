/**
 * FILELAB Unified Binary Container (.flab) Format v1
 *
 * Binary layout:
 *   [0..3]   Magic "FLAB" (0x46 0x4C 0x41 0x42)
 *   [4..5]   Version uint16 BE (1)
 *   [6]      Flags (bit0: encrypted, bit1: compressed, bit2: encryptedMeta, bit3: hasRecoveryWrap, bit4: chunked)
 *   [7..10]  outerHeaderLen uint32 BE
 *   [11..]   outerHeader UTF-8 JSON (public routing fields only when encrypted)
 *   [...]    metaBlockLen uint32 BE ([12-byte iv][ciphertext] when encrypted; else 0)
 *   [...]    payloadSection (OPFS-streamed AES-GCM frames when encrypted, or raw payload bytes when plain)
 */
import {
    buildMetaAad,
    decryptAesGcmBytes,
    DEFAULT_CHUNK_SIZE,
    encryptAesGcmBytes,
    MAX_CHUNK_SIZE,
    MIN_CHUNK_SIZE,
    streamDecryptPayloadFromBlob,
    streamEncryptPayloadToSink
} from "../engines/crypto/aes-gcm.js";
import {
    generateFileDek,
    getOrCreateActiveDeviceKey,
    rewrapDeviceKeyForDek,
    strictBase64ToBytes,
    unwrapDek,
    validatePbkdf2Iterations,
    wrapDek
} from "../engines/crypto/key-manager.js";
import { opfsCreateTempStream } from "../storage/opfs.js";
import { FormatMismatchError, toBlob, ValidationError } from "./validation.js";

export const FLAB_MAGIC = new Uint8Array([0x46, 0x4c, 0x41, 0x42]);
export const FLAB_VERSION = 1;

export const FLAB_FLAGS = {
    ENCRYPTED: 1 << 0,
    COMPRESSED: 1 << 1,
    ENCRYPTED_META: 1 << 2,
    HAS_RECOVERY: 1 << 3,
    CHUNKED: 1 << 4
};

export const KNOWN_FLAGS_MASK =
    FLAB_FLAGS.ENCRYPTED |
    FLAB_FLAGS.COMPRESSED |
    FLAB_FLAGS.ENCRYPTED_META |
    FLAB_FLAGS.HAS_RECOVERY |
    FLAB_FLAGS.CHUNKED;

export const MAX_OUTER_HEADER_BYTES = 64 * 1024;
export const MAX_META_BLOCK_BYTES = 1024 * 1024;
export const MAX_CHUNK_COUNT = 100_000;
export const MAX_CONTAINER_PLAINTEXT_BYTES = 2 * 1024 * 1024 * 1024; // 2 GiB

function concatUint8Arrays(arrays) {
    let total = 0;
    for (const a of arrays) total += a.byteLength;
    const out = new Uint8Array(total);
    let offset = 0;
    for (const a of arrays) {
        out.set(a, offset);
        offset += a.byteLength;
    }
    return out;
}

function buildContainerPreamble({ flags, outerHeaderObj, encryptedMetaBlock }) {
    const outerJsonBytes = new TextEncoder().encode(JSON.stringify(outerHeaderObj));
    if (outerJsonBytes.byteLength > MAX_OUTER_HEADER_BYTES) {
        throw new ValidationError(`Outer header exceeds ${MAX_OUTER_HEADER_BYTES} bytes`);
    }
    const metaBytes = encryptedMetaBlock || new Uint8Array(0);
    if (metaBytes.byteLength > MAX_META_BLOCK_BYTES) {
        throw new ValidationError(`Metadata block exceeds ${MAX_META_BLOCK_BYTES} bytes`);
    }

    const fixedHeader = new Uint8Array(11);
    fixedHeader.set(FLAB_MAGIC, 0);
    const dv = new DataView(fixedHeader.buffer);
    dv.setUint16(4, FLAB_VERSION, false);
    fixedHeader[6] = flags;
    dv.setUint32(7, outerJsonBytes.byteLength, false);

    const metaLenBuf = new Uint8Array(4);
    new DataView(metaLenBuf.buffer).setUint32(0, metaBytes.byteLength, false);

    return concatUint8Arrays([fixedHeader, outerJsonBytes, metaLenBuf, metaBytes]);
}

function validateWrappedDeviceSchema(wd) {
    if (!wd || typeof wd !== "object" || Array.isArray(wd)) {
        throw new FormatMismatchError("Missing or invalid wrappedDekDevice object");
    }
    if (typeof wd.deviceKeyId !== "string" || !wd.deviceKeyId || wd.deviceKeyId.length > 128) {
        throw new FormatMismatchError("Invalid wrappedDekDevice.deviceKeyId");
    }
    strictBase64ToBytes(wd.iv, "wrappedDekDevice.iv", { exactLength: 12 });
    strictBase64ToBytes(wd.ciphertext, "wrappedDekDevice.ciphertext", { minLength: 32, maxLength: 128 });
}

function validateWrappedRecoverySchema(wr) {
    if (!wr || typeof wr !== "object" || Array.isArray(wr)) {
        throw new FormatMismatchError("Missing or invalid wrappedDekRecovery object");
    }
    if (wr.kdf !== "PBKDF2-SHA-256") {
        throw new FormatMismatchError(`Unsupported recovery KDF "${wr.kdf}"`);
    }
    validatePbkdf2Iterations(wr.iterations);
    strictBase64ToBytes(wr.salt, "wrappedDekRecovery.salt", { minLength: 16, maxLength: 64 });
    strictBase64ToBytes(wr.iv, "wrappedDekRecovery.iv", { exactLength: 12 });
    strictBase64ToBytes(wr.ciphertext, "wrappedDekRecovery.ciphertext", { minLength: 32, maxLength: 128 });
}

function validateOuterHeaderSchema(flags, outerHeader, payloadByteLength) {
    if (!outerHeader || typeof outerHeader !== "object" || Array.isArray(outerHeader)) {
        throw new FormatMismatchError(".flab outer header must be a JSON object");
    }
    if (outerHeader.format !== "FILELAB" || outerHeader.version !== FLAB_VERSION) {
        throw new FormatMismatchError("Invalid .flab outer header format or version");
    }
    if (typeof outerHeader.fileId !== "string" || !outerHeader.fileId || outerHeader.fileId.length > 128) {
        throw new FormatMismatchError("Invalid .flab outer header fileId");
    }

    const isEncrypted = Boolean(flags & FLAB_FLAGS.ENCRYPTED);
    if (!isEncrypted) {
        if (!outerHeader.payload || typeof outerHeader.payload !== "object") {
            throw new FormatMismatchError("Unencrypted .flab outer header missing payload metadata");
        }
        return;
    }

    if (!(flags & FLAB_FLAGS.ENCRYPTED_META) || !(flags & FLAB_FLAGS.CHUNKED)) {
        throw new FormatMismatchError("Encrypted .flab missing required ENCRYPTED_META or CHUNKED flag");
    }
    if (outerHeader.algorithm !== "AES-256-GCM") {
        throw new FormatMismatchError(`Unsupported .flab cipher algorithm "${outerHeader.algorithm}"`);
    }
    if (!Number.isInteger(outerHeader.chunkSize) || outerHeader.chunkSize < MIN_CHUNK_SIZE || outerHeader.chunkSize > MAX_CHUNK_SIZE) {
        throw new FormatMismatchError(`Invalid .flab chunkSize (${outerHeader.chunkSize})`);
    }
    if (!Number.isInteger(outerHeader.chunkCount) || outerHeader.chunkCount < 1 || outerHeader.chunkCount > MAX_CHUNK_COUNT) {
        throw new FormatMismatchError(`Invalid .flab chunkCount (${outerHeader.chunkCount})`);
    }
    // Each AES-GCM frame requires at least 12 (iv) + 4 (len) + 16 (tag) = 32 bytes
    if (outerHeader.chunkCount * 32 > payloadByteLength) {
        throw new FormatMismatchError(
            `Declared chunkCount (${outerHeader.chunkCount}) exceeds physical payload capacity (${payloadByteLength} bytes)`
        );
    }

    validateWrappedDeviceSchema(outerHeader.wrappedDekDevice);

    const hasRecoveryFlag = Boolean(flags & FLAB_FLAGS.HAS_RECOVERY);
    const hasRecoveryObj = outerHeader.wrappedDekRecovery !== null && outerHeader.wrappedDekRecovery !== undefined;
    if (hasRecoveryFlag !== hasRecoveryObj) {
        throw new FormatMismatchError("Mismatch between HAS_RECOVERY flag and wrappedDekRecovery field");
    }
    if (hasRecoveryObj) {
        validateWrappedRecoverySchema(outerHeader.wrappedDekRecovery);
    }
}

function validatePrivateManifestSchema(manifest, outerHeader) {
    if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
        throw new FormatMismatchError("Decrypted .flab manifest is not a valid JSON object");
    }
    if (typeof manifest.original_name !== "string" || !manifest.original_name) {
        throw new FormatMismatchError("Decrypted .flab manifest missing original_name");
    }
    if (typeof manifest.mime !== "string") {
        throw new FormatMismatchError("Decrypted .flab manifest missing mime");
    }
    if (manifest.original_size !== undefined && (!Number.isInteger(manifest.original_size) || manifest.original_size < 0)) {
        throw new FormatMismatchError("Invalid original_size in decrypted .flab manifest");
    }
    if (manifest.original_sha256 !== null && manifest.original_sha256 !== undefined && !/^[0-9a-f]{64}$/i.test(manifest.original_sha256)) {
        throw new FormatMismatchError("Invalid original_sha256 format in decrypted .flab manifest");
    }
    if (manifest.compression !== null && manifest.compression !== undefined && typeof manifest.compression !== "string") {
        throw new FormatMismatchError("Invalid compression field in decrypted .flab manifest");
    }
    if (manifest.kdfParams && outerHeader.wrappedDekRecovery) {
        if (
            manifest.kdfParams.kdf !== outerHeader.wrappedDekRecovery.kdf ||
            manifest.kdfParams.iterations !== outerHeader.wrappedDekRecovery.iterations ||
            manifest.kdfParams.salt !== outerHeader.wrappedDekRecovery.salt
        ) {
            throw new FormatMismatchError("Outer KDF parameters do not match authenticated private manifest");
        }
    }
}

/**
 * Parse only the fixed header, outer JSON header, and encrypted metadata slice from a container Blob
 * without reading the payload section into memory.
 */
async function parseContainerHeaderFromBlob(containerInput) {
    const blob = toBlob(containerInput);
    const totalSize = blob.size;
    if (totalSize < 15) {
        throw new FormatMismatchError("File is too small to be a valid .flab container");
    }

    const headBuf = await blob.slice(0, 11).arrayBuffer();
    const head = new Uint8Array(headBuf);
    for (let i = 0; i < 4; i++) {
        if (head[i] !== FLAB_MAGIC[i]) {
            throw new FormatMismatchError("Missing FLAB container magic signature");
        }
    }
    const dv = new DataView(headBuf);
    const version = dv.getUint16(4, false);
    if (version !== FLAB_VERSION) {
        throw new FormatMismatchError(`Unsupported .flab format version ${version}`);
    }
    const flags = head[6];
    if ((flags & ~KNOWN_FLAGS_MASK) !== 0) {
        throw new FormatMismatchError(`Unknown .flab container flags: 0x${flags.toString(16)}`);
    }

    const outerHeaderLen = dv.getUint32(7, false);
    if (outerHeaderLen === 0 || outerHeaderLen > MAX_OUTER_HEADER_BYTES) {
        throw new FormatMismatchError(`Invalid .flab outer header length (${outerHeaderLen})`);
    }

    const outerStart = 11;
    const outerEnd = outerStart + outerHeaderLen;
    if (outerEnd + 4 > totalSize) {
        throw new FormatMismatchError("Corrupted .flab outer header length exceeds container size");
    }

    const outerBuf = await blob.slice(outerStart, outerEnd).arrayBuffer();
    let outerHeader;
    try {
        outerHeader = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(outerBuf));
    } catch {
        throw new FormatMismatchError("Invalid JSON in .flab outer header");
    }

    const metaLenBuf = await blob.slice(outerEnd, outerEnd + 4).arrayBuffer();
    const metaLen = new DataView(metaLenBuf).getUint32(0, false);
    if (metaLen > MAX_META_BLOCK_BYTES) {
        throw new FormatMismatchError(`Invalid .flab metadata block length (${metaLen})`);
    }

    const metaStart = outerEnd + 4;
    const metaEnd = metaStart + metaLen;
    if (metaEnd > totalSize) {
        throw new FormatMismatchError("Corrupted .flab metadata block length exceeds container size");
    }

    const payloadByteLength = totalSize - metaEnd;
    validateOuterHeaderSchema(flags, outerHeader, payloadByteLength);

    const metaBlock = metaLen > 0
        ? new Uint8Array(await blob.slice(metaStart, metaEnd).arrayBuffer())
        : new Uint8Array(0);

    return {
        blob,
        version,
        flags,
        outerHeader,
        metaBlock,
        payloadOffset: metaEnd,
        payloadByteLength
    };
}

/**
 * Inspect only the unencrypted public outer header of a .flab file.
 */
export async function inspectFlabContainer(input) {
    const parsed = await parseContainerHeaderFromBlob(input);
    return {
        version: parsed.version,
        flags: parsed.flags,
        encrypted: Boolean(parsed.flags & FLAB_FLAGS.ENCRYPTED),
        compressed: Boolean(parsed.flags & FLAB_FLAGS.COMPRESSED),
        hasEncryptedMetadata: Boolean(parsed.flags & FLAB_FLAGS.ENCRYPTED_META),
        hasRecoveryWrap: Boolean(parsed.flags & FLAB_FLAGS.HAS_RECOVERY),
        outerHeader: parsed.outerHeader,
        payloadByteLength: parsed.payloadByteLength
    };
}

/**
 * Package an encrypted .flab container via incremental OPFS streaming.
 * Sensitive filename, MIME, original SHA-256, and operation history stay encrypted inside metaBlock.
 */
export async function createEncryptedFlabContainer({
    payloadBytes,
    originalName,
    mime = "application/octet-stream",
    extension = "",
    originalSize,
    originalSha256,
    compression = null,
    representation = null,
    operations = [],
    recoveryKey = null,
    deviceKeyRecord = null,
    pbkdf2Iterations,
    chunkSize = DEFAULT_CHUNK_SIZE
}) {
    const payloadBlob = toBlob(payloadBytes);
    if (payloadBlob.size > MAX_CONTAINER_PLAINTEXT_BYTES) {
        throw new ValidationError(`Payload exceeds maximum container limit (${MAX_CONTAINER_PLAINTEXT_BYTES} bytes)`);
    }
    if (!Number.isInteger(chunkSize) || chunkSize < MIN_CHUNK_SIZE || chunkSize > MAX_CHUNK_SIZE) {
        throw new ValidationError(`Invalid chunkSize (${chunkSize})`);
    }

    const devKey = deviceKeyRecord || await getOrCreateActiveDeviceKey();
    const fileId = crypto.randomUUID ? crypto.randomUUID() : `flab_${Date.now()}_${Math.random().toString(16).slice(2)}`;
    const dek = await generateFileDek();

    const { wrappedDevice, wrappedRecovery, recoveryKdfParams } = await wrapDek({
        dek,
        fileId,
        deviceKeyRecord: devKey,
        recoveryKey,
        pbkdf2Iterations
    });

    const chunkCount = payloadBlob.size === 0 ? 1 : Math.ceil(payloadBlob.size / chunkSize);
    const algorithm = "AES-256-GCM";

    const privateManifest = {
        original_name: originalName || "untitled.bin",
        mime,
        extension,
        original_size: originalSize ?? payloadBlob.size,
        original_sha256: originalSha256 || null,
        compression,
        representation,
        kdfParams: recoveryKdfParams,
        operations,
        created_at: new Date().toISOString()
    };

    const metaPlain = new TextEncoder().encode(JSON.stringify(privateManifest));
    const metaAad = buildMetaAad(fileId, { algorithm, chunkSize, chunkCount });
    const metaEnc = await encryptAesGcmBytes(metaPlain, dek, metaAad);
    const encryptedMetaBlock = concatUint8Arrays([metaEnc.iv, metaEnc.ciphertext]);

    const flags =
        FLAB_FLAGS.ENCRYPTED |
        FLAB_FLAGS.ENCRYPTED_META |
        FLAB_FLAGS.CHUNKED |
        (compression ? FLAB_FLAGS.COMPRESSED : 0) |
        (wrappedRecovery ? FLAB_FLAGS.HAS_RECOVERY : 0);

    const outerHeaderObj = {
        format: "FILELAB",
        version: FLAB_VERSION,
        fileId,
        algorithm,
        chunkSize,
        chunkCount,
        wrappedDekDevice: wrappedDevice,
        wrappedDekRecovery: wrappedRecovery
    };

    const preamble = buildContainerPreamble({ flags, outerHeaderObj, encryptedMetaBlock });
    const sink = await opfsCreateTempStream("flab_enc", "temp");

    try {
        await sink.write(preamble);
        await streamEncryptPayloadToSink(payloadBlob, dek, fileId, sink, chunkSize);
        const containerBlob = await sink.closeAndGetFile();

        return {
            containerBlob,
            fileId,
            deviceKeyId: devKey.id,
            hasRecoveryWrap: Boolean(wrappedRecovery),
            outerHeader: outerHeaderObj
        };
    } catch (err) {
        await sink.abortAndCleanup();
        throw err;
    }
}

/**
 * Package an unencrypted portable .flab container.
 */
export async function createPlainFlabContainer({
    payloadBytes,
    originalName,
    mime = "application/octet-stream",
    compression = null,
    representation = null,
    originalSha256 = null,
    operations = []
}) {
    const payload = toBlob(payloadBytes);
    const fileId = crypto.randomUUID ? crypto.randomUUID() : `flab_${Date.now()}_${Math.random().toString(16).slice(2)}`;
    const flags = compression ? FLAB_FLAGS.COMPRESSED : 0;
    const outerHeaderObj = {
        format: "FILELAB",
        version: FLAB_VERSION,
        fileId,
        payload: {
            original_name: originalName || "untitled.bin",
            mime,
            compression,
            encryption: null,
            representation
        },
        integrity: {
            algorithm: "SHA-256",
            original_sha256: originalSha256
        },
        operations,
        created_at: new Date().toISOString()
    };

    const preamble = buildContainerPreamble({ flags, outerHeaderObj, encryptedMetaBlock: null });
    return {
        containerBlob: new Blob([preamble, payload], { type: "application/x-filelab" }),
        fileId,
        outerHeader: outerHeaderObj
    };
}

/**
 * Open and decrypt (or unpack) a .flab binary container using incremental OPFS streaming.
 */
export async function openFlabContainer(containerInput, options = {}) {
    const parsed = await parseContainerHeaderFromBlob(containerInput);
    const isEncrypted = Boolean(parsed.flags & FLAB_FLAGS.ENCRYPTED);

    if (!isEncrypted) {
        return {
            encrypted: false,
            outerHeader: parsed.outerHeader,
            manifest: {
                ...(parsed.outerHeader.payload || {}),
                original_sha256: parsed.outerHeader.integrity?.original_sha256 || null
            },
            integrity: parsed.outerHeader.integrity || {},
            operations: parsed.outerHeader.operations || [],
            payloadBlob: parsed.blob.slice(
                parsed.payloadOffset,
                parsed.blob.size,
                parsed.outerHeader.payload?.mime || "application/octet-stream"
            )
        };
    }

    const { fileId, algorithm, chunkSize, chunkCount, wrappedDekDevice, wrappedDekRecovery } = parsed.outerHeader;
    const dek = await unwrapDek({
        fileId,
        wrappedDevice: wrappedDekDevice,
        wrappedRecovery: wrappedDekRecovery,
        recoveryKey: options.recoveryKey || null
    });

    if (parsed.metaBlock.byteLength < 13) {
        throw new FormatMismatchError("Encrypted .flab missing encrypted metadata block");
    }
    const metaIv = parsed.metaBlock.subarray(0, 12);
    const metaCipher = parsed.metaBlock.subarray(12);
    const metaAad = buildMetaAad(fileId, { algorithm, chunkSize, chunkCount });
    const metaPlainBytes = await decryptAesGcmBytes(metaCipher, metaIv, dek, metaAad, "private metadata");

    let manifest;
    try {
        manifest = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(metaPlainBytes));
    } catch {
        throw new FormatMismatchError("Decrypted .flab manifest contains invalid JSON or UTF-8");
    }
    validatePrivateManifestSchema(manifest, parsed.outerHeader);

    const { file: payloadBlob } = await streamDecryptPayloadFromBlob(
        parsed.blob,
        parsed.payloadOffset,
        dek,
        fileId,
        chunkCount,
        chunkSize
    );

    return {
        encrypted: true,
        fileId,
        outerHeader: parsed.outerHeader,
        manifest,
        operations: manifest.operations || [],
        payloadBlob
    };
}

/**
 * Rotate the Device Key wrapper on an existing encrypted .flab container
 * WITHOUT touching or re-encrypting the encrypted metadata or payload section.
 */
export async function rotateContainerDeviceKey(containerInput, newDeviceKeyRecord, options = {}) {
    const parsed = await parseContainerHeaderFromBlob(containerInput);
    if (!(parsed.flags & FLAB_FLAGS.ENCRYPTED)) {
        throw new ValidationError("Cannot rotate device key on an unencrypted .flab container");
    }
    const { fileId, wrappedDekDevice, wrappedDekRecovery } = parsed.outerHeader;
    const dek = await unwrapDek({
        fileId,
        wrappedDevice: wrappedDekDevice,
        wrappedRecovery: wrappedDekRecovery,
        recoveryKey: options.recoveryKey || null
    });

    const newWrappedDevice = await rewrapDeviceKeyForDek({
        dek,
        fileId,
        newDeviceKeyRecord
    });

    const updatedOuterHeader = {
        ...parsed.outerHeader,
        wrappedDekDevice: newWrappedDevice
    };

    const preamble = buildContainerPreamble({
        flags: parsed.flags,
        outerHeaderObj: updatedOuterHeader,
        encryptedMetaBlock: parsed.metaBlock
    });

    return new Blob([preamble, parsed.blob.slice(parsed.payloadOffset)], {
        type: "application/x-filelab"
    });
}
