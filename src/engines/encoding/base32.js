/**
 * FILELAB Encoding Engine — Base32 (RFC 4648 Standard & Extended Hex)
 */
import { assertTextInput, ValidationError, toUint8Array } from "../../core/validation.js";

const B32_STD = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const B32_HEX = "0123456789ABCDEFGHIJKLMNOPQRSTUV";
const CHUNK_BYTES = 5 * 512 * 1024; // Exact multiple of 5 bytes

function buildLookup(alphabet) {
    const rev = new Int16Array(256).fill(-1);
    for (let i = 0; i < 32; i++) {
        rev[alphabet.charCodeAt(i)] = i;
        rev[alphabet.toLowerCase().charCodeAt(i)] = i;
    }
    return rev;
}

const REV_STD = buildLookup(B32_STD);
const REV_HEX = buildLookup(B32_HEX);

function encodeChunk(bytes, alphabet) {
    let out = "";
    let buffer = 0;
    let bitsLeft = 0;
    for (let i = 0; i < bytes.length; i++) {
        buffer = (buffer << 8) | bytes[i];
        bitsLeft += 8;
        while (bitsLeft >= 5) {
            bitsLeft -= 5;
            out += alphabet[(buffer >>> bitsLeft) & 31];
        }
    }
    if (bitsLeft > 0) {
        out += alphabet[(buffer << (5 - bitsLeft)) & 31];
    }
    while (out.length % 8 !== 0) {
        out += "=";
    }
    return out;
}

function decodeBase32Text(text, variant = "standard") {
    const cleaned = text.replace(/\s+/g, "").replace(/=+$/, "");
    if (!cleaned) return new Uint8Array(0);
    const rev = variant === "hex" ? REV_HEX : REV_STD;
    const out = new Uint8Array(Math.floor((cleaned.length * 5) / 8));
    let buffer = 0;
    let bitsLeft = 0;
    let idx = 0;

    for (let i = 0; i < cleaned.length; i++) {
        const code = cleaned.charCodeAt(i);
        const val = code < 256 ? rev[code] : -1;
        if (val === -1) {
            throw new ValidationError(`Invalid Base32 (${variant}) character "${cleaned[i]}" at offset ${i}`);
        }
        buffer = (buffer << 5) | val;
        bitsLeft += 5;
        if (bitsLeft >= 8) {
            bitsLeft -= 8;
            out[idx++] = (buffer >>> bitsLeft) & 0xff;
        }
    }
    return out.subarray(0, idx);
}

export const base32Adapter = {
    id: "base32",
    name: "Base32",
    extensions: ["b32", "txt"],
    capabilities: {
        lossless: true,
        requiresRuntime: false,
        executable: false,
        streaming: true
    },

    async encode(input, options = {}) {
        const variant = options.variant === "hex" ? "hex" : "standard";
        const alphabet = variant === "hex" ? B32_HEX : B32_STD;
        const blob = input instanceof Blob ? input : new Blob([await toUint8Array(input)]);
        const parts = [];
        for (let offset = 0; offset < blob.size; offset += CHUNK_BYTES) {
            const end = Math.min(offset + CHUNK_BYTES, blob.size);
            const chunk = new Uint8Array(await blob.slice(offset, end).arrayBuffer());
            parts.push(encodeChunk(chunk, alphabet));
        }
        const resultBlob = new Blob(parts, { type: "text/plain;charset=utf-8" });
        return options.asBlob ? resultBlob : resultBlob.text();
    },

    async decode(textOrBlob, options = {}) {
        const text = textOrBlob instanceof Blob ? await textOrBlob.text() : textOrBlob;
        assertTextInput(text, "Base32");
        return decodeBase32Text(text, options.variant === "hex" ? "hex" : "standard");
    },

    async validate(text, options = {}) {
        try {
            assertTextInput(text, "Base32");
            decodeBase32Text(text, options.variant === "hex" ? "hex" : "standard");
            return { valid: true };
        } catch (err) {
            return { valid: false, error: err.message };
        }
    }
};
