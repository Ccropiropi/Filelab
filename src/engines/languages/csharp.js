/**
 * FILELAB Language Adapter — C# (byte[] & Base64)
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

export const csharpAdapter = createLanguageAdapter({
    id: "csharp-bytes",
    name: "C#",
    extensions: ["cs"],

    async encode(input, options = {}) {
        const mode = options.mode === "base64" ? "base64" : "bytes";
        const outName = safeOutputFilename(options);

        if (mode === "base64") {
            const wrapped = await encodeToWrappedBase64(input, 76);
            return [
                "using System;",
                "using System.IO;",
                "",
                "public static class RestoredFile {",
                '    private const string Data = @"',
                wrapped,
                '";',
                "    public static void Main() {",
                '        var cleaned = Data.Replace("\\r", "").Replace("\\n", "");',
                `        File.WriteAllBytes("${outName}", Convert.FromBase64String(cleaned));`,
                "    }",
                "}",
                ""
            ].join("\n");
        }

        const bytes = await toUint8Array(input);
        const body = formatHexArrayBody(bytes, { indent: "        " });
        return [
            "using System.IO;",
            "",
            "public static class RestoredFile {",
            bytes.length === 0
                ? "    public static readonly byte[] Data = new byte[0];"
                : `    public static readonly byte[] Data = new byte[] {\n${body}\n    };`,
            "    public static void Main() {",
            `        File.WriteAllBytes("${outName}", Data);`,
            "    }",
            "}",
            ""
        ].join("\n");
    },

    async decode(text) {
        assertTextInput(text, "C#");
        if (/const\s+string\s+Data\s*=\s*@"([\s\S]*?)";/.test(text)) {
            return decodeBase64PayloadBlock(text, /const\s+string\s+Data\s*=\s*@"([\s\S]*?)";/, "C# Base64");
        }
        if (/new\s+byte\[0\]/.test(text)) return new Uint8Array(0);
        const inner = extractBetweenDelimiters(text, /byte\[\]\s+Data\s*=\s*(?:new\s+byte\[\]\s*)?\{([\s\S]*?)\}/, "C# byte[]");
        return parseNumericByteTokens(inner, "C# byte[]");
    }
});
