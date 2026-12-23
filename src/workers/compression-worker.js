/**
 * FILELAB Dedicated Compression Web Worker
 */
import { compressionRegistry, compressWithStats, batchCompress } from "../engines/compression/compression-registry.js";
import { sha256Hex } from "../engines/integrity/sha256.js";

self.addEventListener("message", async (event) => {
    const { jobId, action, payload } = event.data || {};
    if (!jobId) return;

    try {
        let result;
        if (action === "compress") {
            const stats = await compressWithStats(payload.algorithm, payload.input, payload.options || {});
            const blob = new Blob([stats.compressedBytes], { type: stats.mime });
            result = {
                ...stats,
                compressedBytes: undefined,
                blob
            };
        } else if (action === "decompress") {
            const adapter = compressionRegistry.get(payload.algorithm);
            const bytes = await adapter.decompress(payload.input, payload.options || {});
            if (payload.options?.returnEntries && !(bytes instanceof Uint8Array)) {
                const entries = {};
                for (const [k, v] of Object.entries(bytes)) {
                    entries[k] = new Blob([v], { type: "application/octet-stream" });
                }
                result = { entries };
            } else {
                const blob = new Blob([bytes], { type: "application/octet-stream" });
                const sha256 = await sha256Hex(blob);
                result = { blob, byteLength: bytes.byteLength, sha256 };
            }
        } else if (action === "batchCompress") {
            const res = await batchCompress(payload.items, payload.algorithm, payload.options || {});
            if (res.mode === "archive") {
                result = {
                    ...res,
                    archiveBytes: undefined,
                    blob: new Blob([res.archiveBytes], { type: "application/zip" })
                };
            } else {
                result = {
                    mode: "individual",
                    algorithm: res.algorithm,
                    results: res.results.map((r) => ({
                        ...r,
                        compressedBytes: undefined,
                        blob: new Blob([r.compressedBytes], { type: r.mime })
                    }))
                };
            }
        } else {
            throw new Error(`Unsupported compression worker action "${action}"`);
        }

        self.postMessage({ jobId, type: "done", result });
    } catch (err) {
        self.postMessage({
            jobId,
            type: "error",
            error: { name: err?.name || "Error", message: err?.message || String(err), code: err?.code || null }
        });
    }
});
