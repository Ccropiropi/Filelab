/**
 * FILELAB Hybrid Key Management System
 * 1. Device-local Key (Primary): Non-extractable AES-GCM-256 CryptoKey stored in IndexedDB.
 * 2. Recovery Key (Optional): 256-bit offline CSPRNG secret exported as FLAB-... Base32, never stored with files.
 * 3. File Encryption Key (DEK): Per-file 256-bit AES-GCM CryptoKey wrapped by Device Key & optional Recovery Key.
 */
import { idbDelete, idbGet, idbGetAll, idbPut } from "../../storage/idb.js";
import { AuthenticationError, MissingDeviceKeyError, ValidationError } from "../../core/validation.js";

const ACTIVE_DEVICE_KEY_SETTING = "active_device_key_id";
const B32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export const MIN_PBKDF2_ITERATIONS = 10_000;
export const DEFAULT_PBKDF2_ITERATIONS = 600_000;
export const MAX_PBKDF2_ITERATIONS = 2_000_000;

function bytesToBase64(bytes) {
    let bin = "";
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
}

export function strictBase64ToBytes(b64, label, { exactLength = null, minLength = 0, maxLength = 4096 } = {}) {
    if (typeof b64 !== "string" || !b64.length) {
        throw new ValidationError(`Missing or non-string ${label}`);
    }
    let bin;
    try {
        bin = atob(b64);
    } catch {
        throw new ValidationError(`Invalid base64 encoding in ${label}`);
    }
    if (exactLength !== null && bin.length !== exactLength) {
        throw new ValidationError(`${label} length must be ${exactLength} bytes, got ${bin.length}`);
    }
    if (bin.length < minLength || bin.length > maxLength) {
        throw new ValidationError(`${label} length (${bin.length}) outside valid bounds [${minLength}, ${maxLength}]`);
    }
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
}

export function validatePbkdf2Iterations(iterations) {
    if (typeof iterations !== "number" || !Number.isInteger(iterations)) {
        throw new ValidationError("PBKDF2 iteration count must be an integer");
    }
    if (iterations < MIN_PBKDF2_ITERATIONS || iterations > MAX_PBKDF2_ITERATIONS) {
        throw new ValidationError(
            `PBKDF2 iteration count (${iterations}) outside allowed range [${MIN_PBKDF2_ITERATIONS}, ${MAX_PBKDF2_ITERATIONS}]`
        );
    }
    return iterations;
}

function formatRecoverySecret(rawBytes) {
    let bits = 0;
    let val = 0;
    let chars = "";
    for (let i = 0; i < rawBytes.length; i++) {
        val = (val << 8) | rawBytes[i];
        bits += 8;
        while (bits >= 5) {
            bits -= 5;
            chars += B32_ALPHABET[(val >>> bits) & 31];
        }
    }
    if (bits > 0) chars += B32_ALPHABET[(val << (5 - bits)) & 31];
    const groups = chars.match(/.{1,4}/g) || [];
    return "FLAB-" + groups.join("-");
}

function parseRecoverySecretBytes(recoveryString) {
    if (typeof recoveryString !== "string" || !recoveryString.trim()) {
        throw new ValidationError("Recovery key string is required");
    }
    const normalized = recoveryString.trim().toUpperCase().replace(/^FLAB-?/, "").replace(/[\s-]+/g, "");
    if (!normalized) throw new ValidationError("Invalid recovery key format");
    return new TextEncoder().encode(normalized);
}

async function deriveRecoveryKek(recoveryString, saltBytes, iterations = DEFAULT_PBKDF2_ITERATIONS) {
    const validIterations = validatePbkdf2Iterations(iterations);
    const secretBytes = parseRecoverySecretBytes(recoveryString);
    const baseKey = await crypto.subtle.importKey("raw", secretBytes, "PBKDF2", false, ["deriveKey"]);
    return crypto.subtle.deriveKey(
        { name: "PBKDF2", salt: saltBytes, iterations: validIterations, hash: "SHA-256" },
        baseKey,
        { name: "AES-GCM", length: 256 },
        false,
        ["wrapKey", "unwrapKey"]
    );
}

function buildDeviceWrapAad(fileId, deviceKeyId) {
    return new TextEncoder().encode(`FILELAB-WRAP-v1|${fileId}|device:${deviceKeyId}`);
}

function buildRecoveryWrapAad(fileId, kdf, iterations, saltB64) {
    return new TextEncoder().encode(`FILELAB-WRAP-v1|${fileId}|recovery|${kdf}|${iterations}|${saltB64}`);
}

/**
 * Generate a fresh non-extractable Device Key and persist in IndexedDB.
 */
export async function createDeviceKeyRecord(label = "Primary Device Key") {
    const key = await crypto.subtle.generateKey(
        { name: "AES-GCM", length: 256 },
        false,
        ["wrapKey", "unwrapKey"]
    );
    const id = crypto.randomUUID ? crypto.randomUUID() : `dk_${Date.now()}_${Math.random().toString(16).slice(2, 10)}`;
    const record = {
        id,
        type: "device-kek",
        label,
        algorithm: "AES-GCM-256",
        extractable: false,
        key,
        createdAt: new Date().toISOString()
    };
    await idbPut("keys", record);
    await idbPut("settings", { key: ACTIVE_DEVICE_KEY_SETTING, value: id, updatedAt: Date.now() });
    return record;
}

