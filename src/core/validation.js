/**
 * FILELAB Validation & Typed Error Contracts
 */

export class FilelabError extends Error {
    constructor(code, message, details = null) {
        super(message);
        this.name = this.constructor.name;
        this.code = code;
        this.details = details;
    }
}

export class ValidationError extends FilelabError {
    constructor(message, details = null) {
        super("VALIDATION_ERROR", message, details);
    }
}

export class FormatMismatchError extends FilelabError {
    constructor(message, details = null) {
        super("FORMAT_MISMATCH", message, details);
    }
}

export class MissingDeviceKeyError extends FilelabError {
    constructor(deviceKeyId, details = null) {
        super(
            "MISSING_DEVICE_KEY",
            `Device key "${deviceKeyId}" is missing from local storage. FILELAB will not generate a replacement key; provide your Recovery Key to decrypt.`,
            { deviceKeyId, ...details }
        );
        this.deviceKeyId = deviceKeyId;
    }
}

export class AuthenticationError extends FilelabError {
    constructor(message, details = null) {
        super("AUTHENTICATION_FAILED", message, details);
    }
}

export class IntegrityError extends FilelabError {
    constructor(message, details = null) {
        super("INTEGRITY_MISMATCH", message, details);
    }
}

export const ARTIFACT_STAGES = Object.freeze([
    "original_bytes",
    "textual_representation",
    "transformed_payload",
    "encrypted_payload",
    "reconstructed_output"
]);

/**
 * Validate a representation or compression adapter implements the standard contract.
 * @param {object} adapter
 */
export function validateAdapterContract(adapter) {
    if (!adapter || typeof adapter !== "object") {
        throw new ValidationError("Adapter must be a non-null object");
    }
    if (typeof adapter.id !== "string" || !adapter.id.trim()) {
        throw new ValidationError("Adapter missing string id");
    }
    if (typeof adapter.name !== "string" || !adapter.name.trim()) {
        throw new ValidationError(`Adapter "${adapter.id}" missing name`);
    }
    if (!Array.isArray(adapter.extensions)) {
        throw new ValidationError(`Adapter "${adapter.id}" extensions must be an array`);
    }
    if (typeof adapter.encode !== "function" || typeof adapter.decode !== "function") {
        throw new ValidationError(`Adapter "${adapter.id}" must implement encode() and decode()`);
    }
    if (typeof adapter.validate !== "function") {
        throw new ValidationError(`Adapter "${adapter.id}" must implement validate()`);
    }
    const caps = adapter.capabilities;
    if (!caps || typeof caps !== "object" || typeof caps.lossless !== "boolean" || typeof caps.executable !== "boolean") {
        throw new ValidationError(`Adapter "${adapter.id}" has invalid capabilities declaration`);
    }
    return true;
}

/**
 * Preserve Unicode characters while stripping directory traversal / OS-invalid characters
 * for safe browser download filenames. Original filename stays untouched in metadata.
 * @param {string} filename
 * @returns {string}
 */
export function sanitizeExportFilename(filename) {
    const raw = typeof filename === "string" ? filename : "filelab-output.bin";
    const base = raw.split(/[/\\]/).pop() || "filelab-output.bin";
    const cleaned = base.replace(/[\x00-\x1f<>:"|?*]/g, "_").trim();
    if (!cleaned || cleaned === "." || cleaned === "..") {
        return "filelab-output.bin";
    }
    return cleaned;
}

/**
 * Assert input text is a valid string for decoding.
 * @param {unknown} text
 * @param {string} formatName
 */
export function assertTextInput(text, formatName = "representation") {
    if (typeof text !== "string") {
        throw new ValidationError(`${formatName} input must be text`);
    }
}

/**
 * Normalize Blob/ArrayBuffer/Uint8Array into a Blob without unnecessary copies when already a Blob.
 * @param {Blob|Uint8Array|ArrayBuffer} data
 * @param {string} [mime]
 * @returns {Blob}
 */
export function toBlob(data, mime = "application/octet-stream") {
    if (typeof Blob !== "undefined" && data instanceof Blob) return data;
    if (data instanceof Uint8Array || data instanceof ArrayBuffer) {
        return new Blob([data], { type: mime });
    }
    throw new ValidationError("Expected Blob, Uint8Array, or ArrayBuffer");
}

export const DEFAULT_MAX_DECOMPRESSED_BYTES = 128 * 1024 * 1024; // 128 MiB default guard

export function resolveMaxDecompressedBytes(options = {}) {
    const raw = options?.maxOutputBytes;
    if (raw === undefined || raw === null) return DEFAULT_MAX_DECOMPRESSED_BYTES;
    if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0) {
        throw new ValidationError(`Invalid maxOutputBytes limit: ${raw}`);
    }
    return Math.floor(raw);
}

/**
 * Normalize input into Uint8Array.
 * @param {Blob|Uint8Array|ArrayBuffer} data
 * @returns {Promise<Uint8Array>}
 */
export async function toUint8Array(data) {
    if (data instanceof Uint8Array) return data;
    if (data instanceof ArrayBuffer) return new Uint8Array(data);
    if (typeof Blob !== "undefined" && data instanceof Blob) {
        return new Uint8Array(await data.arrayBuffer());
    }
    throw new ValidationError("Expected Blob, Uint8Array, or ArrayBuffer");
}
