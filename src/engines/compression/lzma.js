/**
 * FILELAB Compression Engine — LZMA / XZ WASM Adapter
 */
import { initWasm, compress as lzmaCompress, decompress as lzmaDecompress } from "../../../vendor/codecs/lzma-wasm/dist/esm/index.js";
import { resolveMaxDecompressedBytes, toUint8Array, ValidationError } from "../../core/validation.js";

let lzmaReady = null;

async function ensureLzma() {
    if (!lzmaReady) {
        lzmaReady = initWasm();
    }
    await lzmaReady;
}

export const xzAdapter = {
    id: "xz",
    name: "XZ (LZMA2)",
    extension: "xz",
    mime: "application/x-xz",
    levelRange: { min: 0, max: 9, default: 6 },
    supportsMultiFile: false,

    async compress(input, options = {}) {
        await ensureLzma();
        const bytes = await toUint8Array(input);
        const level = Math.max(0, Math.min(9, Number(options.level ?? 6)));
        return lzmaCompress(bytes, { format: "xz", level });
    },

    async decompress(input, options = {}) {
        await ensureLzma();
        const bytes = await toUint8Array(input);
        if (bytes.length === 0) throw new ValidationError("Cannot decompress empty XZ input");
        const maxOutputBytes = resolveMaxDecompressedBytes(options);
        const out = lzmaDecompress(bytes, { memLimit: Math.min(256 * 1024 * 1024, Math.max(8 * 1024 * 1024, maxOutputBytes)) });
        if (out.byteLength > maxOutputBytes) {
            throw new ValidationError(`Decompressed XZ output (${out.byteLength} B) exceeds safety limit (${maxOutputBytes} B)`);
        }
        return out;
    }
};

export const lzmaAdapter = {
    id: "lzma",
    name: "LZMA",
    extension: "lzma",
    mime: "application/x-lzma",
    levelRange: { min: 0, max: 9, default: 6 },
    supportsMultiFile: false,

    async compress(input, options = {}) {
        await ensureLzma();
        const bytes = await toUint8Array(input);
        const level = Math.max(0, Math.min(9, Number(options.level ?? 6)));
        return lzmaCompress(bytes, { format: "lzma", level });
    },

    async decompress(input, options = {}) {
        await ensureLzma();
        const bytes = await toUint8Array(input);
        if (bytes.length === 0) throw new ValidationError("Cannot decompress empty LZMA input");
        const maxOutputBytes = resolveMaxDecompressedBytes(options);
        const out = lzmaDecompress(bytes, { memLimit: Math.min(256 * 1024 * 1024, Math.max(8 * 1024 * 1024, maxOutputBytes)) });
        if (out.byteLength > maxOutputBytes) {
            throw new ValidationError(`Decompressed LZMA output (${out.byteLength} B) exceeds safety limit (${maxOutputBytes} B)`);
        }
        return out;
    }
};
