/**
 * FILELAB Language Representation Shared Helpers
 * Provides parameterized formatting & trusted non-executing source extraction
 * so no generated source code is ever evaluated by the browser.
 */
import { decodeBase64String, encodeBase64Chunk } from "../encoding/base64.js";
import { assertTextInput, sanitizeExportFilename, toUint8Array, ValidationError } from "../../core/validation.js";

const B64_CHUNK = 3 * 1024 * 1024;

export async function encodeToWrappedBase64(input, lineWidth = 76) {
    const blob = input instanceof Blob ? input : new Blob([await toUint8Array(input)]);
    if (blob.size === 0) return "";
    const parts = [];
    for (let offset = 0; offset < blob.size; offset += B64_CHUNK) {
        const end = Math.min(offset + B64_CHUNK, blob.size);
        const chunk = new Uint8Array(await blob.slice(offset, end).arrayBuffer());
        const b64 = encodeBase64Chunk(chunk, false, false);
        if (lineWidth > 0) {
            const lines = [];
            for (let j = 0; j < b64.length; j += lineWidth) {
                lines.push(b64.slice(j, j + lineWidth));
            }
            parts.push((parts.length > 0 ? "\n" : "") + lines.join("\n"));
        } else {
            parts.push(b64);
        }
    }
    return parts.join("");
}

export function formatHexArrayBody(bytes, {
    perLine = 16,
    indent = "    ",
    prefix = "0x",
    castPrefix = "",
    separator = ", ",
    radix = 16
} = {}) {
    if (bytes.length === 0) return "";
    const lines = [];
    for (let i = 0; i < bytes.length; i += perLine) {
        const end = Math.min(i + perLine, bytes.length);
        const row = [];
        for (let j = i; j < end; j++) {
            const val = radix === 16
                ? prefix + bytes[j].toString(16).padStart(2, "0")
                : String(bytes[j]);
            row.push(castPrefix + val);
        }
        lines.push(indent + row.join(separator));
    }
    return lines.join(",\n");
}

export function parseNumericByteTokens(innerText, formatLabel = "byte array") {
    const stripped = innerText
        .replace(/\/\*[\s\S]*?\*\//g, " ")
        .replace(/\/\/[^\n]*/g, " ")
        .replace(/#[^\n]*/g, " ")
        .replace(/--[^\n]*/g, " ")
        .replace(/\(byte\)/gi, " ")
        .replace(/\buint8_t\b/g, " ")
        .replace(/\b0u8\b/g, "0");

    const trimmed = stripped.trim();
    if (!trimmed) return new Uint8Array(0);

    const tokens = trimmed.split(/[\s,]+/).filter(Boolean);
    const out = new Uint8Array(tokens.length);

    for (let i = 0; i < tokens.length; i++) {
        let tok = tokens[i].replace(/(u8|U|u)$/i, "");
        let num;
        if (/^-?0x[0-9a-fA-F]+$/.test(tok)) {
            num = parseInt(tok, 16);
        } else if (/^0b[01]+$/i.test(tok)) {
            num = parseInt(tok.slice(2), 2);
        } else if (/^-?\d+$/.test(tok)) {
            num = parseInt(tok, 10);
            if (num < 0 && num >= -128) {
                num = num & 0xff; // Java signed byte support
            }
        } else {
            throw new ValidationError(`Invalid ${formatLabel} token "${tokens[i]}"`);
        }
        if (Number.isNaN(num) || num < 0 || num > 255) {
            throw new ValidationError(`${formatLabel} value out of byte range (0..255): "${tokens[i]}"`);
        }
        out[i] = num;
    }
    return out;
}

export function extractBetweenDelimiters(text, regex, label) {
    assertTextInput(text, label);
    const match = text.match(regex);
    if (!match) {
        throw new ValidationError(`Could not locate ${label} payload block`);
    }
    return match[1];
}

export function decodeBase64PayloadBlock(text, regex, label) {
    const inner = extractBetweenDelimiters(text, regex, label);
    return decodeBase64String(inner);
}

export function safeOutputFilename(options = {}) {
    return sanitizeExportFilename(options.filename || "restored.bin").replace(/"/g, "_");
}

export function createLanguageAdapter({
    id,
    name,
    extensions,
    encode,
    decode,
    validate,
    capabilities = {}
}) {
    return {
        id,
        name,
        extensions,
        encode,
        decode,
        validate: validate || (async (text, options) => {
            try {
                await decode(text, options);
                return { valid: true };
            } catch (err) {
                return { valid: false, error: err.message };
            }
        }),
        capabilities: {
            lossless: true,
            requiresRuntime: false,
            executable: false,
            ...capabilities
        }
    };
}
