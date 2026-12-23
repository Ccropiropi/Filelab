/**
 * FILELAB Unified Binary Container (.flab) Format v1
 *
 * Binary layout:
 *   [0..3]   Magic "FLAB" (0x46 0x4C 0x41 0x42)
 *   [4..5]   Version uint16 BE (1)
 *   [6]      Flags (bit0: encrypted, bit1: compressed, bit2: encryptedMeta, bit3: hasRecoveryWrap, bit4: chunked)
 *   [7..10]  outerHeaderLen uint32 BE
 *   [11..]   outerHeader UTF-8 JSON (only public routing info when encrypted; never sensitive filenames)
 *   [...]    metaBlockLen uint32 BE (for encryptedMeta: [12-byte iv][ciphertext]; else 0)
 *   [...]    payloadSection (framed AES-GCM chunks when encrypted, or raw payload bytes when unencrypted)
 */
import {
    buildMetaAad,
    decryptAesGcmBytes,
    decryptPayloadFramed,
    encryptAesGcmBytes,
    encryptPayloadFramed
} from "../engines/crypto/aes-gcm.js";
import {
    generateFileDek,
    getOrCreateActiveDeviceKey,
    rewrapDeviceKeyForDek,
    unwrapDek,
    wrapDek
} from "../engines/crypto/key-manager.js";
import { FormatMismatchError, toUint8Array, ValidationError } from "./validation.js";

export const FLAB_MAGIC = new Uint8Array([0x46, 0x4c, 0x41, 0x42]);
export const FLAB_VERSION = 1;

export const FLAB_FLAGS = {
    ENCRYPTED: 1 << 0,
    COMPRESSED: 1 << 1,
    ENCRYPTED_META: 1 << 2,
    HAS_RECOVERY: 1 << 3,
    CHUNKED: 1 << 4
};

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

function serializeContainerBytes({ flags, outerHeaderObj, encryptedMetaBlock, payloadChunks }) {
    const outerJsonBytes = new TextEncoder().encode(JSON.stringify(outerHeaderObj));
    const metaBytes = encryptedMetaBlock || new Uint8Array(0);
    const fixedHeader = new Uint8Array(11);
    fixedHeader.set(FLAB_MAGIC, 0);
    const dv = new DataView(fixedHeader.buffer);
    dv.setUint16(4, FLAB_VERSION, false);
    fixedHeader[6] = flags;
    dv.setUint32(7, outerJsonBytes.byteLength, false);

    const metaLenBuf = new Uint8Array(4);
    new DataView(metaLenBuf.buffer).setUint32(0, metaBytes.byteLength, false);

    return new Blob([fixedHeader, outerJsonBytes, metaLenBuf, metaBytes, ...payloadChunks], {
        type: "application/x-filelab"
    });
}

function parseContainerParts(bytes) {
    if (bytes.byteLength < 15) {
        throw new FormatMismatchError("File is too small to be a valid .flab container");
    }
    for (let i = 0; i < 4; i++) {
        if (bytes[i] !== FLAB_MAGIC[i]) {
            throw new FormatMismatchError("Missing FLAB container magic signature");
        }
    }
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const version = dv.getUint16(4, false);
    if (version !== FLAB_VERSION) {
        throw new FormatMismatchError(`Unsupported .flab format version ${version}`);
    }
    const flags = bytes[6];
    const outerHeaderLen = dv.getUint32(7, false);
    const outerStart = 11;
    const outerEnd = outerStart + outerHeaderLen;
    if (outerEnd + 4 > bytes.byteLength) {
        throw new FormatMismatchError("Corrupted .flab outer header length");
    }

    let outerHeader;
    try {
        outerHeader = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(outerStart, outerEnd)));
    } catch {
        throw new FormatMismatchError("Invalid JSON in .flab outer header");
    }

    const metaLen = dv.getUint32(outerEnd, false);
    const metaStart = outerEnd + 4;
    const metaEnd = metaStart + metaLen;
    if (metaEnd > bytes.byteLength) {
        throw new FormatMismatchError("Corrupted .flab metadata block length");
    }

    return {
        version,
        flags,
        outerHeader,
        metaBlock: bytes.subarray(metaStart, metaEnd),
        payloadSection: bytes.subarray(metaEnd),
        payloadOffset: metaEnd
    };
}

/**
 * Inspect only the unencrypted public outer header of a .flab file.
 */
export async function inspectFlabContainer(input) {
    const bytes = await toUint8Array(input);
    const parsed = parseContainerParts(bytes);
    return {
        version: parsed.version,
        flags: parsed.flags,
        encrypted: Boolean(parsed.flags & FLAB_FLAGS.ENCRYPTED),
        compressed: Boolean(parsed.flags & FLAB_FLAGS.COMPRESSED),
        hasEncryptedMetadata: Boolean(parsed.flags & FLAB_FLAGS.ENCRYPTED_META),
        hasRecoveryWrap: Boolean(parsed.flags & FLAB_FLAGS.HAS_RECOVERY),
        outerHeader: parsed.outerHeader,
        payloadByteLength: parsed.payloadSection.byteLength
    };
}

