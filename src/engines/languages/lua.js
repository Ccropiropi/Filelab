/**
 * FILELAB Language Adapter — Lua (Escaped Binary String & Byte Table)
 */
import {
    createLanguageAdapter,
    extractBetweenDelimiters,
    formatHexArrayBody,
    parseNumericByteTokens,
    safeOutputFilename
} from "./shared-wrapper.js";
import { assertTextInput, toUint8Array, ValidationError } from "../../core/validation.js";

function encodeLuaString(bytes) {
    if (bytes.length === 0) return '""';
    const parts = [];
    for (let i = 0; i < bytes.length; i += 24) {
        let seg = '    "';
        const end = Math.min(i + 24, bytes.length);
        for (let j = i; j < end; j++) {
            const b = bytes[j];
            if (b === 0x5c) seg += "\\\\";
            else if (b === 0x22) seg += '\\"';
            else if (b === 0x0a) seg += "\\n";
            else if (b === 0x0d) seg += "\\r";
            else if (b === 0x09) seg += "\\t";
            else if (b >= 0x20 && b <= 0x7e) seg += String.fromCharCode(b);
            else seg += "\\" + String(b).padStart(3, "0");
        }
        seg += '"';
        parts.push(seg);
    }
    return `table.concat({\n${parts.join(",\n")}\n})`;
}

function decodeLuaStringLiterals(text) {
    const out = [];
    const litRegex = /"((?:\\.|[^"\\])*)"/g;
    let matched = false;
    let m;
    while ((m = litRegex.exec(text)) !== null) {
        matched = true;
        const body = m[1];
        for (let i = 0; i < body.length; i++) {
            const ch = body[i];
            if (ch !== "\\") {
                out.push(ch.charCodeAt(0) & 0xff);
                continue;
            }
            if (i + 1 >= body.length) throw new ValidationError("Trailing backslash in Lua string");
            const next = body[++i];
            if (next === "\\") out.push(0x5c);
            else if (next === '"') out.push(0x22);
            else if (next === "'") out.push(0x27);
            else if (next === "n") out.push(0x0a);
            else if (next === "r") out.push(0x0d);
            else if (next === "t") out.push(0x09);
            else if (next === "x") {
                const hex = body.slice(i + 1, i + 3);
                if (!/^[0-9a-fA-F]{2}$/.test(hex)) throw new ValidationError(`Invalid Lua \\x escape "\\x${hex}"`);
                out.push(parseInt(hex, 16));
                i += 2;
            } else if (/[0-9]/.test(next)) {
                let dec = next;
                if (i + 1 < body.length && /[0-9]/.test(body[i + 1])) dec += body[++i];
                if (i + 1 < body.length && /[0-9]/.test(body[i + 1])) dec += body[++i];
                const val = parseInt(dec, 10);
                if (val > 255) throw new ValidationError(`Lua decimal byte escape out of range: \\${dec}`);
                out.push(val);
            } else {
                throw new ValidationError(`Unsupported Lua escape "\\${next}"`);
            }
        }
    }
    if (!matched) throw new ValidationError("No Lua string literals found");
    return new Uint8Array(out);
}

export const luaAdapter = createLanguageAdapter({
    id: "lua-bytes",
    name: "Lua",
    extensions: ["lua"],

    async encode(input, options = {}) {
        const mode = options.mode === "table" ? "table" : "binary";
        const bytes = await toUint8Array(input);
        const outName = safeOutputFilename(options);

        if (mode === "table") {
            const body = formatHexArrayBody(bytes);
            return [
                bytes.length === 0 ? "local DATA = {}" : `local DATA = {\n${body}\n}`,
                `local f = assert(io.open("${outName}", "wb"))`,
                "for i = 1, #DATA do f:write(string.char(DATA[i])) end",
                "f:close()",
                ""
            ].join("\n");
        }

        const expr = encodeLuaString(bytes);
        return [
            `local DATA = ${expr}`,
            `local f = assert(io.open("${outName}", "wb"))`,
            "f:write(DATA)",
            "f:close()",
            ""
        ].join("\n");
    },

    async decode(text) {
        assertTextInput(text, "Lua");
        const dataLineMatch = text.match(/local\s+DATA\s*=\s*([\s\S]*?)(?:\r?\nlocal\s+f\b|$)/);
        const region = dataLineMatch ? dataLineMatch[1].trim() : text;
        if (region.startsWith("table.concat") || region.startsWith('"')) {
            return decodeLuaStringLiterals(region);
        }
        const inner = extractBetweenDelimiters(region, /\{([\s\S]*?)\}/, "Lua byte table");
        return parseNumericByteTokens(inner, "Lua table");
    }
});
