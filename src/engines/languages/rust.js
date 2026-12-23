/**
 * FILELAB Language Adapter — Rust (&[u8] / Base64 Wrapper)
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

export const rustAdapter = createLanguageAdapter({
    id: "rust-bytes",
    name: "Rust (&[u8])",
    extensions: ["rs"],

    async encode(input, options = {}) {
        const mode = options.mode === "base64" ? "base64" : "bytes";
        const outName = safeOutputFilename(options);

        if (mode === "base64") {
            const wrapped = await encodeToWrappedBase64(input, 76);
            return [
                `// FILELAB Rust Base64 payload -> ${outName}`,
                'pub const DATA_B64: &str = "',
                wrapped,
                '";',
                ""
            ].join("\n");
        }

        const bytes = await toUint8Array(input);
        const body = formatHexArrayBody(bytes);
        return [
            "use std::fs;",
            "",
            bytes.length === 0
                ? "pub const DATA: &[u8] = &[];"
                : `pub const DATA: &[u8] = &[\n${body},\n];`,
            "",
            "fn main() -> std::io::Result<()> {",
            `    fs::write("${outName}", DATA)`,
            "}",
            ""
        ].join("\n");
    },

    async decode(text) {
        assertTextInput(text, "Rust");
        if (/pub\s+const\s+DATA_B64:\s*&str\s*=\s*"([\s\S]*?)";/.test(text)) {
            return decodeBase64PayloadBlock(text, /pub\s+const\s+DATA_B64:\s*&str\s*=\s*"([\s\S]*?)";/, "Rust Base64");
        }
        const inner = extractBetweenDelimiters(text, /DATA(?:\s*:\s*&\[u8\])?\s*=\s*&\[([\s\S]*?)\]\s*;/, "Rust &[u8]");
        return parseNumericByteTokens(inner, "Rust &[u8]");
    }
});
