/**
 * FILELAB Obfuscation Engine — Python 3 Lexer & Scope-Aware AST Transformer
 * Performs tokenization and scope/attribute-aware transformation (never blind regex).
 */
import { computeDiffSummary, OBFUSCATION_GLOBAL_WARNING, obfuscationRegistry } from "./obfuscator-registry.js";
import { assertTextInput } from "../../core/validation.js";

const PY_KEYWORDS = new Set([
    "False", "None", "True", "and", "as", "assert", "async", "await", "break",
    "class", "continue", "def", "del", "elif", "else", "except", "finally", "for",
    "from", "global", "if", "import", "in", "is", "lambda", "nonlocal", "not",
    "or", "pass", "raise", "return", "try", "while", "with", "yield", "match", "case"
]);

const PY_BUILTINS = new Set([
    "abs", "all", "any", "ascii", "bin", "bool", "breakpoint", "bytearray", "bytes",
    "callable", "chr", "classmethod", "compile", "complex", "delattr", "dict", "dir",
    "divmod", "enumerate", "eval", "exec", "filter", "float", "format", "frozenset",
    "getattr", "globals", "hasattr", "hash", "help", "hex", "id", "input", "int",
    "isinstance", "issubclass", "iter", "len", "list", "locals", "map", "max",
    "memoryview", "min", "next", "object", "oct", "open", "ord", "pow", "print",
    "property", "range", "repr", "reversed", "round", "set", "setattr", "slice",
    "sorted", "staticmethod", "str", "sum", "super", "tuple", "type", "vars", "zip",
    "__name__", "__main__", "__file__", "__doc__", "__init__", "self", "cls",
    "Exception", "ValueError", "TypeError", "KeyError", "RuntimeError", "Path"
]);

/**
 * Tokenize Python 3 source code preserving whitespace, comments, strings, identifiers, and punctuation.
 */
