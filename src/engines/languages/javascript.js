/**
 * FILELAB Language Adapter — JavaScript (Base64 & Uint8Array)
 */
import {
    createLanguageAdapter,
    decodeBase64PayloadBlock,
    encodeToWrappedBase64,
    extractBetweenDelimiters,
    formatHexArrayBody,
    parseNumericByteTokens,
    safeOutputFilename
} from "./shared-wrapper.js";
import { assertTextInput, toUint8Array } from "../../core/validation.js";

export const javascriptAdapter = createLanguageAdapter({
    id: "javascript-uint8array",
    name: "JavaScript",
    extensions: ["js", "mjs"],

    async encode(input, options = {}) {
        const mode = options.mode === "uint8array" ? "uint8array" : "base64";
        const outName = safeOutputFilename(options);

        if (mode === "uint8array") {
            const bytes = await toUint8Array(input);
            const body = formatHexArrayBody(bytes);
            return [
                `// FILELAB JavaScript Uint8Array (${bytes.length} bytes) -> ${outName}`,
                bytes.length === 0
                    ? "export const DATA = new Uint8Array([]);"
                    : `export const DATA = new Uint8Array([\n${body}\n]);`,
                ""
            ].join("\n");
        }

        const wrapped = await encodeToWrappedBase64(input, 76);
        return [
            `// FILELAB JavaScript Base64 wrapper -> ${outName}`,
            "const DATA = `",
            wrapped,
            "`;",
            "",
            "export function decodePayload() {",
            '    const cleaned = DATA.replace(/\\s+/g, "");',
            '    if (typeof Buffer !== "undefined") return new Uint8Array(Buffer.from(cleaned, "base64"));',
            "    const bin = atob(cleaned);",
            "    const bytes = new Uint8Array(bin.length);",
            "    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);",
            "    return bytes;",
            "}",
            ""
        ].join("\n");
    },

    async decode(text) {
        assertTextInput(text, "JavaScript");
        if (/const\s+DATA\s*=\s*`([\s\S]*?)`/.test(text)) {
            return decodeBase64PayloadBlock(text, /const\s+DATA\s*=\s*`([\s\S]*?)`/, "JavaScript Base64");
        }
        if (/const\s+DATA\s*=\s*["']([\s\S]*?)["']/.test(text)) {
            return decodeBase64PayloadBlock(text, /const\s+DATA\s*=\s*["']([\s\S]*?)["']/, "JavaScript Base64");
        }
        const inner = extractBetweenDelimiters(text, /new\s+Uint8Array\(\s*\[([\s\S]*?)\]\s*\)/, "JavaScript Uint8Array");
        return parseNumericByteTokens(inner, "JavaScript Uint8Array");
    }
});
