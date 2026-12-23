/**
 * Phase 2 Release-Blocking Language Adapter Roundtrip Tests
 */
import { assert, assertBytesEqual, assertEquals, assertRejects } from "../runner.js";
import { representationRegistry } from "../../src/engines/encoding/registry.js";
import "../../src/engines/languages/index.js";
import { sha256Hex } from "../../src/engines/integrity/sha256.js";
import { compareIntegrity } from "../../src/engines/integrity/compare.js";

function makeSyntheticExe(payloadLen = 640) {
    const out = new Uint8Array(2 + payloadLen);
    out[0] = 0x4d; // 'M'
    out[1] = 0x5a; // 'Z'
    for (let i = 2; i < out.length; i++) {
        out[i] = (i * 53 + 11) & 0xff;
    }
    return out;
}

export function registerLanguageTests(suite) {
    suite.test("Phase 2 / Roundtrip", "EXE -> Python wrapper -> EXE preserves identical SHA-256", async () => {
        const exe = makeSyntheticExe(800);
        const origHash = await sha256Hex(exe);
        const py = representationRegistry.get("python-bytes");
        assertEquals(py.capabilities.executable, false);
        const source = await py.encode(exe, { filename: "sample.exe" });
        assert(source.includes("base64.b64decode"), "Python default wrapper should use base64");
        const decoded = await py.decode(source);
        const cmp = await compareIntegrity(exe, decoded, { expectedSha256: origHash });
        assert(cmp.exactMatch, "EXE Python wrapper SHA-256 mismatch");
    });

    suite.test("Phase 2 / Roundtrip", "All 12 language adapters & alternate modes roundtrip 0-byte and full 0..255 byte range", async () => {
        const fullRange = new Uint8Array(256);
        for (let i = 0; i < 256; i++) fullRange[i] = i;
        const edgeInputs = [
            new Uint8Array(0),
            new Uint8Array([0x00, 0x0a, 0x0d, 0x22, 0x27, 0x5c, 0x7f, 0x80, 0xff]),
            fullRange
        ];

        const cases = [
            { id: "python-bytes", opts: { mode: "base64" } },
            { id: "python-bytes", opts: { mode: "bytes" } },
            { id: "javascript-uint8array", opts: { mode: "base64" } },
            { id: "javascript-uint8array", opts: { mode: "uint8array" } },
            { id: "java-bytes", opts: { mode: "base64" } },
            { id: "java-bytes", opts: { mode: "bytes" } },
            { id: "c-uint8", opts: {} },
            { id: "cpp-vector", opts: {} },
            { id: "csharp-bytes", opts: { mode: "bytes" } },
            { id: "csharp-bytes", opts: { mode: "base64" } },
            { id: "ruby-bytes", opts: { mode: "base64" } },
            { id: "ruby-bytes", opts: { mode: "binary" } },
            { id: "go-bytes", opts: { mode: "bytes" } },
            { id: "go-bytes", opts: { mode: "base64" } },
            { id: "rust-bytes", opts: { mode: "bytes" } },
            { id: "rust-bytes", opts: { mode: "base64" } },
            { id: "lua-bytes", opts: { mode: "binary" } },
            { id: "lua-bytes", opts: { mode: "table" } },
            { id: "assembly-data", opts: { target: "nasm" } },
            { id: "assembly-data", opts: { target: "gas" } },
            { id: "brainfuck-program", opts: {} }
        ];

        for (const { id, opts } of cases) {
            const adapter = representationRegistry.get(id);
            assertEquals(adapter.capabilities.executable, false, `${id} must declare executable: false`);
            for (const sample of edgeInputs) {
                const src = await adapter.encode(sample, { ...opts, filename: "test.bin" });
                const val = await adapter.validate(src, opts);
                assert(val.valid, `${id} validate failed: ${val.error}`);
                const out = await adapter.decode(src, opts);
                assertBytesEqual(out, sample, `${id} (${JSON.stringify(opts)}) len=${sample.length}`);
            }
        }
    });

    suite.test("Phase 2 / Safety", "Brainfuck VM halts cleanly on infinite loops & rejects interactive ','", async () => {
        const bf = representationRegistry.get("brainfuck-program");
        await assertRejects(() => bf.decode("+[]"), "VALIDATION_ERROR");
        await assertRejects(() => bf.decode(",."), "VALIDATION_ERROR");
        await assertRejects(() => bf.decode("[++"), "VALIDATION_ERROR");
    });
}