/**
 * Retrieve existing active Device Key, or create ONLY on initial setup (never during decryption!).
 */
export async function getOrCreateActiveDeviceKey() {
    const setting = await idbGet("settings", ACTIVE_DEVICE_KEY_SETTING);
    if (setting?.value) {
        const rec = await idbGet("keys", setting.value);
        if (rec?.key) return rec;
    }
    const allKeys = await idbGetAll("keys");
    const existing = allKeys.find((k) => k.type === "device-kek" && k.key);
    if (existing) {
        await idbPut("settings", { key: ACTIVE_DEVICE_KEY_SETTING, value: existing.id, updatedAt: Date.now() });
        return existing;
    }
    return createDeviceKeyRecord();
}

/**
 * Look up a specific Device Key by ID strictly (never silently regenerates when missing).
 */
export async function requireDeviceKeyById(deviceKeyId) {
    if (!deviceKeyId) throw new MissingDeviceKeyError("unspecified");
    const rec = await idbGet("keys", deviceKeyId);
    if (!rec?.key) {
        throw new MissingDeviceKeyError(deviceKeyId);
    }
    return rec;
}

export async function listStoredDeviceKeys() {
    const all = await idbGetAll("keys");
    const activeSetting = await idbGet("settings", ACTIVE_DEVICE_KEY_SETTING);
    return all
        .filter((k) => k.type === "device-kek")
        .map((k) => ({
            id: k.id,
            label: k.label,
            algorithm: k.algorithm,
            extractable: k.extractable,
            createdAt: k.createdAt,
            isActive: activeSetting?.value === k.id
        }));
}

export async function deleteDeviceKeyById(deviceKeyId) {
    await idbDelete("keys", deviceKeyId);
    const activeSetting = await idbGet("settings", ACTIVE_DEVICE_KEY_SETTING);
    if (activeSetting?.value === deviceKeyId) {
        await idbDelete("settings", ACTIVE_DEVICE_KEY_SETTING);
    }
}

/**
 * Generate a 256-bit offline Recovery Key secret. Never stored automatically in IndexedDB.
 */
export function generateRecoveryKey() {
    const raw = crypto.getRandomValues(new Uint8Array(32));
    return {
        recoveryKey: formatRecoverySecret(raw),
        createdAt: new Date().toISOString(),
        bits: 256
    };
}

export function buildRecoverySheetText(recoveryKey, metadata = {}) {
    return [
        "============================================================",
        "FILELAB RECOVERY KEY MATERIAL (STORE OFFLINE & SECURELY)",
        "============================================================",
        `Created:      ${new Date().toISOString()}`,
        `DeviceKeyID:  ${metadata.deviceKeyId || "N/A"}`,
        `Recovery Key: ${recoveryKey}`,
        "",
        "WARNING: Anyone holding this Recovery Key can unwrap DEKs for",
        "files encrypted with it. Never store beside encrypted files.",
        "============================================================",
        ""
    ].join("\n");
}

/**
 * Generate a fresh per-file 256-bit AES-GCM Data Encryption Key (DEK).
 */
export async function generateFileDek() {
    return crypto.subtle.generateKey(
        { name: "AES-GCM", length: 256 },
        true,
        ["encrypt", "decrypt"]
    );
}

/**
 * Wrap a DEK using the Device Key (and optionally a Recovery Key).
 * Binds KDF parameters in recovery wrap AAD and returns authenticated kdfParams.
 */
export async function wrapDek({
    dek,
    fileId,
    deviceKeyRecord,
    recoveryKey = null,
    pbkdf2Iterations = DEFAULT_PBKDF2_ITERATIONS
}) {
    const devIv = crypto.getRandomValues(new Uint8Array(12));
    const devWrappedBuf = await crypto.subtle.wrapKey(
        "raw",
        dek,
        deviceKeyRecord.key,
        {
            name: "AES-GCM",
            iv: devIv,
            additionalData: buildDeviceWrapAad(fileId, deviceKeyRecord.id),
            tagLength: 128
        }
    );

    const wrappedDevice = {
        deviceKeyId: deviceKeyRecord.id,
        iv: bytesToBase64(devIv),
        ciphertext: bytesToBase64(new Uint8Array(devWrappedBuf))
    };

    let wrappedRecovery = null;
    let recoveryKdfParams = null;

    if (recoveryKey && recoveryKey.trim()) {
        const validIterations = validatePbkdf2Iterations(pbkdf2Iterations);
        const kdf = "PBKDF2-SHA-256";
        const salt = crypto.getRandomValues(new Uint8Array(16));
        const saltB64 = bytesToBase64(salt);
        const recKek = await deriveRecoveryKek(recoveryKey, salt, validIterations);
        const recIv = crypto.getRandomValues(new Uint8Array(12));
        const recWrappedBuf = await crypto.subtle.wrapKey(
            "raw",
            dek,
            recKek,
            {
                name: "AES-GCM",
                iv: recIv,
                additionalData: buildRecoveryWrapAad(fileId, kdf, validIterations, saltB64),
                tagLength: 128
            }
        );
        wrappedRecovery = {
            kdf,
            iterations: validIterations,
            salt: saltB64,
            iv: bytesToBase64(recIv),
            ciphertext: bytesToBase64(new Uint8Array(recWrappedBuf))
        };
        recoveryKdfParams = { kdf, iterations: validIterations, salt: saltB64 };
    }

    return { wrappedDevice, wrappedRecovery, recoveryKdfParams };
}

