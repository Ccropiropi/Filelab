/**
 * FILELAB Compression Engine — GZIP & Deflate Adapters
 * Uses locally vendored fflate (supports level 0-9 + filename metadata)
 * with optional native CompressionStream mode.
 */
import { gzipSync, gunzipSync, deflateSync, inflateSync } from "../../../vendor/codecs/fflate/esm/browser.js";
import { toUint8Array, ValidationError } from "../../core/validation.js";

async function streamTransform(bytes, format, mode) {
    const StreamCtor = mode === "compress" ? CompressionStream : DecompressionStream;
    const cs = new StreamCtor(format);
    const writer = cs.writable.getWriter();
    writer.write(bytes);
    writer.close();
    const res = new Response(cs.readable);
    return new Uint8Array(await res.arrayBuffer());
}

export const gzipAdapter = {
    id: "gzip",
    name: "GZIP",
    extension: "gz",
    mime: "application/gzip",
    levelRange: { min: 0, max: 9, default: 6 },
    supportsMultiFile: false,

    async compress(input, options = {}) {
        const bytes = await toUint8Array(input);
        const level = Math.max(0, Math.min(9, Number(options.level ?? 6)));
        if (options.useNativeStream && typeof CompressionStream !== "undefined") {
            return streamTransform(bytes, "gzip", "compress");
        }
        const gzipOpts = { level };
        if (options.filename) {
            gzipOpts.filename = options.filename;
        }
        return gzipSync(bytes, gzipOpts);
    },

    async decompress(input, options = {}) {
        const bytes = await toUint8Array(input);
        if (bytes.length === 0) throw new ValidationError("Cannot decompress empty GZIP input");
        if (options.useNativeStream && typeof DecompressionStream !== "undefined") {
            return streamTransform(bytes, "gzip", "decompress");
        }
        return gunzipSync(bytes);
    }
};

export const deflateAdapter = {
    id: "deflate",
    name: "Deflate (RFC 1951)",
    extension: "deflate",
    mime: "application/octet-stream",
    levelRange: { min: 0, max: 9, default: 6 },
    supportsMultiFile: false,

    async compress(input, options = {}) {
        const bytes = await toUint8Array(input);
        const level = Math.max(0, Math.min(9, Number(options.level ?? 6)));
        if (options.useNativeStream && typeof CompressionStream !== "undefined") {
            return streamTransform(bytes, "deflate-raw", "compress");
        }
        return deflateSync(bytes, { level });
    },

    async decompress(input, options = {}) {
        const bytes = await toUint8Array(input);
        if (bytes.length === 0) return new Uint8Array(0);
        if (options.useNativeStream && typeof DecompressionStream !== "undefined") {
            return streamTransform(bytes, "deflate-raw", "decompress");
        }
        return inflateSync(bytes);
    }
};
