/**
 * FILELAB Language Adapter — C++ (std::vector<uint8_t>)
 */
import {
    createLanguageAdapter,
    extractBetweenDelimiters,
    formatHexArrayBody,
    parseNumericByteTokens,
    safeOutputFilename
} from "./shared-wrapper.js";
import { assertTextInput, toUint8Array } from "../../core/validation.js";

export const cppAdapter = createLanguageAdapter({
    id: "cpp-vector",
    name: "C++ (std::vector<uint8_t>)",
    extensions: ["cpp", "hpp"],

    async encode(input, options = {}) {
        const bytes = await toUint8Array(input);
        const outName = safeOutputFilename(options);
        const body = formatHexArrayBody(bytes);
        return [
            "#include <cstdint>",
            "#include <fstream>",
            "#include <vector>",
            "",
            bytes.length === 0
                ? "inline const std::vector<uint8_t> DATA = {};"
                : `inline const std::vector<uint8_t> DATA = {\n${body}\n};`,
            "",
            "int main() {",
            `    std::ofstream out("${outName}", std::ios::binary);`,
            "    out.write(reinterpret_cast<const char*>(DATA.data()), static_cast<std::streamsize>(DATA.size()));",
            "    return out ? 0 : 1;",
            "}",
            ""
        ].join("\n");
    },

    async decode(text) {
        assertTextInput(text, "C++");
        const inner = extractBetweenDelimiters(text, /DATA\s*=\s*\{([\s\S]*?)\}\s*;/, "C++ std::vector<uint8_t>");
        return parseNumericByteTokens(inner, "C++ vector");
    }
});
