/**
 * FILELAB Language Adapters Index — Registers all 12 programming language representations.
 */
import { representationRegistry } from "../encoding/registry.js";
import { pythonAdapter } from "./python.js";
import { javascriptAdapter } from "./javascript.js";
import { javaAdapter } from "./java.js";
import { cAdapter } from "./c.js";
import { cppAdapter } from "./cpp.js";
import { csharpAdapter } from "./csharp.js";
import { rubyAdapter } from "./ruby.js";
import { goAdapter } from "./go.js";
import { rustAdapter } from "./rust.js";
import { luaAdapter } from "./lua.js";
import { assemblyAdapter } from "./assembly.js";
import { brainfuckAdapter } from "./brainfuck.js";

export const LANGUAGE_ADAPTERS = [
    pythonAdapter,
    javascriptAdapter,
    javaAdapter,
    cAdapter,
    cppAdapter,
    csharpAdapter,
    rubyAdapter,
    goAdapter,
    rustAdapter,
    luaAdapter,
    assemblyAdapter,
    brainfuckAdapter
];

export function registerLanguageAdapters() {
    for (const adapter of LANGUAGE_ADAPTERS) {
        if (!representationRegistry.has(adapter.id)) {
            representationRegistry.register(adapter, "language");
        }
    }
}

registerLanguageAdapters();
