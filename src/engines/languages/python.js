/**
 * FILELAB Language Adapter — Python (Base64 Wrapper & bytes Literal)
 */
import {
    createLanguageAdapter,
    decodeBase64PayloadBlock,
    encodeToWrappedBase64,
    safeOutputFilename
} from "./shared-wrapper.js";
import { assertTextInput, toUint8Array, ValidationError } from "../../core/validation.js";

function encodePythonBytesLiteral(bytes) {
    const chunks = [];
    for (let i = 0; i < bytes.length; i += 24) {
        let line = '    b"';
        const end = Math.min(i + 24, bytes.length);
        for (let j = i; j < end; j++) {
            const b = bytes[j];
            if (b === 0x5c) line += "\\\\";
            else if (b === 0x22) line += '\\"';
            else if (b === 0x0a) line += "\\n";
            else if (b === 0x0d) line += "\\r";
            else if (b === 0x09) line += "\\t";
            else if (b >= 0x20 && b <= 0x7e) line += String.fromCharCode(b);
            else line += "\\x" + b.toString(16).padStart(2, "0");
        }
        line += '"';
        chunks.push(line);
    }
    return chunks.length > 0 ? `(\n${chunks.join("\n")}\n)` : 'b""';
}

function decodePythonBytesLiteral(text) {
    const out = [];
    const litRegex = /b(["'])((?:\\.|(?!\1)[\s\S])*)\1/g;
    let matchedAny = false;
    let m;
    while ((m = litRegex.exec(text)) !== null) {
        matchedAny = true;
        const body = m[2];
        for (let i = 0; i < body.length; i++) {
            const ch = body[i];
            if (ch !== "\\") {
                const code = ch.charCodeAt(0);
                if (code > 0xff) throw new ValidationError("Non-ASCII character inside Python bytes literal");
                out.push(code);
                continue;
            }
            if (i + 1 >= body.length) throw new ValidationError("Incomplete escape in Python bytes literal");
            const next = body[++i];
            if (next === "\\") out.push(0x5c);
            else if (next === "'") out.push(0x27);
            else if (next === '"') out.push(0x22);
            else if (next === "n") out.push(0x0a);
            else if (next === "r") out.push(0x0d);
            else if (next === "t") out.push(0x09);
            else if (next === "a") out.push(0x07);
            else if (next === "b") out.push(0x08);
            else if (next === "f") out.push(0x0c);
            else if (next === "v") out.push(0x0b);
            else if (next === "x") {
                const hex = body.slice(i + 1, i + 3);
                if (!/^[0-9a-fA-F]{2}$/.test(hex)) throw new ValidationError(`Invalid \\x escape "\\x${hex}"`);
                out.push(parseInt(hex, 16));
                i += 2;
            } else if (/[0-7]/.test(next)) {
                let oct = next;
                if (i + 1 < body.length && /[0-7]/.test(body[i + 1])) oct += body[++i];
                if (i + 1 < body.length && /[0-7]/.test(body[i + 1])) oct += body[++i];
                out.push(parseInt(oct, 8) & 0xff);
            } else if (next === "\n") {
                // line continuation
            } else {
                out.push(0x5c, next.charCodeAt(0) & 0xff);
            }
        }
    }
    if (!matchedAny) {
        throw new ValidationError("No Python Base64 or bytes literal found");
    }
    return new Uint8Array(out);
}

export const pythonAdapter = createLanguageAdapter({
    id: "python-bytes",
    name: "Python",
    extensions: ["py"],

    async encode(input, options = {}) {
        const mode = options.mode === "bytes" ? "bytes" : "base64";
        const outName = safeOutputFilename(options);

        if (mode === "bytes") {
            const bytes = await toUint8Array(input);
            const lit = encodePythonBytesLiteral(bytes);
            return [
                "from pathlib import Path",
                "",
                `DATA = ${lit}`,
                "",
                `Path("${outName}").write_bytes(DATA)`,
                ""
            ].join("\n");
        }

        const wrapped = await encodeToWrappedBase64(input, 76);
        return [
            "from pathlib import Path",
            "import base64",
            "",
            'DATA = """',
            wrapped,
            '"""',
            "",
            "output = base64.b64decode(DATA)",
            `Path("${outName}").write_bytes(output)`,
            ""
        ].join("\n");
    },

    async decode(text) {
        assertTextInput(text, "Python");
        if (/DATA\s*=\s*"""([\s\S]*?)"""/.test(text)) {
            return decodeBase64PayloadBlock(text, /DATA\s*=\s*"""([\s\S]*?)"""/, "Python Base64");
        }
        if (/DATA\s*=\s*'''([\s\S]*?)'''/.test(text)) {
            return decodeBase64PayloadBlock(text, /DATA\s*=\s*'''([\s\S]*?)'''/, "Python Base64");
        }
        return decodePythonBytesLiteral(text);
    }
});
