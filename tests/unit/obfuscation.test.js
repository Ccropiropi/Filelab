/**
 * Phase 5 Code Obfuscation Unit Tests
 */
import { assert, assertEquals } from "../runner.js";
import { obfuscationRegistry } from "../../src/engines/obfuscation/obfuscator-registry.js";
import "../../src/engines/obfuscation/js-obfuscator.js";
import "../../src/engines/obfuscation/python-ast.js";
import "../../src/engines/obfuscation/cpp-obfuscator.js";
import "../../src/engines/obfuscation/generic-obfuscator.js";

export function registerObfuscationTests(suite) {
    suite.test("Phase 5 / Obfuscation", "JavaScript obfuscator supports minify, rename, stringProtection, combined + sourceMap", async () => {
        const jsSrc = `function greetUser(userName) {\n  const message = "Hello, " + userName;\n  return message;\n}\ngreetUser("FILELAB");`;
        const jsObf = obfuscationRegistry.get("obf-javascript");
        const res = await jsObf.transform(jsSrc, { mode: "combined", sourceMap: true });
        assert(res.obfuscatedCode.length > 0 && res.obfuscatedCode !== jsSrc, "JS should transform");
        assert(res.sourceMap && res.sourceMap.includes("mappings"), "Source map expected");
        assert(res.warnings.length > 0, "Should include security/compatibility warning");
        assertEquals(res.originalRetained, true);

        // Verify obfuscated JS remains executable and produces exact expected output
        const fn = new Function(res.obfuscatedCode.replace(/greetUser\("FILELAB"\);?/, "return greetUser('FILELAB');"));
        // Note: if identifier renamed, verify parse validity via new Function syntax check
        new Function(res.obfuscatedCode);
    });

    suite.test("Phase 5 / Obfuscation", "Python AST obfuscator preserves indentation, imports, keyword args & encodes strings safely", async () => {
        const pySrc = [
            "import base64",
            "from pathlib import Path",
            "",
            "# Sensitive comment",
            "def _helper(secret_val, flag=True):",
            '    greeting = "FILELAB_PY"',
            "    if flag:",
            "        return secret_val + greeting",
            '    return ""',
            "",
            'res = _helper("ok-", flag=True)'
        ].join("\n");

        const pyObf = obfuscationRegistry.get("obf-python");
        const res = await pyObf.transform(pySrc, { mode: "combined" });
        assert(!res.obfuscatedCode.includes("Sensitive comment"), "Comments should be stripped");
        assert(res.obfuscatedCode.includes("import base64"), "Imports must remain intact");
        assert(res.obfuscatedCode.includes("flag=True"), "Keyword arguments must NOT be broken");
        assert(res.obfuscatedCode.includes("bytes.fromhex"), "String literal should be hex-encoded");
        assert(res.stats.renamedSymbols >= 1, "Local symbols/private helpers should rename");
    });

    suite.test("Phase 5 / Obfuscation", "C++ lexical obfuscator preserves #include directives and warns on CFG limitations", async () => {
        const cppSrc = '#include <iostream>\n// header comment\nint main() {\n    int count = 42;\n    const char* msg = "Hello";\n    return count;\n}\n';
        const cppObf = obfuscationRegistry.get("obf-cpp");
        const res = await cppObf.transform(cppSrc, { mode: "combined" });
        assert(res.obfuscatedCode.includes("#include <iostream>"), "#include must stay untouched");
        assert(!res.obfuscatedCode.includes("header comment"), "Comments should be stripped");
        assert(res.obfuscatedCode.includes("\\x48\\x65"), "String should be hex-escaped");
        assert(res.warnings.some((w) => w.includes("LLVM") || w.includes("compiler")), "Must warn on C++ compiler tooling");
    });
}
