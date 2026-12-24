/**
 * FILELAB Compression Engine — GZIP & Deflate Adapters
 * Uses locally vendored fflate streaming Gunzip/Inflate (with explicit maxOutputBytes limits)
 * and optional native CompressionStream / DecompressionStream.
 */
import { gzipSync, deflateSync, Gunzip, Inflate } from "../../../vendor/codecs/fflate/esm/browser.js";
import { resolveMaxDecompressedBytes, toUint8Array, ValidationError } from "../../core/validation.js";

function concatChunks(chunks, totalBytes) {
    const out = new Uint8Array(totalBytes);
    let offset = 0;
    for (const c of chunks) {
        out.set(c, offset);
        offset += c.byteLength;
    }
    return out;
}

async function streamNativeTransform(bytes, format, mode, maxOutputBytes = Infinity) {
    const StreamCtor = mode === "compress" ? CompressionStream : DecompressionStream;
    const cs = new StreamCtor(format);
    const writer = cs.writable.getWriter();
    const writePromise = (async () => {
        await writer.write(bytes);
        await writer.close();
    })();

    const reader = cs.readable.getReader();
    const chunks = [];
    let total = 0;
    try {
        while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            total += value.byteLength;
            if (total > maxOutputBytes) {
                await reader.cancel("Decompressed output exceeds safety limit");
                throw new ValidationError(
                    `Decompressed ${format} output exceeds safety limit (${maxOutputBytes} bytes)`
                );
            }
            chunks.push(value);
        }
        await writePromise;
        return concatChunks(chunks, total);
    } catch (err) {
        try { await reader.cancel(); } catch {}
        throw err;
    }
}

function streamFflateDecompress(StreamCtor, bytes, maxOutputBytes, label) {
    const chunks = [];
    let total = 0;
    const strm = new StreamCtor((chunk) => {
        total += chunk.byteLength;
        if (total > maxOutputBytes) {
            throw new ValidationError(
                `Decompressed ${label} output exceeds safety limit (${maxOutputBytes} bytes)`
            );
        }
        chunks.push(chunk);
    });

    const step = 65536;
    for (let offset = 0; offset < bytes.length; offset += step) {
        const end = Math.min(offset + step, bytes.length);
        strm.push(bytes.subarray(offset, end), end >= bytes.length);
    }
    return concatChunks(chunks, total);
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
            return streamNativeTransform(bytes, "gzip", "compress");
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
        const maxOutputBytes = resolveMaxDecompressedBytes(options);
        if (options.useNativeStream && typeof DecompressionStream !== "undefined") {
            return streamNativeTransform(bytes, "gzip", "decompress", maxOutputBytes);
        }
        return streamFflateDecompress(Gunzip, bytes, maxOutputBytes, "GZIP");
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
            return streamNativeTransform(bytes, "deflate-raw", "compress");
        }
        return deflateSync(bytes, { level });
    },

    async decompress(input, options = {}) {
        const bytes = await toUint8Array(input);
        if (bytes.length === 0) return new Uint8Array(0);
        const maxOutputBytes = resolveMaxDecompressedBytes(options);
        if (options.useNativeStream && typeof DecompressionStream !== "undefined") {
            return streamNativeTransform(bytes, "deflate-raw", "decompress", maxOutputBytes);
        }
        return streamFflateDecompress(Inflate, bytes, maxOutputBytes, "Deflate");
    }
};
