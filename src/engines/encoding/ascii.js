/**
 * FILELAB Encoding Engine — Lossless ASCII with Byte Escapes
 * Printable ASCII (0x20..0x7E except '\') passes through directly;
 * '\', control characters, and bytes >= 0x80 are encoded losslessly via escapes.
 */
import { assertTextInput, ValidationError, toUint8Array } from "../../core/validation.js";

const CHUNK_BYTES = 1024 * 1024;

export const asciiAdapter = {
    id: "ascii",
    name: "ASCII (Escaped)",
    extensions: ["asc.txt", "txt"],
    capabilities: {
        lossless: true,
        requiresRuntime: false,
        executable: false,
        streaming: true
    },

    async encode(input, options = {}) {
        const blob = input instanceof Blob ? input : new Blob([await toUint8Array(input)]);
        const parts = [];
        for (let offset = 0; offset < blob.size; offset += CHUNK_BYTES) {
            const end = Math.min(offset + CHUNK_BYTES, blob.size);
            const chunk = new Uint8Array(await blob.slice(offset, end).arrayBuffer());
            let out = "";
            for (let i = 0; i < chunk.length; i++) {
                const b = chunk[i];
                if (b === 0x5c) out += "\\\\";
                else if (b === 0x0a) out += "\\n";
                else if (b === 0x0d) out += "\\r";
                else if (b === 0x09) out += "\\t";
                else if (b === 0x00) out += "\\0";
                else if (b >= 0x20 && b <= 0x7e) out += String.fromCharCode(b);
                else out += "\\x" + b.toString(16).padStart(2, "0");
            }
            parts.push(out);
        }
        const resultBlob = new Blob(parts, { type: "text/plain;charset=utf-8" });
        return options.asBlob ? resultBlob : resultBlob.text();
    },

    async decode(textOrBlob) {
        const text = textOrBlob instanceof Blob ? await textOrBlob.text() : textOrBlob;
        assertTextInput(text, "ASCII");
        const bytes = [];
        for (let i = 0; i < text.length; i++) {
            const ch = text[i];
            if (ch !== "\\") {
                const code = ch.charCodeAt(0);
                if (code > 0xff) {
                    throw new ValidationError(`Non-ASCII unescaped character "${ch}" at index ${i}`);
                }
                bytes.push(code);
                continue;
            }
            if (i + 1 >= text.length) {
                throw new ValidationError("Trailing incomplete backslash escape at end of ASCII stream");
            }
            const next = text[++i];
            if (next === "\\") bytes.push(0x5c);
            else if (next === "n") bytes.push(0x0a);
            else if (next === "r") bytes.push(0x0d);
            else if (next === "t") bytes.push(0x09);
            else if (next === "0") bytes.push(0x00);
            else if (next === "x") {
                const hex = text.slice(i + 1, i + 3);
                if (!/^[0-9a-fA-F]{2}$/.test(hex)) {
                    throw new ValidationError(`Invalid \\x escape "\\x${hex}" at index ${i - 1}`);
                }
                bytes.push(parseInt(hex, 16));
                i += 2;
            } else {
                throw new ValidationError(`Unsupported escape sequence "\\${next}" at index ${i - 1}`);
            }
        }
        return new Uint8Array(bytes);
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