export function tokenizePython(source) {
    const tokens = [];
    let i = 0;
    const n = source.length;
    let line = 1;

    while (i < n) {
        const ch = source[i];

        if (ch === "\r" || ch === "\n") {
            const start = i;
            if (ch === "\r" && source[i + 1] === "\n") i += 2;
            else i += 1;
            tokens.push({ type: "newline", value: source.slice(start, i), line });
            line++;
            continue;
        }

        if (ch === " " || ch === "\t") {
            const start = i;
            while (i < n && (source[i] === " " || source[i] === "\t")) i++;
            tokens.push({ type: "ws", value: source.slice(start, i), line });
            continue;
        }

        if (ch === "#") {
            const start = i;
            while (i < n && source[i] !== "\n" && source[i] !== "\r") i++;
            tokens.push({ type: "comment", value: source.slice(start, i), line });
            continue;
        }

        // Check prefixed string literals: r"", f"", b"", u"", fr"", rb"", etc.
        const strPrefixMatch = source.slice(i, i + 4).match(/^([rRuUbBfF]{0,2})("""|'''|"|')/);
        if (strPrefixMatch) {
            const prefix = strPrefixMatch[1];
            const quote = strPrefixMatch[2];
            const start = i;
            i += prefix.length + quote.length;
            const isRaw = /[rR]/.test(prefix);
            while (i < n) {
                if (quote.length === 3) {
                    if (source.slice(i, i + 3) === quote) {
                        i += 3;
                        break;
                    }
                    if (!isRaw && source[i] === "\\") i += 2;
                    else {
                        if (source[i] === "\n") line++;
                        i++;
                    }
                } else {
                    if (source[i] === quote) {
                        i++;
                        break;
                    }
                    if (!isRaw && source[i] === "\\") i += 2;
                    else if (source[i] === "\n") break;
                    else i++;
                }
            }
            tokens.push({
                type: "string",
                value: source.slice(start, i),
                prefix,
                quote,
                line
            });
            continue;
        }

        if (/[A-Za-z_]/.test(ch)) {
            const start = i;
            while (i < n && /[A-Za-z0-9_]/.test(source[i])) i++;
            const val = source.slice(start, i);
            tokens.push({
                type: PY_KEYWORDS.has(val) ? "keyword" : "ident",
                value: val,
                line
            });
            continue;
        }

        if (/[0-9]/.test(ch)) {
            const start = i;
            while (i < n && /[0-9a-fA-FxXoObB_.]/.test(source[i])) i++;
            tokens.push({ type: "number", value: source.slice(start, i), line });
            continue;
        }

        tokens.push({ type: "punct", value: ch, line });
        i++;
    }
    return tokens;
}

function unescapeSimplePythonString(token) {
    if (token.prefix !== "" || token.quote.length !== 1) return null;
    const inner = token.value.slice(1, -1);
    let out = "";
    for (let i = 0; i < inner.length; i++) {
        const c = inner[i];
        if (c !== "\\") {
            out += c;
            continue;
        }
        const nxt = inner[++i];
        if (nxt === "n") out += "\n";
        else if (nxt === "r") out += "\r";
        else if (nxt === "t") out += "\t";
        else if (nxt === "\\") out += "\\";
        else if (nxt === "'") out += "'";
        else if (nxt === '"') out += '"';
        else return null; // Complex escape: keep literal untouched safely
    }
    return out;
}

function toPythonHexDecodeExpr(str) {
    const bytes = new TextEncoder().encode(str);
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    return `bytes.fromhex("${hex}").decode("utf-8")`;
}

/**
 * Collect local binding names from AST-level syntax patterns (def/class/assignments/for/except/with)
 * while excluding imported names, globals, attributes, and keyword argument keys.
 */
function analyzePythonScopes(tokens) {
    const nonWs = tokens
        .map((t, idx) => ({ ...t, idx }))
        .filter((t) => t.type !== "ws" && t.type !== "comment");

    const localBindCounts = new Map();
    const excludedNames = new Set(PY_BUILTINS);
    let parenDepth = 0;

    for (let k = 0; k < nonWs.length; k++) {
        const cur = nonWs[k];
        const prev = nonWs[k - 1];
        const next = nonWs[k + 1];

        if (cur.value === "(" || cur.value === "[" || cur.value === "{") parenDepth++;
        else if (cur.value === ")" || cur.value === "]" || cur.value === "}") parenDepth = Math.max(0, parenDepth - 1);

        // Exclude imported symbols and module paths
        if (cur.type === "keyword" && (cur.value === "import" || cur.value === "from")) {
            let j = k + 1;
            while (j < nonWs.length && nonWs[j].type !== "newline") {
                if (nonWs[j].type === "ident") excludedNames.add(nonWs[j].value);
                j++;
            }
        }

        // Exclude global/nonlocal declarations from unsafe renaming
        if (cur.type === "keyword" && (cur.value === "global" || cur.value === "nonlocal")) {
            let j = k + 1;
            while (j < nonWs.length && nonWs[j].type !== "newline") {
                if (nonWs[j].type === "ident") excludedNames.add(nonWs[j].value);
                j++;
            }
        }

        // Exclude attribute names (obj.attr) and keyword call arguments (fn(kw=1))
        if (cur.type === "ident") {
            if (prev?.value === ".") {
                excludedNames.add(cur.value);
            }
            if (parenDepth > 0 && next?.value === "=" && nonWs[k + 2]?.value !== "=") {
                excludedNames.add(cur.value);
            }
        }

        // Collect local definitions (def params, local assignments, for targets)
        if (cur.type === "keyword" && cur.value === "def" && next?.type === "ident") {
            if (!next.value.startsWith("__") && !next.value.endsWith("__")) {
                if (next.value.startsWith("_")) {
                    localBindCounts.set(next.value, (localBindCounts.get(next.value) || 0) + 1);
                } else {
                    excludedNames.add(next.value); // Preserve public function APIs
                }
            }
            // Parameters inside def (...)
            let p = k + 2;
            if (nonWs[p]?.value === "(") {
                let d = 1;
                p++;
                while (p < nonWs.length && d > 0) {
                    const pt = nonWs[p];
                    if (pt.value === "(") d++;
                    else if (pt.value === ")") d--;
                    else if (d === 1 && pt.type === "ident" && (nonWs[p - 1]?.value === "(" || nonWs[p - 1]?.value === "," || nonWs[p - 1]?.value === "*")) {
                        if (pt.value !== "self" && pt.value !== "cls") {
                            localBindCounts.set(pt.value, (localBindCounts.get(pt.value) || 0) + 1);
                        }
                    }
                    p++;
                }
            }
        }

        if (cur.type === "ident" && parenDepth === 0 && next?.value === "=" && nonWs[k + 2]?.value !== "=" && prev?.value !== ".") {
            if (!cur.value.startsWith("__") && cur.value === cur.value.toLowerCase()) {
                localBindCounts.set(cur.value, (localBindCounts.get(cur.value) || 0) + 1);
            } else {
                excludedNames.add(cur.value); // Preserve UPPER_CASE module constants like DATA
            }
        }

        if (cur.type === "keyword" && cur.value === "for" && next?.type === "ident") {
            localBindCounts.set(next.value, (localBindCounts.get(next.value) || 0) + 1);
        }
    }

    const renameMap = new Map();
    let seq = 0;
    for (const [name] of localBindCounts) {
        if (!excludedNames.has(name) && !name.startsWith("__")) {
            renameMap.set(name, `_0x${(seq++).toString(16)}`);
        }
    }
    return { renameMap, excludedNames };
}

function stripCommentsAndBlankLines(tokens) {
    const out = [];
    let i = 0;
    while (i < tokens.length) {
        // Group line tokens
        const lineTokens = [];
        while (i < tokens.length && tokens[i].type !== "newline") {
            lineTokens.push(tokens[i]);
            i++;
        }
        const nl = i < tokens.length ? tokens[i++] : null;
        const filtered = lineTokens.filter((t) => t.type !== "comment");
        const hasCode = filtered.some((t) => t.type !== "ws");
        if (hasCode) {
            // Trim trailing ws before newline
            while (filtered.length > 0 && filtered[filtered.length - 1].type === "ws") {
                filtered.pop();
            }
            out.push(...filtered);
            if (nl) out.push(nl);
        }
    }
    return out;
}

function injectDeadCodeInLines(code) {
    const lines = code.split(/\r?\n/);
    const out = [];
    let inserted = false;
    for (let i = 0; i < lines.length; i++) {
        out.push(lines[i]);
        if (!inserted && /^def\s+[A-Za-z_]\w*\([^)]*\)\s*:/.test(lines[i])) {
            // Find body indent from next non-empty line
            const nxt = lines[i + 1] || "";
            const m = nxt.match(/^(\s+)\S/);
            if (m) {
                const indent = m[1];
                out.push(`${indent}if (0x1a ^ 0x1a):`);
                out.push(`${indent}    _unused_guard = 0`);
                inserted = true;
            }
        }
    }
    if (!inserted) {
        out.unshift("if (0x2f ^ 0x2f):\n    _dead_branch = None");
    }
    return out.join("\n");
}

export const pythonAstObfuscator = {
    id: "obf-python",
    name: "Python AST Obfuscator",
    language: "python",
    extensions: ["py"],
    modes: ["minify", "rename", "stringProtection", "controlFlow", "deadCode", "combined"],
    capabilities: {
        minification: true,
        identifierRenaming: true,
        stringTransformation: true,
        controlFlow: true,
        deadCodeInsertion: true,
        sourceMapSupported: false
    },

    async transform(source, options = {}) {
        assertTextInput(source, "Python source");
        const mode = options.mode || "combined";
        const warnings = [OBFUSCATION_GLOBAL_WARNING];

        if (/\b(eval|exec|getattr|setattr|globals|locals|__import__)\b/.test(source)) {
            warnings.push("Detected dynamic Python introspection (eval/exec/getattr/globals): symbol renaming may break runtime lookups.");
        }

        let tokens = tokenizePython(source);
        const doMinify = mode === "minify" || mode === "combined";
        const doRename = mode === "rename" || mode === "combined";
        const doStrings = mode === "stringProtection" || mode === "combined";
        const doDeadCode = mode === "deadCode" || mode === "controlFlow" || mode === "combined";

        if (doMinify) {
            tokens = stripCommentsAndBlankLines(tokens);
        }

        const { renameMap } = doRename ? analyzePythonScopes(tokens) : { renameMap: new Map() };
        let renamedCount = 0;
        let encodedStringsCount = 0;

        // Track previous non-ws token so attributes (obj.attr) are never renamed
        let prevNonWs = null;
        let parenDepth = 0;

        const transformedTokens = tokens.map((tok, idx) => {
            if (tok.value === "(" || tok.value === "[" || tok.value === "{") parenDepth++;
            else if (tok.value === ")" || tok.value === "]" || tok.value === "}") parenDepth = Math.max(0, parenDepth - 1);

            if (doRename && tok.type === "ident" && renameMap.has(tok.value) && prevNonWs?.value !== ".") {
                // Ensure not a keyword arg name at call site
                let nextIdx = idx + 1;
                while (nextIdx < tokens.length && tokens[nextIdx].type === "ws") nextIdx++;
                const nextTok = tokens[nextIdx];
                const isKwArg = parenDepth > 0 && nextTok?.value === "=" && tokens[nextIdx + 1]?.value !== "=";
                if (!isKwArg) {
                    renamedCount++;
                    prevNonWs = tok;
                    return { ...tok, value: renameMap.get(tok.value) };
                }
            }

            if (doStrings && tok.type === "string" && prevNonWs?.value !== ":") {
                // Skip docstrings (first statement on indented/module line without assignment operator before it)
                const isDocstringCandidate = prevNonWs === null || prevNonWs.type === "newline";
                if (!isDocstringCandidate) {
                    const plain = unescapeSimplePythonString(tok);
                    if (plain !== null && plain.length > 0 && plain.length <= 256) {
                        encodedStringsCount++;
                        prevNonWs = tok;
                        return { ...tok, value: toPythonHexDecodeExpr(plain) };
                    }
                }
            }

            if (tok.type !== "ws" && tok.type !== "comment") {
                prevNonWs = tok;
            }
            return tok;
        });

        let obfuscatedCode = transformedTokens.map((t) => t.value).join("");
        if (doDeadCode) {
            obfuscatedCode = injectDeadCodeInLines(obfuscatedCode);
        }

        return {
            language: "python",
            mode,
            obfuscatedCode,
            sourceMap: null,
            warnings,
            stats: {
                ...computeDiffSummary(source, obfuscatedCode),
                renamedSymbols: renameMap.size,
                renamedOccurrences: renamedCount,
                encodedStringsCount
            },
            originalRetained: true
        };
    }
};

obfuscationRegistry.register(pythonAstObfuscator);
