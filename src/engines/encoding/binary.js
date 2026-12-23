/**
 * FILELAB Encoding Engine — 8-bit Binary Strings
 */
import { assertTextInput, ValidationError, toUint8Array } from "../../core/validation.js";

const CHUNK_BYTES = 512 * 1024;
const BYTE_TO_BIN = Array.from({ length: 256 }, (_, b) => b.toString(2).padStart(8, "0"));

export const binaryAdapter = {
    id: "binary",
    name: "Binary (8-bit)",
    extensions: ["bin.txt", "txt"],
    capabilities: {
        lossless: true,
        requiresRuntime: false,
        executable: false,
        streaming: true
    },

    async encode(input, options = {}) {
        const sep = options.separator !== undefined ? options.separator : " ";
        const blob = input instanceof Blob ? input : new Blob([await toUint8Array(input)]);
        const parts = [];
        for (let offset = 0; offset < blob.size; offset += CHUNK_BYTES) {
            const end = Math.min(offset + CHUNK_BYTES, blob.size);
            const chunk = new Uint8Array(await blob.slice(offset, end).arrayBuffer());
            const arr = new Array(chunk.length);
            for (let i = 0; i < chunk.length; i++) {
                arr[i] = BYTE_TO_BIN[chunk[i]];
            }
            const prefix = parts.length > 0 ? sep : "";
            parts.push(prefix + arr.join(sep));
        }
        const resultBlob = new Blob(parts, { type: "text/plain;charset=utf-8" });
        return options.asBlob ? resultBlob : resultBlob.text();
    },

    async decode(textOrBlob) {
        const text = textOrBlob instanceof Blob ? await textOrBlob.text() : textOrBlob;
        assertTextInput(text, "Binary");
        const cleaned = text.replace(/[\s,;_]+/g, "");
        if (!cleaned) return new Uint8Array(0);
        if (!/^[01]+$/.test(cleaned)) {
            throw new ValidationError("Binary input may only contain 0, 1, and delimiters");
        }
        if (cleaned.length % 8 !== 0) {
            throw new ValidationError(`Binary bit count (${cleaned.length}) must be a multiple of 8`);
        }
        const out = new Uint8Array(cleaned.length / 8);
        for (let i = 0; i < out.length; i++) {
            out[i] = parseInt(cleaned.substr(i * 8, 8), 2);
        }
        return out;
    },

    async validate(text) {
        try {
            assertTextInput(text, "Binary");
            const cleaned = text.replace(/[\s,;_]+/g, "");
            if (!cleaned) return { valid: true };
            if (!/^[01]+$/.test(cleaned) || cleaned.length % 8 !== 0) {
                return { valid: false, error: "Expected 8-bit binary groups (0 and 1 only)" };
            }
            return { valid: true };
        } catch (err) {
            return { valid: false, error: err.message };
        }
    }
};
