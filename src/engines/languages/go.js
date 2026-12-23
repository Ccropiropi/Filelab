/**
 * FILELAB Language Adapter — Go ([]byte)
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

export const goAdapter = createLanguageAdapter({
    id: "go-bytes",
    name: "Go ([]byte)",
    extensions: ["go"],

    async encode(input, options = {}) {
        const mode = options.mode === "base64" ? "base64" : "bytes";
        const outName = safeOutputFilename(options);

        if (mode === "base64") {
            const wrapped = await encodeToWrappedBase64(input, 76);
            return [
                "package main",
                "",
                'import ("encoding/base64"; "os"; "strings")',
                "",
                "const dataB64 = `",
                wrapped,
                "`",
                "",
                "func main() {",
                '    cleaned := strings.ReplaceAll(strings.ReplaceAll(dataB64, "\\n", ""), "\\r", "")',
                "    raw, err := base64.StdEncoding.DecodeString(cleaned)",
                "    if err != nil { panic(err) }",
                `    if err := os.WriteFile("${outName}", raw, 0644); err != nil { panic(err) }`,
                "}",
                ""
            ].join("\n");
        }

        const bytes = await toUint8Array(input);
        const body = formatHexArrayBody(bytes, { indent: "\t" });
        return [
            "package main",
            "",
            'import "os"',
            "",
            bytes.length === 0
                ? "var DATA = []byte{}"
                : `var DATA = []byte{\n${body},\n}`,
            "",
            "func main() {",
            `    if err := os.WriteFile("${outName}", DATA, 0644); err != nil { panic(err) }`,
            "}",
            ""
        ].join("\n");
    },

    async decode(text) {
        assertTextInput(text, "Go");
        if (/const\s+dataB64\s*=\s*`([\s\S]*?)`/.test(text)) {
            return decodeBase64PayloadBlock(text, /const\s+dataB64\s*=\s*`([\s\S]*?)`/, "Go Base64");
        }
        const inner = extractBetweenDelimiters(text, /DATA\s*=\s*\[\]byte\{([\s\S]*?)\}/, "Go []byte");
        return parseNumericByteTokens(inner, "Go []byte");
    }
});
