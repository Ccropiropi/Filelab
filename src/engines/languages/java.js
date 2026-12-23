/**
 * FILELAB Language Adapter — Java (Base64 Wrapper & byte[])
 */
import {
    createLanguageAdapter,
    encodeToWrappedBase64,
    extractBetweenDelimiters,
    formatHexArrayBody,
    parseNumericByteTokens,
    safeOutputFilename
} from "./shared-wrapper.js";
import { decodeBase64String } from "../encoding/base64.js";
import { assertTextInput, toUint8Array, ValidationError } from "../../core/validation.js";

export const javaAdapter = createLanguageAdapter({
    id: "java-bytes",
    name: "Java",
    extensions: ["java"],

    async encode(input, options = {}) {
        const mode = options.mode === "bytes" ? "bytes" : "base64";
        const outName = safeOutputFilename(options);

        if (mode === "bytes") {
            const bytes = await toUint8Array(input);
            const body = formatHexArrayBody(bytes, { castPrefix: "(byte) ", indent: "        " });
            return [
                "import java.nio.file.Files;",
                "import java.nio.file.Path;",
                "",
                "public class RestoredFile {",
                bytes.length === 0
                    ? "    public static final byte[] DATA = new byte[0];"
                    : `    public static final byte[] DATA = new byte[] {\n${body}\n    };`,
                "    public static void main(String[] args) throws Exception {",
                `        Files.write(Path.of("${outName}"), DATA);`,
                "    }",
                "}",
                ""
            ].join("\n");
        }

        const wrapped = await encodeToWrappedBase64(input, 76);
        const lines = wrapped ? wrapped.split("\n").map((l) => `        "${l}"`) : ['        ""'];
        return [
            "import java.nio.file.Files;",
            "import java.nio.file.Path;",
            "import java.util.Base64;",
            "",
            "public class RestoredFile {",
            "    private static final String DATA =",
            lines.join(" +\n") + ";",
            "    public static void main(String[] args) throws Exception {",
            "        byte[] out = Base64.getDecoder().decode(DATA);",
            `        Files.write(Path.of("${outName}"), out);`,
            "    }",
            "}",
            ""
        ].join("\n");
    },

    async decode(text) {
        assertTextInput(text, "Java");
        const strMatch = text.match(/String\s+DATA\s*=\s*([\s\S]*?);/);
        if (strMatch) {
            const chunks = [];
            const q = /"([^"]*)"/g;
            let m;
            while ((m = q.exec(strMatch[1])) !== null) chunks.push(m[1]);
            if (chunks.length === 0) throw new ValidationError("No Java Base64 string segments found");
            return decodeBase64String(chunks.join(""));
        }
        if (/new\s+byte\[0\]/.test(text)) return new Uint8Array(0);
        const inner = extractBetweenDelimiters(text, /byte\[\]\s+DATA\s*=\s*(?:new\s+byte\[\]\s*)?\{([\s\S]*?)\}/, "Java byte[]");
        return parseNumericByteTokens(inner, "Java byte[]");
    }
});
