/**
 * FILELAB Language Adapter — C (uint8_t[])
 */
import {
    createLanguageAdapter,
    extractBetweenDelimiters,
    formatHexArrayBody,
    parseNumericByteTokens,
    safeOutputFilename
} from "./shared-wrapper.js";
import { assertTextInput, toUint8Array } from "../../core/validation.js";

export const cAdapter = createLanguageAdapter({
    id: "c-uint8",
    name: "C (uint8_t[])",
    extensions: ["c", "h"],

    async encode(input, options = {}) {
        const bytes = await toUint8Array(input);
        const outName = safeOutputFilename(options);
        if (bytes.length === 0) {
            return [
                "#include <stdint.h>",
                "#include <stddef.h>",
                "",
                `/* Empty payload (0 bytes) -> ${outName} */`,
                "static const uint8_t DATA[1] = { 0 };",
                "static const size_t DATA_LEN = 0;",
                ""
            ].join("\n");
        }
        const body = formatHexArrayBody(bytes);
        return [
            "#include <stdint.h>",
            "#include <stddef.h>",
            "#include <stdio.h>",
            "",
            "static const uint8_t DATA[] = {",
            body,
            "};",
            `static const size_t DATA_LEN = ${bytes.length}u;`,
            "",
            "int main(void) {",
            `    FILE *f = fopen("${outName}", "wb");`,
            "    if (!f) return 1;",
            "    fwrite(DATA, 1, DATA_LEN, f);",
            "    fclose(f);",
            "    return 0;",
            "}",
            ""
        ].join("\n");
    },

    async decode(text) {
        assertTextInput(text, "C");
        if (/DATA_LEN\s*=\s*0u?\s*;/.test(text)) {
            return new Uint8Array(0);
        }
        const inner = extractBetweenDelimiters(text, /DATA(?:\[\s*\d*\s*\])?\s*=\s*\{([\s\S]*?)\}\s*;/, "C uint8_t[]");
        return parseNumericByteTokens(inner, "C uint8_t[]");
    }
});
