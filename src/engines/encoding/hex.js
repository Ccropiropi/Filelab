/**
 * FILELAB Encoding Engine — Hexadecimal (Continuous & Hex Dump)
 * Processes large Blobs in chunks without creating monolithic strings on heap.
 */
import { assertTextInput, ValidationError, toUint8Array } from "../../core/validation.js";

const CHUNK_BYTES = 1024 * 1024; // 1 MiB (divisible by 16 for hex dump alignment)

function encodeChunkContinuous(bytes, uppercase) {
    const parts = new Array(bytes.length);
    for (let i = 0; i < bytes.length; i++) {
        const h = bytes[i].toString(16).padStart(2, "0");
        parts[i] = uppercase ? h.toUpperCase() : h;
    }
    return parts.join("");
}

function encodeChunkDump(bytes, baseOffset, uppercase) {
    const lines = [];
    for (let i = 0; i < bytes.length; i += 16) {
        const sliceEnd = Math.min(i + 16, bytes.length);
        const offsetHex = (baseOffset + i).toString(16).padStart(8, "0");
        let hexCols = "";
        let asciiCols = "";
        for (let j = 0; j < 16; j++) {
            if (i + j < sliceEnd) {
                const b = bytes[i + j];
                const h = b.toString(16).padStart(2, "0");
                hexCols += (uppercase ? h.toUpperCase() : h) + (j === 7 ? "  " : " ");
                asciiCols += b >= 0x20 && b <= 0x7e ? String.fromCharCode(b) : ".";
            } else {
                hexCols += j === 7 ? "    " : "   ";
            }
        }
        lines.push(`${offsetHex}: ${hexCols.trimEnd().padEnd(49, " ")} |${asciiCols}|`);
    }
    return lines.join("\n");
}

function decodeHexDumpLines(text) {
    const out = [];
    const lines = text.split(/\r?\n/);
    for (let li = 0; li < lines.length; li++) {
        const line = lines[li].trim();
        if (!line) continue;
        // Strip leading "OFFSET:" and trailing "|ASCII|" if present
        let body = line;
        const colonIdx = body.indexOf(":");
        if (colonIdx > 0 && /^[0-9a-fA-F]+$/.test(body.slice(0, colonIdx).trim())) {
            body = body.slice(colonIdx + 1);
        }
        const pipeIdx = body.indexOf("|");
        if (pipeIdx !== -1) {
            body = body.slice(0, pipeIdx);
        }
        const tokens = body.trim().split(/\s+/).filter(Boolean);
        for (const tok of tokens) {
            if (!/^[0-9a-fA-F]{2}$/.test(tok)) {
                throw new ValidationError(`Invalid hex byte "${tok}" at line ${li + 1}`);
            }
            out.push(parseInt(tok, 16));
        }
    }
    return new Uint8Array(out);
}

function decodeContinuousHex(text) {
    const cleaned = text.replace(/[\s,;_:-]+/g, "");
    if (cleaned.length % 2 !== 0) {
        throw new ValidationError(`Hex string length (${cleaned.length}) must be even`);
    }
    if (!/^[0-9a-fA-F]*$/.test(cleaned)) {
        throw new ValidationError("Input contains non-hexadecimal characters");
    }
    const out = new Uint8Array(cleaned.length / 2);
    for (let i = 0; i < out.length; i++) {
        out[i] = parseInt(cleaned.substr(i * 2, 2), 16);
    }
    return out;
}

export const hexAdapter = {
    id: "hex",
    name: "Hexadecimal",
    extensions: ["hex", "txt"],
    capabilities: {
        lossless: true,
        requiresRuntime: false,
        executable: false,
        streaming: true
    },

    /**
     * @param {Blob|Uint8Array|ArrayBuffer} input
     * @param {{ mode?: "continuous"|"dump", uppercase?: boolean, asBlob?: boolean }} [options]
     */
    async encode(input, options = {}) {
        const mode = options.mode === "dump" ? "dump" : "continuous";
        const uppercase = Boolean(options.uppercase);
        const blob = input instanceof Blob ? input : new Blob([await toUint8Array(input)]);
        const parts = [];
        for (let offset = 0; offset < blob.size; offset += CHUNK_BYTES) {
            const end = Math.min(offset + CHUNK_BYTES, blob.size);
            const chunk = new Uint8Array(await blob.slice(offset, end).arrayBuffer());
            if (mode === "dump") {
                const prefix = parts.length > 0 ? "\n" : "";
                parts.push(prefix + encodeChunkDump(chunk, offset, uppercase));
            } else {
                parts.push(encodeChunkContinuous(chunk, uppercase));
            }
        }
        const resultBlob = new Blob(parts, { type: "text/plain;charset=utf-8" });
        if (options.asBlob) return resultBlob;
        return resultBlob.text();
    },

    async decode(textOrBlob) {
        const text = textOrBlob instanceof Blob ? await textOrBlob.text() : textOrBlob;
        assertTextInput(text, "Hex");
        const trimmed = text.trim();
        if (!trimmed) return new Uint8Array(0);
        if (/^[0-9a-fA-F]+:/.test(trimmed) || trimmed.includes("|")) {
            return decodeHexDumpLines(trimmed);
        }
        return decodeContinuousHex(trimmed);
    },

    async validate(text) {
        try {
            assertTextInput(text, "Hex");
            const trimmed = text.trim();
            if (!trimmed) return { valid: true };
            if (/^[0-9a-fA-F]+:/.test(trimmed) || trimmed.includes("|")) {
                decodeHexDumpLines(trimmed);
            } else {
                const cleaned = trimmed.replace(/[\s,;_:-]+/g, "");
                if (cleaned.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(cleaned)) {
                    return { valid: false, error: "Invalid hex digit or odd nibble count" };
                }
            }
            return { valid: true };
        } catch (err) {
            return { valid: false, error: err.message };
        }
    }
};
