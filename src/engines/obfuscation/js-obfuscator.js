/**
 * FILELAB Obfuscation Engine — JavaScript (via locally vendored javascript-obfuscator)
 */
import { computeDiffSummary, OBFUSCATION_GLOBAL_WARNING, obfuscationRegistry } from "./obfuscator-registry.js";
import { assertTextInput } from "../../core/validation.js";

let loaderPromise = null;

async function ensureJsObfuscator() {
    if (globalThis.JavaScriptObfuscator) {
        return globalThis.JavaScriptObfuscator;
    }
    if (typeof document !== "undefined") {
        if (!loaderPromise) {
            loaderPromise = new Promise((resolve, reject) => {
                const script = document.createElement("script");
                script.src = "/vendor/parsers/javascript-obfuscator/dist/index.browser.js";
                script.async = true;
                script.onload = () => {
                    if (globalThis.JavaScriptObfuscator) {
                        resolve(globalThis.JavaScriptObfuscator);
                    } else {
                        reject(new Error("JavaScriptObfuscator global missing after script load"));
                    }
                };
                script.onerror = () => reject(new Error("Failed to load local javascript-obfuscator bundle"));
                document.head.appendChild(script);
            });
        }
        return loaderPromise;
    }
    if (typeof importScripts === "function") {
        importScripts("/vendor/parsers/javascript-obfuscator/dist/index.browser.js");
        return globalThis.JavaScriptObfuscator;
    }
    throw new Error("JavaScriptObfuscator cannot load in current execution context");
}

function buildPresetOptions(mode, options = {}) {
    const base = {
        compact: mode === "minify" || mode === "combined" || Boolean(options.compact),
        simplify: true,
        renameGlobals: Boolean(options.renameGlobals),
        identifierNamesGenerator: options.identifierNamesGenerator || "hexadecimal",
        sourceMap: options.sourceMap !== false,
        sourceMapMode: "separate"
    };

    switch (mode) {
        case "minify":
            return {
                ...base,
                compact: true,
                controlFlowFlattening: false,
                deadCodeInjection: false,
                stringArray: false,
                mangle: false,
                renameProperties: false
            };
        case "rename":
            return {
                ...base,
                compact: false,
                controlFlowFlattening: false,
                deadCodeInjection: false,
                stringArray: false
            };
        case "stringProtection":
            return {
                ...base,
                stringArray: true,
                stringArrayEncoding: ["base64"],
                stringArrayThreshold: 1,
                stringArrayRotate: true,
                stringArrayShuffle: true,
                controlFlowFlattening: false,
                deadCodeInjection: false
            };
        case "controlFlow":
            return {
                ...base,
                controlFlowFlattening: true,
                controlFlowFlatteningThreshold: 0.75,
                deadCodeInjection: Boolean(options.deadCode)
            };
        case "deadCode":
            return {
                ...base,
                deadCodeInjection: true,
                deadCodeInjectionThreshold: 0.4
            };
        case "combined":
        default:
            return {
                ...base,
                compact: true,
                controlFlowFlattening: true,
                controlFlowFlatteningThreshold: 0.65,
                deadCodeInjection: true,
                deadCodeInjectionThreshold: 0.3,
                stringArray: true,
                stringArrayEncoding: ["rc4"],
                stringArrayThreshold: 0.85,
                stringArrayRotate: true,
                stringArrayShuffle: true,
                splitStrings: true,
                splitStringsChunkLength: 8
            };
    }
}

export const jsObfuscatorAdapter = {
    id: "obf-javascript",
    name: "JavaScript Obfuscator",
    language: "javascript",
    extensions: ["js", "mjs"],
    modes: ["minify", "rename", "stringProtection", "controlFlow", "deadCode", "combined"],
    capabilities: {
        minification: true,
        identifierRenaming: true,
        stringTransformation: true,
        controlFlow: true,
        deadCodeInsertion: true,
        sourceMapSupported: true
    },

    async transform(source, options = {}) {
        assertTextInput(source, "JavaScript source");
        const mode = options.mode || "combined";
        const warnings = [OBFUSCATION_GLOBAL_WARNING];

        if (/\beval\s*\(|new\s+Function\s*\(|import\s*\(/.test(source)) {
            warnings.push("Detected eval(), Function(), or dynamic import(): identifier renaming or string transforms may alter runtime behavior.");
        }

        const lib = await ensureJsObfuscator();
        const obfOpts = buildPresetOptions(mode, options);
        const result = lib.obfuscate(source, obfOpts);
        const obfuscatedCode = result.getObfuscatedCode();
        const sourceMap = obfOpts.sourceMap ? result.getSourceMap() : null;

        return {
            language: "javascript",
            mode,
            obfuscatedCode,
            sourceMap: sourceMap || null,
            warnings,
            stats: computeDiffSummary(source, obfuscatedCode),
            originalRetained: true
        };
    }
};

obfuscationRegistry.register(jsObfuscatorAdapter);
