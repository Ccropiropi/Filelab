/**
 * Phase 3 Release-Blocking Compression Roundtrip Tests
 */
import { assert, assertBytesEqual, assertEquals, assertRejects } from "../runner.js";
import { compressionRegistry, compressWithStats, batchCompress } from "../../src/engines/compression/compression-registry.js";
import { sha256Hex } from "../../src/engines/integrity/sha256.js";

export function registerCompressionTests(suite) {
    const repetitive = new TextEncoder().encode("FILELAB compression payload test line 0123456789ABCDEF!\n".repeat(120));
    const binaryMixed = new Uint8Array(1024);
    for (let i = 0; i < binaryMixed.length; i++) binaryMixed[i] = (i * 29) & 0xff;

    suite.test("Phase 3 / Roundtrip", "GZIP, Deflate, Brotli, Zstd, XZ, and LZMA roundtrip with identical SHA-256", async () => {
        for (const alg of ["gzip", "deflate", "brotli", "zstd", "xz", "lzma"]) {
            const res = await compressWithStats(alg, repetitive, { filename: "sample.txt", verifyBeforeExport: true });
            assert(res.verifiedRoundtrip, `${alg} pre-export verification failed`);
            assert(res.savingsPercent > 50, `${alg} expected >50% savings on repetitive data, got ${res.savingsPercent}%`);

            const adapter = compressionRegistry.get(alg);
            const restored = await adapter.decompress(res.compressedBytes);
            assertEquals(await sha256Hex(restored), res.originalSha256, `${alg} roundtrip SHA-256 mismatch`);
        }
    });

    suite.test("Phase 3 / Roundtrip", "ZIP -> Zstd -> ZIP preserves identical SHA-256 after decompression", async () => {
        const zip = compressionRegistry.get("zip");
        const zstd = compressionRegistry.get("zstd");

        const archive = await zip.compress([
            { path: "docs/readme.txt", data: repetitive },
            { path: "bin/blob.bin", data: binaryMixed }
        ], { includeDirectories: true });
        const zipHash = await sha256Hex(archive);

        const zstdWrapped = await zstd.compress(archive, { level: 5 });
        const restoredZip = await zstd.decompress(zstdWrapped);
        assertEquals(await sha256Hex(restoredZip), zipHash, "ZIP -> Zstd -> ZIP hash mismatch");

        const entries = await zip.decompress(restoredZip, { returnEntries: true });
        assertBytesEqual(entries["docs/readme.txt"], repetitive, "ZIP nested text entry mismatch");
        assertBytesEqual(entries["bin/blob.bin"], binaryMixed, "ZIP nested binary entry mismatch");
    });

    suite.test("Phase 3 / Batch & Metrics", "Batch ZIP preserves folders & incompressible random bytes show negative savings warning", async () => {
        const rand = crypto.getRandomValues(new Uint8Array(2048));
        const res = await compressWithStats("gzip", rand, { verifyBeforeExport: true });
        assert(res.grewInSize && res.savingsPercent < 0, "Random bytes should expand slightly with negative savings");

        const batch = await batchCompress([
            { path: "folder/a.txt", filename: "a.txt", data: repetitive },
            { path: "folder/sub/b.bin", filename: "b.bin", data: binaryMixed }
        ], "zip", { includeDirectories: true, includeManifest: true, verifyBeforeExport: true });
        assertEquals(batch.mode, "archive");
        assert(batch.verifiedRoundtrip, "Batch ZIP verification failed");
    });

    suite.test("Phase 3 / Decompression Limits", "Decompression bomb guardrails reject GZIP and ZIP payloads exceeding maxOutputBytes", async () => {
        const bombData = new Uint8Array(64 * 1024); // 64 KiB highly compressible zeros
        const gzip = compressionRegistry.get("gzip");
        const gzBytes = await gzip.compress(bombData, { level: 9 });
        await assertRejects(() => gzip.decompress(gzBytes, { maxOutputBytes: 4096 }), "VALIDATION_ERROR", "GZIP bomb should abort");

        const zip = compressionRegistry.get("zip");
        const zipBytes = await zip.compress([{ path: "zeros.bin", data: bombData }], { level: 9 });
        await assertRejects(() => zip.decompress(zipBytes, { maxOutputBytes: 4096 }), "VALIDATION_ERROR", "ZIP bomb should reject before allocation");
    });
}