/**
 * Package an encrypted .flab container. Sensitive filename, MIME, original SHA-256,
 * and operation history are placed inside the AES-256-GCM encrypted metadata block.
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
    pbkdf2Iterations
}) {
    const devKey = deviceKeyRecord || await getOrCreateActiveDeviceKey();
    const fileId = crypto.randomUUID ? crypto.randomUUID() : `flab_${Date.now()}_${Math.random().toString(16).slice(2)}`;
    const dek = await generateFileDek();

    const { wrappedDevice, wrappedRecovery } = await wrapDek({
        dek,
        fileId,
        deviceKeyRecord: devKey,
        recoveryKey,
        pbkdf2Iterations
    });

    const privateManifest = {
        original_name: originalName || "untitled.bin",
        mime,
        extension,
        original_size: originalSize ?? (payloadBytes instanceof Blob ? payloadBytes.size : payloadBytes.byteLength),
        original_sha256: originalSha256 || null,
        compression,
        representation,
        operations,
        created_at: new Date().toISOString()
    };

    const metaPlain = new TextEncoder().encode(JSON.stringify(privateManifest));
    const metaEnc = await encryptAesGcmBytes(metaPlain, dek, buildMetaAad(fileId));
    const encryptedMetaBlock = concatUint8Arrays([metaEnc.iv, metaEnc.ciphertext]);

    const { frames, chunkCount, chunkSize } = await encryptPayloadFramed(payloadBytes, dek, fileId);

    const flags =
        FLAB_FLAGS.ENCRYPTED |
        FLAB_FLAGS.ENCRYPTED_META |
        FLAB_FLAGS.CHUNKED |
        (compression ? FLAB_FLAGS.COMPRESSED : 0) |
        (wrappedRecovery ? FLAB_FLAGS.HAS_RECOVERY : 0);

    // Public routing header strictly omits filenames, MIME types, and plaintext sizes
    const outerHeaderObj = {
        format: "FILELAB",
        version: FLAB_VERSION,
        fileId,
        algorithm: "AES-256-GCM",
        chunkSize,
        chunkCount,
        wrappedDekDevice: wrappedDevice,
        wrappedDekRecovery: wrappedRecovery
    };

    const containerBlob = serializeContainerBytes({
        flags,
        outerHeaderObj,
        encryptedMetaBlock,
        payloadChunks: frames
    });

    return {
        containerBlob,
        fileId,
        deviceKeyId: devKey.id,
        hasRecoveryWrap: Boolean(wrappedRecovery),
        outerHeader: outerHeaderObj
    };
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
    const payload = payloadBytes instanceof Blob ? payloadBytes : new Blob([await toUint8Array(payloadBytes)]);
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

    return {
        containerBlob: serializeContainerBytes({
            flags,
            outerHeaderObj,
            encryptedMetaBlock: null,
            payloadChunks: [payload]
        }),
        fileId,
        outerHeader: outerHeaderObj
    };
}

/**
 * Open and decrypt (or unpack) a .flab binary container.
 */
export async function openFlabContainer(containerInput, options = {}) {
    const bytes = await toUint8Array(containerInput);
    const parsed = parseContainerParts(bytes);
    const isEncrypted = Boolean(parsed.flags & FLAB_FLAGS.ENCRYPTED);

    if (!isEncrypted) {
        return {
            encrypted: false,
            outerHeader: parsed.outerHeader,
            manifest: parsed.outerHeader.payload || {},
            integrity: parsed.outerHeader.integrity || {},
            operations: parsed.outerHeader.operations || [],
            payloadBlob: new Blob([parsed.payloadSection], {
                type: parsed.outerHeader.payload?.mime || "application/octet-stream"
            })
        };
    }

    const { fileId, wrappedDekDevice, wrappedDekRecovery, chunkCount } = parsed.outerHeader;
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
    const metaPlainBytes = await decryptAesGcmBytes(metaCipher, metaIv, dek, buildMetaAad(fileId), "private metadata");
    const manifest = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(metaPlainBytes));

    const payloadBlob = await decryptPayloadFramed(parsed.payloadSection, dek, fileId, chunkCount);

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
    const bytes = await toUint8Array(containerInput);
    const parsed = parseContainerParts(bytes);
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

    return serializeContainerBytes({
        flags: parsed.flags,
        outerHeaderObj: updatedOuterHeader,
        encryptedMetaBlock: parsed.metaBlock,
        payloadChunks: [parsed.payloadSection]
    });
}
