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
const PBKDF2_ITERATIONS = 600000;

function bytesToBase64(bytes) {
    let bin = "";
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
}

function base64ToBytes(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
}

function formatRecoverySecret(rawBytes) {
    // Encode 32 bytes -> 52 Base32 chars grouped as FLAB-XXXX-XXXX-...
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

async function deriveRecoveryKek(recoveryString, saltBytes, iterations = PBKDF2_ITERATIONS) {
    const secretBytes = parseRecoverySecretBytes(recoveryString);
    const baseKey = await crypto.subtle.importKey("raw", secretBytes, "PBKDF2", false, ["deriveKey"]);
    return crypto.subtle.deriveKey(
        { name: "PBKDF2", salt: saltBytes, iterations, hash: "SHA-256" },
        baseKey,
        { name: "AES-GCM", length: 256 },
        false,
        ["wrapKey", "unwrapKey"]
    );
}

function buildWrapAad(fileId, scopeLabel) {
    return new TextEncoder().encode(`FILELAB-WRAP-v1|${fileId}|${scopeLabel}`);
}

/**
 * Generate a fresh non-extractable Device Key and persist in IndexedDB.
 */
export async function createDeviceKeyRecord(label = "Primary Device Key") {
    const key = await crypto.subtle.generateKey(
        { name: "AES-GCM", length: 256 },
        false, // Non-extractable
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
        true, // Must be wrappable into container envelope
        ["encrypt", "decrypt"]
    );
}

/**
 * Wrap a DEK using the Device Key (and optionally a Recovery Key).
 */
export async function wrapDek({ dek, fileId, deviceKeyRecord, recoveryKey = null, pbkdf2Iterations = PBKDF2_ITERATIONS }) {
    const devIv = crypto.getRandomValues(new Uint8Array(12));
    const devWrappedBuf = await crypto.subtle.wrapKey(
        "raw",
        dek,
        deviceKeyRecord.key,
        {
            name: "AES-GCM",
            iv: devIv,
            additionalData: buildWrapAad(fileId, `device:${deviceKeyRecord.id}`),
            tagLength: 128
        }
    );

    const wrappedDevice = {
        deviceKeyId: deviceKeyRecord.id,
        iv: bytesToBase64(devIv),
        ciphertext: bytesToBase64(new Uint8Array(devWrappedBuf))
    };

    let wrappedRecovery = null;
    if (recoveryKey && recoveryKey.trim()) {
        const salt = crypto.getRandomValues(new Uint8Array(16));
        const recKek = await deriveRecoveryKek(recoveryKey, salt, pbkdf2Iterations);
        const recIv = crypto.getRandomValues(new Uint8Array(12));
        const recWrappedBuf = await crypto.subtle.wrapKey(
            "raw",
            dek,
            recKek,
            {
                name: "AES-GCM",
                iv: recIv,
                additionalData: buildWrapAad(fileId, "recovery"),
                tagLength: 128
            }
        );
        wrappedRecovery = {
            kdf: "PBKDF2-SHA-256",
            iterations: pbkdf2Iterations,
            salt: bytesToBase64(salt),
            iv: bytesToBase64(recIv),
            ciphertext: bytesToBase64(new Uint8Array(recWrappedBuf))
        };
    }

    return { wrappedDevice, wrappedRecovery };
}

/**
 * Unwrap a file's DEK using either the local Device Key or an offline Recovery Key.
 * Throws MissingDeviceKeyError if device key is absent and no recovery key is supplied.
 */
export async function unwrapDek({ fileId, wrappedDevice, wrappedRecovery = null, recoveryKey = null }) {
    if (recoveryKey && recoveryKey.trim()) {
        if (!wrappedRecovery) {
            throw new AuthenticationError("This encrypted container does not include a recovery-key wrapper");
        }
        try {
            const salt = base64ToBytes(wrappedRecovery.salt);
            const recIv = base64ToBytes(wrappedRecovery.iv);
            const cipher = base64ToBytes(wrappedRecovery.ciphertext);
            const recKek = await deriveRecoveryKek(
                recoveryKey,
                salt,
                wrappedRecovery.iterations || PBKDF2_ITERATIONS
            );
            return await crypto.subtle.unwrapKey(
                "raw",
                cipher,
                recKek,
                {
                    name: "AES-GCM",
                    iv: recIv,
                    additionalData: buildWrapAad(fileId, "recovery"),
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

    if (!wrappedDevice?.deviceKeyId) {
        throw new MissingDeviceKeyError("unknown");
    }

    const devRecord = await requireDeviceKeyById(wrappedDevice.deviceKeyId);
    try {
        return await crypto.subtle.unwrapKey(
            "raw",
            base64ToBytes(wrappedDevice.ciphertext),
            devRecord.key,
            {
                name: "AES-GCM",
                iv: base64ToBytes(wrappedDevice.iv),
                additionalData: buildWrapAad(fileId, `device:${wrappedDevice.deviceKeyId}`),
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
            additionalData: buildWrapAad(fileId, `device:${newDeviceKeyRecord.id}`),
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
