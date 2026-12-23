/**
 * FILELAB Encoding Engine — Base64 (Standard RFC 4648 & URL-safe)
 * Uses 3-byte-aligned 3 MiB Blob slicing so arbitrarily large files encode without
 * padding corruption or giant intermediate string concatenation.
 */
import { assertTextInput, ValidationError, toUint8Array } from "../../core/validation.js";

const B64_STD = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const B64_URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const CHUNK_BYTES = 3 * 1024 * 1024; // Exact multiple of 3 bytes

const REV = new Int16Array(256).fill(-1);
for (let i = 0; i < 64; i++) {
    REV[B64_STD.charCodeAt(i)] = i;
    REV[B64_URL.charCodeAt(i)] = i;
}

export function encodeBase64Chunk(bytes, urlSafe = false, omitPadding = false) {
    const alphabet = urlSafe ? B64_URL : B64_STD;
    const len = bytes.length;
    if (len === 0) return "";
    const out = [];
    let i = 0;
    for (; i + 2 < len; i += 3) {
        const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
        out.push(
            alphabet[(n >>> 18) & 63],
            alphabet[(n >>> 12) & 63],
            alphabet[(n >>> 6) & 63],
            alphabet[n & 63]
        );
    }
    const rem = len - i;
    if (rem === 1) {
        const n = bytes[i];
        out.push(alphabet[(n >>> 2) & 63], alphabet[(n << 4) & 63]);
        if (!omitPadding) out.push("==", "");
    } else if (rem === 2) {
        const n = (bytes[i] << 8) | bytes[i + 1];
        out.push(alphabet[(n >>> 10) & 63], alphabet[(n >>> 4) & 63], alphabet[(n << 2) & 63]);
        if (!omitPadding) out.push("=");
    }
    return out.join("");
}

export function decodeBase64String(rawText) {
    const cleaned = rawText.replace(/\s+/g, "");
    if (!cleaned) return new Uint8Array(0);
    if (cleaned.length % 4 === 1) {
        throw new ValidationError("Invalid Base64 length (mod 4 === 1)");
    }

    let pad = 0;
    let bodyLen = cleaned.length;
    if (cleaned.endsWith("==")) {
        pad = 2;
        bodyLen -= 2;
    } else if (cleaned.endsWith("=")) {
        pad = 1;
        bodyLen -= 1;
    }

    for (let i = 0; i < bodyLen; i++) {
        const c = cleaned.charCodeAt(i);
        if (c > 255 || REV[c] === -1) {
            throw new ValidationError(`Invalid Base64 character "${cleaned[i]}" at offset ${i}`);
        }
    }

    // Handle unpadded URL-safe Base64 cleanly
    const totalQuads = Math.ceil(cleaned.length / 4);
    if (pad === 0 && (bodyLen % 4 !== 0)) {
        pad = 4 - (bodyLen % 4);
    }
    const byteLen = totalQuads * 3 - pad;
    const out = new Uint8Array(byteLen);
    let outIdx = 0;

    for (let i = 0; i < bodyLen; i += 4) {
        const v0 = REV[cleaned.charCodeAt(i)];
        const v1 = REV[cleaned.charCodeAt(i + 1)];
        const hasV2 = i + 2 < bodyLen;
        const hasV3 = i + 3 < bodyLen;
        const v2 = hasV2 ? REV[cleaned.charCodeAt(i + 2)] : 0;
        const v3 = hasV3 ? REV[cleaned.charCodeAt(i + 3)] : 0;

        const triple = (v0 << 18) | (v1 << 12) | (v2 << 6) | v3;
        out[outIdx++] = (triple >>> 16) & 0xff;
        if (hasV2 && outIdx < byteLen) out[outIdx++] = (triple >>> 8) & 0xff;
        if (hasV3 && outIdx < byteLen) out[outIdx++] = triple & 0xff;
    }
    return out;
}

export const base64Adapter = {
    id: "base64",
    name: "Base64",
    extensions: ["b64", "txt"],
    capabilities: {
        lossless: true,
        requiresRuntime: false,
        executable: false,
        streaming: true
    },

    async encode(input, options = {}) {
        const urlSafe = options.variant === "url" || options.urlSafe === true;
        const omitPadding = Boolean(options.omitPadding);
        const lineWidth = Number(options.lineWidth) || 0;
        const blob = input instanceof Blob ? input : new Blob([await toUint8Array(input)]);
        const parts = [];

        for (let offset = 0; offset < blob.size; offset += CHUNK_BYTES) {
            const end = Math.min(offset + CHUNK_BYTES, blob.size);
            const chunk = new Uint8Array(await blob.slice(offset, end).arrayBuffer());
            let encoded = encodeBase64Chunk(chunk, urlSafe, omitPadding);
            if (lineWidth > 0) {
                const lines = [];
                for (let j = 0; j < encoded.length; j += lineWidth) {
                    lines.push(encoded.slice(j, j + lineWidth));
                }
                encoded = (parts.length > 0 ? "\n" : "") + lines.join("\n");
            }
            parts.push(encoded);
        }

        const resultBlob = new Blob(parts, { type: "text/plain;charset=utf-8" });
        return options.asBlob ? resultBlob : resultBlob.text();
    },

    async decode(textOrBlob) {
        const text = textOrBlob instanceof Blob ? await textOrBlob.text() : textOrBlob;
        assertTextInput(text, "Base64");
        return decodeBase64String(text);
    },

    async validate(text) {
        try {
            assertTextInput(text, "Base64");
            decodeBase64String(text);
            return { valid: true };
        } catch (err) {
            return { valid: false, error: err.message };
        }
    }
};
