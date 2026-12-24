/**
 * FILELAB Compression Engine — Zstandard WASM Adapter
 */
import { init as initZstd, compress as zstdCompress, decompress as zstdDecompress } from "../../../vendor/codecs/zstd-wasm/dist/web/index.web.js";
import { resolveMaxDecompressedBytes, toUint8Array, ValidationError } from "../../core/validation.js";

let zstdReady = null;

async function ensureZstd() {
    if (!zstdReady) {
        zstdReady = initZstd();
    }
    await zstdReady;
}

export const zstdAdapter = {
    id: "zstd",
    name: "Zstandard (Zstd)",
    extension: "zst",
    mime: "application/zstd",
    levelRange: { min: 1, max: 22, default: 3 },
    supportsMultiFile: false,

    async compress(input, options = {}) {
        await ensureZstd();
        const bytes = await toUint8Array(input);
        const level = Math.max(1, Math.min(22, Number(options.level ?? 3)));
        return zstdCompress(bytes, level);
    },

    async decompress(input, options = {}) {
        await ensureZstd();
        const bytes = await toUint8Array(input);
        if (bytes.length === 0) throw new ValidationError("Cannot decompress empty Zstd input");
        const maxOutputBytes = resolveMaxDecompressedBytes(options);
        const out = zstdDecompress(bytes);
        if (out.byteLength > maxOutputBytes) {
            throw new ValidationError(`Decompressed Zstd output (${out.byteLength} B) exceeds safety limit (${maxOutputBytes} B)`);
        }
        return out;
    }
};
