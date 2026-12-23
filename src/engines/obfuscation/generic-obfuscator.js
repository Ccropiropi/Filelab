/**
 * FILELAB Obfuscation Engine — Extensible Language Plugins (Lua & JSON)
 */
import { computeDiffSummary, OBFUSCATION_GLOBAL_WARNING, obfuscationRegistry } from "./obfuscator-registry.js";
import { assertTextInput } from "../../core/validation.js";

export const luaObfuscatorAdapter = {
    id: "obf-lua",
    name: "Lua Obfuscator",
    language: "lua",
    extensions: ["lua"],
    modes: ["minify", "stringProtection", "deadCode", "combined"],
    capabilities: {
        minification: true,
        identifierRenaming: false,
        stringTransformation: true,
        controlFlow: false,
        deadCodeInsertion: true,
        sourceMapSupported: false
    },

    async transform(source, options = {}) {
        assertTextInput(source, "Lua source");
        const mode = options.mode || "combined";
        let code = source.replace(/--\[\[[\s\S]*?\]\]/g, "").replace(/--[^\n]*/g, "");
        if (mode === "stringProtection" || mode === "combined") {
            code = code.replace(/"((?:\\.|[^"\\])*)"/g, (_, inner) => {
                let esc = '"';
                for (let i = 0; i < inner.length; i++) {
                    esc += "\\" + String(inner.charCodeAt(i)).padStart(3, "0");
                }
                return esc + '"';
            });
        }
        if (mode === "deadCode" || mode === "combined") {
            code = `if (1 == 2) then local _fl_unused = 0 end\n` + code;
        }
        if (mode === "minify" || mode === "combined") {
            code = code.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).join(" ");
        }
        return {
            language: "lua",
            mode,
            obfuscatedCode: code,
            sourceMap: null,
            warnings: [OBFUSCATION_GLOBAL_WARNING],
            stats: computeDiffSummary(source, code),
            originalRetained: true
        };
    }
};

obfuscationRegistry.register(luaObfuscatorAdapter);
