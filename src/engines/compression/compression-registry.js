/**
 * FILELAB Compression Adapter Registry & Pre-Export Verification
 */
import { gzipAdapter, deflateAdapter } from "./gzip-deflate.js";
import { brotliAdapter } from "./brotli.js";
import { zstdAdapter } from "./zstd.js";
import { xzAdapter, lzmaAdapter } from "./lzma.js";
import { zipAdapter } from "./zip.js";
import { sha256Hex } from "../integrity/sha256.js";
import { IntegrityError, toUint8Array, ValidationError } from "../../core/validation.js";

class CompressionRegistry {
    constructor() {
        this._adapters = new Map();
    }

    register(adapter) {
        this._adapters.set(adapter.id, adapter);
    }

    get(id) {
        const adapter = this._adapters.get(id);
        if (!adapter) throw new ValidationError(`Unknown compression algorithm "${id}"`);
        return adapter;
    }

    has(id) {
        return this._adapters.has(id);
    }

    list() {
        return Array.from(this._adapters.values());
    }
}

export const compressionRegistry = new CompressionRegistry();
for (const adapter of [gzipAdapter, deflateAdapter, brotliAdapter, zstdAdapter, xzAdapter, lzmaAdapter, zipAdapter]) {
    compressionRegistry.register(adapter);
}

export function computeSavingsPercent(originalSize, compressedSize) {
    if (!originalSize || originalSize <= 0) return 0;
    return Number(((1 - compressedSize / originalSize) * 100).toFixed(2));
}

/**
 * Compress bytes and optionally verify lossless roundtrip decompression BEFORE export.
 * @param {string} algorithmId
 * @param {Blob|Uint8Array|ArrayBuffer} input
 * @param {{ level?: number, filename?: string, verifyBeforeExport?: boolean, useNativeStream?: boolean }} [options]
 */
export async function compressWithStats(algorithmId, input, options = {}) {
    const adapter = compressionRegistry.get(algorithmId);
    const originalBytes = await toUint8Array(input);
    const originalSha256 = await sha256Hex(originalBytes);
    const compressedBytes = await adapter.compress(originalBytes, options);
    const compressedSha256 = await sha256Hex(compressedBytes);
    const savingsPercent = computeSavingsPercent(originalBytes.byteLength, compressedBytes.byteLength);

    let verifiedRoundtrip = false;
    if (options.verifyBeforeExport !== false) {
        const roundtripBytes = await adapter.decompress(compressedBytes, options);
        const roundtripSha256 = await sha256Hex(roundtripBytes);
        if (roundtripSha256 !== originalSha256 || roundtripBytes.byteLength !== originalBytes.byteLength) {
            throw new IntegrityError(
                `Pre-export decompression test failed for ${adapter.name}: SHA-256 mismatch`,
                { originalSha256, roundtripSha256 }
            );
        }
        verifiedRoundtrip = true;
    }

    return {
        algorithm: adapter.id,
        name: adapter.name,
        extension: adapter.extension,
        mime: adapter.mime,
        originalSize: originalBytes.byteLength,
        compressedSize: compressedBytes.byteLength,
        savingsPercent,
        grewInSize: compressedBytes.byteLength > originalBytes.byteLength,
        originalSha256,
        compressedSha256,
        verifiedRoundtrip,
        compressedBytes
    };
}

/**
 * Batch compress multiple files into either a multi-file ZIP or individual compressed payloads.
 * @param {Array<{ path?: string, filename: string, mime?: string, data: Blob|Uint8Array|ArrayBuffer }>} items
 * @param {string} algorithmId
 * @param {object} [options]
 */
export async function batchCompress(items, algorithmId, options = {}) {
    if (!Array.isArray(items) || items.length === 0) {
        throw new ValidationError("Batch compression requires at least one file");
    }
    if (algorithmId === "zip") {
        const archiveBytes = await zipAdapter.compress(items, options);
        let totalOriginal = 0;
        const entryChecksums = [];
        for (const item of items) {
            const bytes = await toUint8Array(item.data);
            totalOriginal += bytes.byteLength;
            entryChecksums.push({
                path: item.path || item.filename,
                sha256: await sha256Hex(bytes)
            });
        }
        if (options.verifyBeforeExport !== false) {
            const extracted = await zipAdapter.decompress(archiveBytes, { returnEntries: true });
            for (const entry of entryChecksums) {
                const key = options.includeDirectories === false
                    ? entry.path.split("/").pop()
                    : entry.path.replace(/\\/g, "/").replace(/^\/+/, "");
                const out = extracted[key];
                if (!out || (await sha256Hex(out)) !== entry.sha256) {
                    throw new IntegrityError(`Pre-export ZIP verification failed for entry "${entry.path}"`);
                }
            }
        }
        return {
            mode: "archive",
            algorithm: "zip",
            originalSize: totalOriginal,
            compressedSize: archiveBytes.byteLength,
            savingsPercent: computeSavingsPercent(totalOriginal, archiveBytes.byteLength),
            verifiedRoundtrip: options.verifyBeforeExport !== false,
            archiveBytes,
            entryCount: items.length
        };
    }

    const results = [];
    for (const item of items) {
        const res = await compressWithStats(algorithmId, item.data, {
            ...options,
            filename: item.filename
        });
        results.push({ filename: item.filename, ...res });
    }
    return { mode: "individual", algorithm: algorithmId, results };
}
