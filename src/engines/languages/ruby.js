/**
 * FILELAB Language Adapter — Ruby (Base64 & Binary String)
 */
import {
    createLanguageAdapter,
    decodeBase64PayloadBlock,
    encodeToWrappedBase64,
    safeOutputFilename
} from "./shared-wrapper.js";
import { assertTextInput, toUint8Array, ValidationError } from "../../core/validation.js";

function encodeRubyBinaryString(bytes) {
    const chunks = [];
    for (let i = 0; i < bytes.length; i += 24) {
        let line = '  "';
        const end = Math.min(i + 24, bytes.length);
        for (let j = i; j < end; j++) {
            line += "\\x" + bytes[j].toString(16).padStart(2, "0");
        }
        line += '"';
        chunks.push(line);
    }
    return chunks.length > 0 ? `(\n${chunks.join(" \\\n")}\n).b` : '"".b';
}

function decodeRubyBinaryString(text) {
    const match = text.match(/DATA\s*=\s*([\s\S]*?)\.b\b/);
    if (!match) throw new ValidationError("No Ruby Base64 heredoc or binary string found");
    const out = [];
    const litRegex = /"([^"]*)"/g;
    let m;
    while ((m = litRegex.exec(match[1])) !== null) {
        const body = m[1];
        for (let i = 0; i < body.length; i++) {
            if (body[i] === "\\" && body[i + 1] === "x") {
                const hex = body.slice(i + 2, i + 4);
                if (!/^[0-9a-fA-F]{2}$/.test(hex)) throw new ValidationError(`Invalid Ruby \\x escape "\\x${hex}"`);
                out.push(parseInt(hex, 16));
                i += 3;
            } else {
                out.push(body.charCodeAt(i) & 0xff);
            }
        }
    }
    return new Uint8Array(out);
}

export const rubyAdapter = createLanguageAdapter({
    id: "ruby-bytes",
    name: "Ruby",
    extensions: ["rb"],

    async encode(input, options = {}) {
        const mode = options.mode === "binary" ? "binary" : "base64";
        const outName = safeOutputFilename(options);

        if (mode === "binary") {
            const bytes = await toUint8Array(input);
            const lit = encodeRubyBinaryString(bytes);
            return [
                `DATA = ${lit}`,
                `File.binwrite("${outName}", DATA)`,
                ""
            ].join("\n");
        }

        const wrapped = await encodeToWrappedBase64(input, 76);
        return [
            'require "base64"',
            "",
            "DATA = <<~'B64'",
            wrapped,
            "B64",
            "",
            `File.binwrite("${outName}", Base64.decode64(DATA))`,
            ""
        ].join("\n");
    },

    async decode(text) {
        assertTextInput(text, "Ruby");
        if (/DATA\s*=\s*<<~'B64'\r?\n([\s\S]*?)\r?\nB64/.test(text)) {
            return decodeBase64PayloadBlock(text, /DATA\s*=\s*<<~'B64'\r?\n([\s\S]*?)\r?\nB64/, "Ruby Base64");
        }
        return decodeRubyBinaryString(text);
    }
});