/**
 * Unwrap a file's DEK using either the local Device Key or an offline Recovery Key.
 * Validates KDF parameters and wrapper lengths BEFORE invoking PBKDF2 or Web Crypto.
 */
export async function unwrapDek({ fileId, wrappedDevice, wrappedRecovery = null, recoveryKey = null }) {
    if (recoveryKey && recoveryKey.trim()) {
        if (!wrappedRecovery || typeof wrappedRecovery !== "object") {
            throw new AuthenticationError("This encrypted container does not include a recovery-key wrapper");
        }
        if (wrappedRecovery.kdf !== "PBKDF2-SHA-256") {
            throw new ValidationError(`Unsupported recovery KDF "${wrappedRecovery.kdf}"`);
        }
        const validIterations = validatePbkdf2Iterations(wrappedRecovery.iterations);
        const salt = strictBase64ToBytes(wrappedRecovery.salt, "recovery salt", { minLength: 16, maxLength: 64 });
        const recIv = strictBase64ToBytes(wrappedRecovery.iv, "recovery iv", { exactLength: 12 });
        const cipher = strictBase64ToBytes(wrappedRecovery.ciphertext, "recovery wrapped DEK", { minLength: 32, maxLength: 128 });

        try {
            const recKek = await deriveRecoveryKek(recoveryKey, salt, validIterations);
            return await crypto.subtle.unwrapKey(
                "raw",
                cipher,
                recKek,
                {
                    name: "AES-GCM",
                    iv: recIv,
                    additionalData: buildRecoveryWrapAad(fileId, wrappedRecovery.kdf, validIterations, wrappedRecovery.salt),
                    tagLength: 128
                },
                { name: "AES-GCM", length: 256 },
                true,
                ["encrypt", "decrypt"]
            );
        } catch (err) {
            if (err instanceof ValidationError) throw err;
            throw new AuthenticationError("Invalid recovery key or tampered recovery wrapper");
        }
    }

    if (!wrappedDevice || typeof wrappedDevice !== "object" || typeof wrappedDevice.deviceKeyId !== "string" || !wrappedDevice.deviceKeyId) {
        throw new MissingDeviceKeyError("unknown");
    }

    const devIv = strictBase64ToBytes(wrappedDevice.iv, "device wrap iv", { exactLength: 12 });
    const devCipher = strictBase64ToBytes(wrappedDevice.ciphertext, "device wrapped DEK", { minLength: 32, maxLength: 128 });

    const devRecord = await requireDeviceKeyById(wrappedDevice.deviceKeyId);
    try {
        return await crypto.subtle.unwrapKey(
            "raw",
            devCipher,
            devRecord.key,
            {
                name: "AES-GCM",
                iv: devIv,
                additionalData: buildDeviceWrapAad(fileId, wrappedDevice.deviceKeyId),
                tagLength: 128
            },
            { name: "AES-GCM", length: 256 },
            true,
            ["encrypt", "decrypt"]
        );
    } catch {
        throw new AuthenticationError("Device key failed to unwrap file DEK (wrong key or tampered header)");
    }
}

/**
 * Re-wrap an existing DEK under a new Device Key (KEK rotation without payload re-encryption).
 */
export async function rewrapDeviceKeyForDek({ dek, fileId, newDeviceKeyRecord }) {
    const devIv = crypto.getRandomValues(new Uint8Array(12));
    const buf = await crypto.subtle.wrapKey(
        "raw",
        dek,
        newDeviceKeyRecord.key,
        {
            name: "AES-GCM",
            iv: devIv,
            additionalData: buildDeviceWrapAad(fileId, newDeviceKeyRecord.id),
            tagLength: 128
        }
    );
    return {
        deviceKeyId: newDeviceKeyRecord.id,
        iv: bytesToBase64(devIv),
        ciphertext: bytesToBase64(new Uint8Array(buf))
    };
}

/**
 * Honest runtime capability probe for optional WebAuthn authentication / PRF support.
 */
export async function probeWebAuthnSupport() {
    const available = typeof window !== "undefined" && typeof window.PublicKeyCredential === "function";
    let userVerifyingPlatformAuthenticator = false;
    if (available && typeof PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable === "function") {
        try {
            userVerifyingPlatformAuthenticator = await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
        } catch {}
    }
    return {
        available,
        userVerifyingPlatformAuthenticator,
        prfNote: "WebAuthn PRF key derivation varies by browser & authenticator; FILELAB uses it only as an optional local unlock gate, never as sole recovery dependency."
    };
}
