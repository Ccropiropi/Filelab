/**
 * FILELAB Language Adapter — Assembly (NASM db / GAS .byte)
 */
import {
    createLanguageAdapter,
    formatHexArrayBody,
    parseNumericByteTokens,
    safeOutputFilename
} from "./shared-wrapper.js";
import { assertTextInput, toUint8Array, ValidationError } from "../../core/validation.js";

export const assemblyAdapter = createLanguageAdapter({
    id: "assembly-data",
    name: "Assembly (NASM / GAS)",
    extensions: ["asm", "s"],

    async encode(input, options = {}) {
        const target = options.target === "gas" ? "gas" : "nasm";
        const bytes = await toUint8Array(input);
        const outName = safeOutputFilename(options);

        if (target === "gas") {
            if (bytes.length === 0) {
                return [
                    `/* FILELAB GAS Assembly (${outName}, 0 bytes) */`,
                    ".section .rodata",
                    ".globl data_bytes",
                    "data_bytes:",
                    ".set data_len, 0",
                    ""
                ].join("\n");
            }
            const lines = [];
            for (let i = 0; i < bytes.length; i += 16) {
                const slice = bytes.subarray(i, Math.min(i + 16, bytes.length));
                const row = Array.from(slice, (b) => "0x" + b.toString(16).padStart(2, "0")).join(", ");
                lines.push(`    .byte ${row}`);
            }
            return [
                `/* FILELAB GAS Assembly (${outName}, ${bytes.length} bytes) */`,
                ".section .rodata",
                ".globl data_bytes",
                "data_bytes:",
                ...lines,
                ".set data_len, . - data_bytes",
                ""
            ].join("\n");
        }

        if (bytes.length === 0) {
            return [
                `; FILELAB NASM Assembly (${outName}, 0 bytes)`,
                "section .rodata",
                "global data_bytes",
                "data_bytes:",
                "data_len equ 0",
                ""
            ].join("\n");
        }
        const lines = [];
        for (let i = 0; i < bytes.length; i += 16) {
            const slice = bytes.subarray(i, Math.min(i + 16, bytes.length));
            const row = Array.from(slice, (b) => "0x" + b.toString(16).padStart(2, "0")).join(", ");
            lines.push(`    db ${row}`);
        }
        return [
            `; FILELAB NASM Assembly (${outName}, ${bytes.length} bytes)`,
            "section .rodata",
            "global data_bytes",
            "data_bytes:",
            ...lines,
            "data_len equ $ - data_bytes",
            ""
        ].join("\n");
    },

    async decode(text) {
        assertTextInput(text, "Assembly");
        if (/(?:data_len\s+equ\s+0|\.set\s+data_len,\s*0)\b/.test(text)) {
            return new Uint8Array(0);
        }
        const byteChunks = [];
        const lines = text.split(/\r?\n/);
        for (const raw of lines) {
            const line = raw.replace(/;.*$/, "").replace(/\/\*[\s\S]*?\*\//g, "").trim();
            const m = line.match(/^(?:db|\.byte)\s+(.+)$/i);
            if (m) byteChunks.push(m[1]);
        }
        if (byteChunks.length === 0) {
            throw new ValidationError("No Assembly db or .byte directives found");
        }
        return parseNumericByteTokens(byteChunks.join(", "), "Assembly data");
    }
});
