/**
 * FILELAB Obfuscation Engine — C / C++ Preprocessor-Safe Lexical Transformer
 * Preserves #include / #define directives; warns explicitly that advanced CFG flattening
 * requires compiler-level passes (e.g., LLVM/OLLVM).
 */
import { computeDiffSummary, OBFUSCATION_GLOBAL_WARNING, obfuscationRegistry } from "./obfuscator-registry.js";
import { assertTextInput } from "../../core/validation.js";

const CPP_RESERVED = new Set([
    "alignas", "alignof", "and", "asm", "auto", "bool", "break", "case", "catch", "char",
    "class", "const", "constexpr", "continue", "default", "delete", "do", "double", "else",
    "enum", "explicit", "export", "extern", "false", "float", "for", "friend", "goto", "if",
    "inline", "int", "long", "namespace", "new", "noexcept", "nullptr", "operator", "private",
    "protected", "public", "register", "return", "short", "signed", "sizeof", "static",
    "struct", "switch", "template", "this", "throw", "true", "try", "typedef", "typename",
    "union", "unsigned", "using", "virtual", "void", "volatile", "while",
    "main", "std", "size_t", "uint8_t", "uint32_t", "int32_t", "FILE", "printf", "fprintf",
    "fopen", "fwrite", "fclose", "vector", "string", "ofstream", "ifstream", "ios"
]);

function encodeStringHexEscapes(lit) {
    const body = lit.slice(1, -1);
    let out = '"';
    for (let i = 0; i < body.length; i++) {
        if (body[i] === "\\" && i + 1 < body.length) {
            out += body[i] + body[i + 1];
            i++;
        } else {
            out += "\\x" + body.charCodeAt(i).toString(16).padStart(2, "0");
        }
    }
    return out + '"';
}

function stripCommentsPreservePreprocAndStrings(source) {
    let out = "";
    let i = 0;
    const n = source.length;
    while (i < n) {
        const ch = source[i];
        if (ch === '"' || ch === "'") {
            const q = ch;
            out += q;
            i++;
            while (i < n) {
                out += source[i];
                if (source[i] === "\\" && i + 1 < n) {
                    i++;
                    out += source[i];
                } else if (source[i] === q) {
                    i++;
                    break;
                }
                i++;
            }
            continue;
        }
        if (ch === "/" && source[i + 1] === "/") {
            while (i < n && source[i] !== "\n") i++;
            continue;
        }
        if (ch === "/" && source[i + 1] === "*") {
            i += 2;
            while (i < n && !(source[i] === "*" && source[i + 1] === "/")) i++;
            i += 2;
            out += " ";
            continue;
        }
        out += ch;
        i++;
    }
    return out;
}

function transformStringsOutsideIncludes(code) {
    let count = 0;
    const lines = code.split(/\r?\n/);
    const transformed = lines.map((line) => {
        if (/^\s*#/.test(line)) return line;
        return line.replace(/"((?:\\.|[^"\\])*)"/g, (full, inner) => {
            if (!inner || inner.length > 128) return full;
            count++;
            return encodeStringHexEscapes(full);
        });
    });
    return { code: transformed.join("\n"), count };
}

function renameSafeLocals(code) {
    // Identify local scalar declarations like `int count =` or `size_t len =`
    const candidates = new Set();
    const declRe = /\b(?:int|long|short|char|size_t|uint8_t|uint32_t|double|float|bool|auto)\s+([A-Za-z_]\w*)\b(?=\s*[=;,\)])/g;
    let m;
    while ((m = declRe.exec(code)) !== null) {
        if (!CPP_RESERVED.has(m[1]) && !/^[A-Z0-9_]+$/.test(m[1])) {
            candidates.add(m[1]);
        }
    }
    const map = new Map();
    let idx = 0;
    for (const name of candidates) {
        map.set(name, `_fl_${(idx++).toString(16)}`);
    }
    if (map.size === 0) return { code, renamed: 0 };

    const lines = code.split(/\r?\n/).map((line) => {
        if (/^\s*#/.test(line)) return line;
        return line.replace(/(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(\b[A-Za-z_]\w*\b)/g, (full, ident, offset, str) => {
            if (!ident) return full;
            const prevChar = offset > 0 ? str[offset - 1] : "";
            if (prevChar === "." || prevChar === ">" || prevChar === ":") return full;
            return map.get(ident) || full;
        });
    });
    return { code: lines.join("\n"), renamed: map.size };
}

function minifyCppPreservePreprocessor(code) {
    return code
        .split(/\r?\n/)
        .map((line) => {
            const trimmed = line.trim();
            if (!trimmed) return "";
            if (trimmed.startsWith("#")) return trimmed;
            return trimmed.replace(/\s+/g, " ");
        })
        .filter(Boolean)
        .join("\n");
}

export const cppObfuscatorAdapter = {
    id: "obf-cpp",
    name: "C / C++ Lexical Obfuscator",
    language: "cpp",
    extensions: ["c", "cpp", "h", "hpp"],
    modes: ["minify", "rename", "stringProtection", "deadCode", "combined"],
    capabilities: {
        minification: true,
        identifierRenaming: true,
        stringTransformation: true,
        controlFlow: false,
        deadCodeInsertion: true,
        sourceMapSupported: false
    },

    async transform(source, options = {}) {
        assertTextInput(source, "C/C++ source");
        const mode = options.mode || "combined";
        const warnings = [
            OBFUSCATION_GLOBAL_WARNING,
            "C/C++ browser obfuscation performs lexical & preprocessor-safe transformation; advanced control-flow flattening requires compiler-based tooling (e.g., LLVM passes)."
        ];

        let code = stripCommentsPreservePreprocAndStrings(source);
        let encodedStringsCount = 0;
        let renamedSymbols = 0;

        if (mode === "stringProtection" || mode === "combined") {
            const res = transformStringsOutsideIncludes(code);
            code = res.code;
            encodedStringsCount = res.count;
        }
        if (mode === "rename" || mode === "combined") {
            const res = renameSafeLocals(code);
            code = res.code;
            renamedSymbols = res.renamed;
        }
        if (mode === "deadCode" || mode === "combined") {
            code = code.replace(/(int\s+main\s*\([^)]*\)\s*\{)/, "$1 if ((0x33 ^ 0x33)) { volatile int _fl_dead = 1; (void)_fl_dead; }");
        }
        if (mode === "minify" || mode === "combined") {
            code = minifyCppPreservePreprocessor(code);
        }

        return {
            language: "cpp",
            mode,
            obfuscatedCode: code,
            sourceMap: null,
            warnings,
            stats: {
                ...computeDiffSummary(source, code),
                renamedSymbols,
                encodedStringsCount
            },
            originalRetained: true
        };
    }
};

obfuscationRegistry.register(cppObfuscatorAdapter);
