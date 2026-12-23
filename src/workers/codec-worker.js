/**
 * FILELAB Dedicated Web Worker for Encoding, Decoding & SHA-256 Hashing
 * Keeps heavy binary transformations off the main UI thread.
 */
import { representationRegistry } from "../engines/encoding/registry.js";
import "../engines/languages/index.js";
import { sha256Hex } from "../engines/integrity/sha256.js";
import { compareIntegrity } from "../engines/integrity/compare.js";

const activeAborts = new Map();

self.addEventListener("message", async (event) => {
    const { jobId, action, payload } = event.data || {};
    if (!jobId) return;

    if (action === "cancel") {
        const ctrl = activeAborts.get(jobId);
        if (ctrl) ctrl.abort();
        return;
    }

    const controller = new AbortController();
    activeAborts.set(jobId, controller);

    try {
        let result;
        if (action === "sha256") {
            const hex = await sha256Hex(payload.input, {
                signal: controller.signal,
                onProgress: (done, total) => {
                    const pct = total > 0 ? Math.round((done / total) * 100) : 100;
                    self.postMessage({ jobId, type: "progress", progress: pct });
                }
            });
            result = { sha256: hex };
        } else if (action === "encode") {
            const adapter = representationRegistry.get(payload.formatId);
            const encoded = await adapter.encode(payload.input, payload.options || {});
            result = { encoded };
        } else if (action === "decode") {
            const adapter = representationRegistry.get(payload.formatId);
            const decoded = await adapter.decode(payload.text, payload.options || {});
            const blob = new Blob([decoded], { type: "application/octet-stream" });
            const sha256 = await sha256Hex(blob, { signal: controller.signal });
            result = { blob, byteLength: decoded.byteLength, sha256 };
        } else if (action === "compare") {
            result = await compareIntegrity(payload.expected, payload.actual, {
                signal: controller.signal
            });
        } else {
            throw new Error(`Unsupported worker action "${action}"`);
        }

        if (controller.signal.aborted) {
            self.postMessage({ jobId, type: "cancelled" });
        } else {
            self.postMessage({ jobId, type: "done", result });
        }
    } catch (err) {
        if (controller.signal.aborted || err?.name === "AbortError") {
            self.postMessage({ jobId, type: "cancelled" });
        } else {
            self.postMessage({
                jobId,
                type: "error",
                error: { name: err?.name || "Error", message: err?.message || String(err), code: err?.code || null }
            });
        }
    } finally {
        activeAborts.delete(jobId);
    }
});
