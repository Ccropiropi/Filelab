/**
 * FILELAB Compression Engine — Brotli WASM Adapter
 */
import brotliPromise from "../../../vendor/codecs/brotli-wasm/index.web.js";
import { toUint8Array, ValidationError } from "../../core/validation.js";

let brotliInstance = null;

async function getBrotli() {
    if (!brotliInstance) {
        brotliInstance = await brotliPromise;
    }
    return brotliInstance;
}

export const brotliAdapter = {
    id: "brotli",
    name: "Brotli",
    extension: "br",
    mime: "application/x-brotli",
    levelRange: { min: 0, max: 11, default: 6 },
    supportsMultiFile: false,

    async compress(input, options = {}) {
        const brotli = await getBrotli();
        const bytes = await toUint8Array(input);
        const quality = Math.max(0, Math.min(11, Number(options.level ?? 6)));
        return brotli.compress(bytes, { quality });
    },

    async decompress(input) {
        const brotli = await getBrotli();
        const bytes = await toUint8Array(input);
        if (bytes.length === 0) throw new ValidationError("Cannot decompress empty Brotli input");
        return brotli.decompress(bytes);
    }
};
