/**
 * Phase 1 Release-Blocking Roundtrip & Integrity Tests
 */
import { assert, assertBytesEqual, assertEquals, assertRejects } from "../runner.js";
import { representationRegistry } from "../../src/engines/encoding/registry.js";
import { sha256Hex, Sha256Stream } from "../../src/engines/integrity/sha256.js";
import { compareIntegrity } from "../../src/engines/integrity/compare.js";
import { createFileArtifact, sniffFormat, attachReconstructedOutput } from "../../src/core/file-manager.js";

function makeSyntheticPng(payloadLen = 512) {
    const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    const ihdr = [
        0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
        0x00, 0x00, 0x00, 0x20, 0x00, 0x00, 0x00, 0x20,
        0x08, 0x06, 0x00, 0x00, 0x00, 0x73, 0x7a, 0x7a, 0xf4
    ];
    const out = new Uint8Array(sig.length + ihdr.length + payloadLen);
    out.set(sig, 0);
    out.set(ihdr, sig.length);
    for (let i = sig.length + ihdr.length; i < out.length; i++) {
        out[i] = (i * 37 + 13) & 0xff;
    }
    return out;
}

function makeSyntheticMp3(len = 1024) {
    const out = new Uint8Array(len);
    out.set([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00], 0);
    for (let i = 10; i < len; i++) out[i] = (i * 19 + 0xff) & 0xff;
    return out;
}

export function registerEncodingTests(suite) {
    suite.test("Phase 1 / Integrity", "Streaming Sha256Stream matches Web Crypto digest across edge sizes", async () => {
        for (const size of [0, 1, 55, 56, 63, 64, 65, 1024, 65539]) {
            const buf = new Uint8Array(size);
            for (let i = 0; i < size; i++) buf[i] = (i * 131 + 7) & 0xff;
            const subtleBuf = await crypto.subtle.digest("SHA-256", buf);
            const expected = Array.from(new Uint8Array(subtleBuf)).map((b) => b.toString(16).padStart(2, "0")).join("");

            const stream = new Sha256Stream();
            stream.update(buf.subarray(0, Math.floor(size / 3)));
            stream.update(buf.subarray(Math.floor(size / 3)));
            const actual = stream.digestHex();
            assertEquals(actual, expected, `SHA-256 mismatch at size ${size}`);
        }
    });

    suite.test("Phase 1 / Roundtrip", "PNG -> Base64 -> PNG preserves identical SHA-256", async () => {
        const png = makeSyntheticPng(777);
        const origHash = await sha256Hex(png);
        const b64 = representationRegistry.get("base64");
        const text = await b64.encode(png);
        const decoded = await b64.decode(text);
        const cmp = await compareIntegrity(png, decoded, { expectedSha256: origHash });
        assert(cmp.exactMatch, "PNG Base64 roundtrip hash mismatch");
        assertEquals(cmp.reconstructedSha256, origHash);
    });

    suite.test("Phase 1 / Roundtrip", "MP3 -> Hex (continuous & dump) -> MP3 preserves identical SHA-256", async () => {
        const mp3 = makeSyntheticMp3(1200);
        const hex = representationRegistry.get("hex");
        for (const mode of ["continuous", "dump"]) {
            const text = await hex.encode(mp3, { mode });
            const decoded = await hex.decode(text);
            const cmp = await compareIntegrity(mp3, decoded);
            assert(cmp.exactMatch, `MP3 Hex (${mode}) roundtrip mismatch`);
        }
    });

    suite.test("Phase 1 / Roundtrip", "All Phase 1 encodings roundtrip 0-byte, 1-byte, 2-byte, 3-byte, 4-byte, and full 0..255 bytes", async () => {
        const allBytes = new Uint8Array(256);
        for (let i = 0; i < 256; i++) allBytes[i] = i;
        const samples = [
            new Uint8Array(0),
            new Uint8Array([0]),
            new Uint8Array([0xff, 0x00]),
            new Uint8Array([0x01, 0x7f, 0x80]),
            new Uint8Array([0x00, 0x00, 0x00, 0x00]),
            allBytes
        ];

        const adapters = [
            { id: "hex", opts: {} },
            { id: "binary", opts: {} },
            { id: "decimal", opts: {} },
            { id: "ascii", opts: {} },
            { id: "base64", opts: { variant: "standard" } },
            { id: "base64", opts: { variant: "url", omitPadding: true } },
            { id: "base32", opts: { variant: "standard" } },
            { id: "base32", opts: { variant: "hex" } },
            { id: "base85", opts: { variant: "ascii85" } },
            { id: "base85", opts: { variant: "rfc1924" } }
        ];

        for (const { id, opts } of adapters) {
            const adapter = representationRegistry.get(id);
            for (const sample of samples) {
                const encoded = await adapter.encode(sample, opts);
                const valid = await adapter.validate(encoded, opts);
                assert(valid.valid, `${id} validate failed: ${valid.error}`);
                const decoded = await adapter.decode(encoded, opts);
                assertBytesEqual(decoded, sample, `${id} (${JSON.stringify(opts)}) len=${sample.length}`);
            }
        }
    });

    suite.test("Phase 1 / Edge Cases", "Unicode/weird filenames & extension-spoofed ZIP inside photo.jpg detected cleanly", async () => {
        const zipSig = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00]);
        const artifact = await createFileArtifact(zipSig, { name: "résumé 日本語 ..\\photo.jpg", mime: "image/jpeg" });
        assertEquals(artifact.originalBytes.detectedFormat, "ZIP");
        assert(artifact.originalBytes.extensionMismatch, "Should flag .jpg containing ZIP magic bytes");
        assertEquals(artifact.originalBytes.filename, "résumé 日本語 ..\\photo.jpg");

        const hexText = await representationRegistry.get("hex").encode(artifact.originalBytes.blob);
        const restored = await representationRegistry.get("hex").decode(hexText);
        const updated = await attachReconstructedOutput(artifact, restored, "hex");
        assert(updated.reconstructedOutput.matchesOriginal, "Reconstructed SHA-256 must match original");
    });

    suite.test("Phase 1 / Edge Cases", "Malformed decoder inputs reject with ValidationError without crashing", async () => {
        await assertRejects(() => representationRegistry.get("hex").decode("abc"), "VALIDATION_ERROR");
        await assertRejects(() => representationRegistry.get("binary").decode("0101"), "VALIDATION_ERROR");
        await assertRejects(() => representationRegistry.get("decimal").decode("256"), "VALIDATION_ERROR");
        await assertRejects(() => representationRegistry.get("base64").decode("!@#"), "VALIDATION_ERROR");
        await assertRejects(() => representationRegistry.get("ascii").decode("\\xZZ"), "VALIDATION_ERROR");
    });

    suite.test("Phase 1 / Large File", "Chunked 12 MiB binary Blob encodes/decodes via Base64 & hashes without mismatch", async () => {
        const size = 12 * 1024 * 1024 + 5;
        const data = new Uint8Array(size);
        for (let i = 0; i < size; i += 97) data[i] = (i * 17) & 0xff;
        const blob = new Blob([data]);
        const origHash = await sha256Hex(blob);

        const b64Blob = await representationRegistry.get("base64").encode(blob, { asBlob: true });
        assert(b64Blob instanceof Blob, "asBlob should return a Blob");
        const decoded = await representationRegistry.get("base64").decode(b64Blob);
        const outHash = await sha256Hex(decoded);
        assertEquals(outHash, origHash, "12 MiB Base64 streaming roundtrip SHA-256 mismatch");
    });
}
