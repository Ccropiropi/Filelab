/**
 * FILELAB Encoding Engine — Decimal Byte Values (0–255)
 */
import { assertTextInput, ValidationError, toUint8Array } from "../../core/validation.js";

const CHUNK_BYTES = 512 * 1024;

export const decimalAdapter = {
    id: "decimal",
    name: "Decimal (0–255)",
    extensions: ["dec.txt", "txt"],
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
                arr[i] = String(chunk[i]);
            }
            const prefix = parts.length > 0 ? sep : "";
            parts.push(prefix + arr.join(sep));
        }
        const resultBlob = new Blob(parts, { type: "text/plain;charset=utf-8" });
        return options.asBlob ? resultBlob : resultBlob.text();
    },

    async decode(textOrBlob) {
        const text = textOrBlob instanceof Blob ? await textOrBlob.text() : textOrBlob;
        assertTextInput(text, "Decimal");
        const trimmed = text.trim();
        if (!trimmed) return new Uint8Array(0);
        const tokens = trimmed.split(/[\s,;]+/).filter(Boolean);
        const out = new Uint8Array(tokens.length);
        for (let i = 0; i < tokens.length; i++) {
            const tok = tokens[i];
            if (!/^\d{1,3}$/.test(tok)) {
                throw new ValidationError(`Invalid decimal byte token "${tok}" at index ${i}`);
            }
            const val = Number(tok);
            if (val < 0 || val > 255) {
                throw new ValidationError(`Decimal byte out of range (0-255): ${val}`);
            }
            out[i] = val;
        }
        return out;
    },

    async validate(text) {
        try {
            await this.decode(text);
            return { valid: true };
        } catch (err) {
            return { valid: false, error: err.message };
        }
    }
};
