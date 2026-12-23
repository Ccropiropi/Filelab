/**
 * @license
 * Copyright Filip Seman
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */
import { compressData, compressDataAsync, decompressData, decompressDataAsync, decompressRawLzma2Data, decompressRawLzma2DataAsync, toUint8Array, } from "./lzma.js";
import { DEFAULT_LEVEL, resolveMaxOutputLength, resolveOnProgressAsync, resolveRawLzma1Options, resolveRawLzma2Options, resolveTolerateEarlyEndMarker, } from "./options.js";
import { decodeUtf8, encodeUtf8, } from "./utf8.js";
export { CRC32_TABLE } from "./crc32.js";
export { LZMA } from "./lzma.js";
export { MemoryLimitError } from "./memory-limit.js";
export { OutputLimitError } from "./output-limit.js";
export { DecompressRawLzma1, DecompressRawLzma2 } from "./raw-web-streams.js";
export { Compress, Decompress } from "./web-streams.js";
/**
 * Compresses data into the `.lzma` format.
 *
 * @param data Data to compress
 * @param mode Compression level (1-9, default 5) or options
 * @returns Compressed data
 */
export function compress(data, mode = DEFAULT_LEVEL) {
    return compressData(toUint8Array(data), mode);
}
/**
 * Compresses data into the `.lzma` format, pausing regularly to await
 * `onProgressAsync`. The callback can update a progress bar, yield so that
 * a web page stays responsive, or cancel by throwing.
 *
 * The output is the same as `compress(data, mode)`. Without
 * `onProgressAsync`, the whole compression runs before the promise is
 * returned.
 *
 * @param data Data to compress; the caller can read it but must not modify it
 *        until the returned promise has settled
 * @param mode Compression level (1-9, default 5) or options
 * @returns Compressed data
 * @throws {RangeError} If an option is invalid (the promise rejects)
 * @throws Any error that `onProgressAsync` throws
 */
export async function compressAsync(data, mode = DEFAULT_LEVEL) {
    return compressDataAsync(toUint8Array(data), mode);
}
/**
 * Compresses a string, encoded as UTF-8, into the `.lzma` format.
 *
 * @param data String to compress
 * @param mode Compression level (1-9, default 5) or options
 * @returns Compressed data
 */
export function compressString(data, mode = DEFAULT_LEVEL) {
    return compressData(encodeUtf8(data), mode);
}
/**
 * Decompresses `.lzma` data.
 *
 * @param data Compressed data
 * @param options See `DecompressionOptions`
 * @returns Decompressed data
 * @throws {RangeError} If an option is invalid
 * @throws {OutputLimitError} If the output would exceed `maxOutputLength`
 * @throws {Error} If the data is truncated or corrupted
 */
export function decompress(data, options) {
    return decompressData(toUint8Array(data), resolveTolerateEarlyEndMarker(options), undefined, resolveMaxOutputLength(options));
}
/**
 * Decompresses `.lzma` data, pausing regularly to await `onProgressAsync`.
 * The callback can update a progress bar, yield so that a web page stays
 * responsive, or cancel by throwing.
 *
 * The output is the same as `decompress(data, options)`. Without
 * `onProgressAsync`, the whole decompression runs before the promise is
 * returned.
 *
 * @param data Compressed data; the caller can read it but must not modify it
 *        until the returned promise has settled
 * @param options See `DecompressAsyncOptions`
 * @returns Decompressed data
 * @throws {RangeError} If an option is invalid (the promise rejects)
 * @throws {OutputLimitError} If the output would exceed `maxOutputLength` (the promise rejects)
 * @throws {Error} If the data is truncated or corrupted (the promise rejects)
 * @throws Any error that `onProgressAsync` throws
 */
export async function decompressAsync(data, options) {
    return decompressDataAsync(toUint8Array(data), resolveTolerateEarlyEndMarker(options), undefined, resolveOnProgressAsync(options), resolveMaxOutputLength(options));
}
/**
 * Decompresses `.lzma` data into a string. The data is decoded as UTF-8,
 * and each invalid sequence becomes U+FFFD; use `decompress` for binary data.
 *
 * @param data Compressed data
 * @param options See `DecompressionOptions`
 * @returns Decompressed string
 * @throws {RangeError} If an option is invalid
 * @throws {OutputLimitError} If the output would exceed `maxOutputLength`
 * @throws {Error} If the data is truncated or corrupted
 */
export function decompressString(data, options) {
    return decodeUtf8(decompressData(toUint8Array(data), resolveTolerateEarlyEndMarker(options), undefined, resolveMaxOutputLength(options)));
}
/**
 * Decompresses raw LZMA1 data, which has no `.lzma` header. Its properties
 * come from the container, e.g. a 7z archive. An end marker before a known
 * size is an error, as in `decompress` by default.
 *
 * @param data Compressed data
 * @param options Properties of the data, its uncompressed size if known,
 *        a memory limit and an output limit
 * @returns Decompressed data
 * @throws {RangeError} If an option is invalid
 * @throws {MemoryLimitError} If decoding would need more memory than `memoryLimitKb`
 * @throws {OutputLimitError} If the output would exceed `maxOutputLength`
 * @throws {Error} If the data is truncated or corrupted
 */
export function decompressRawLzma1(data, options) {
    const input = toUint8Array(data);
    const { header, maxOutputLength } = resolveRawLzma1Options(options);
    // No `tolerateEarlyEndMarker`: raw data has no earlier producers to stay
    // compatible with, and XZ for Java rejects an end marker before the
    // known size.
    return decompressData(input, false, header, maxOutputLength);
}
/**
 * Decompresses raw LZMA1 data like `decompressRawLzma1`, pausing regularly
 * to await `onProgressAsync`. The callback can update a progress bar, yield
 * so that a web page stays responsive, or cancel by throwing.
 *
 * The output is the same as `decompressRawLzma1(data, options)`. Without
 * `onProgressAsync`, the whole decompression runs before the promise is
 * returned.
 *
 * @param data Compressed data; the caller can read it but must not modify it
 *        until the returned promise has settled
 * @param options Properties of the data, its uncompressed size if known,
 *        a memory limit and an output limit
 * @returns Decompressed data
 * @throws {RangeError} If an option is invalid (the promise rejects)
 * @throws {MemoryLimitError} If decoding would need more memory than `memoryLimitKb` (the promise rejects)
 * @throws {OutputLimitError} If the output would exceed `maxOutputLength` (the promise rejects)
 * @throws {Error} If the data is truncated or corrupted (the promise rejects)
 * @throws Any error that `onProgressAsync` throws
 */
export async function decompressRawLzma1Async(data, options) {
    const input = toUint8Array(data);
    const { header, maxOutputLength } = resolveRawLzma1Options(options);
    // No `tolerateEarlyEndMarker`, like `decompressRawLzma1`.
    return decompressDataAsync(input, false, header, resolveOnProgressAsync(options), maxOutputLength);
}
/**
 * Decompresses raw LZMA2 data, the format inside `.xz` blocks and 7z LZMA2
 * entries. Its dictionary size comes from the container.
 *
 * @param data Compressed data
 * @param options Dictionary size, a memory limit, and an output limit
 * @returns Decompressed data
 * @throws {RangeError} If an option is invalid
 * @throws {MemoryLimitError} If decoding would need more memory than `memoryLimitKb`
 * @throws {OutputLimitError} If the output would exceed `maxOutputLength`
 * @throws {Error} If the data is truncated or corrupted
 */
export function decompressRawLzma2(data, options) {
    const input = toUint8Array(data);
    const { dictSize, maxOutputLength } = resolveRawLzma2Options(options);
    return decompressRawLzma2Data(input, dictSize, maxOutputLength);
}
/**
 * Decompresses raw LZMA2 data like `decompressRawLzma2`, pausing regularly
 * to await `onProgressAsync`. The callback can update a progress bar, yield
 * so that a web page stays responsive, or cancel by throwing.
 *
 * The output is the same as `decompressRawLzma2(data, options)`. Without
 * `onProgressAsync`, the whole decompression runs before the promise is
 * returned.
 *
 * @param data Compressed data; the caller can read it but must not modify it
 *        until the returned promise has settled
 * @param options Dictionary size, a memory limit, and an output limit
 * @returns Decompressed data
 * @throws {RangeError} If an option is invalid (the promise rejects)
 * @throws {MemoryLimitError} If decoding would need more memory than `memoryLimitKb` (the promise rejects)
 * @throws {OutputLimitError} If the output would exceed `maxOutputLength` (the promise rejects)
 * @throws {Error} If the data is truncated or corrupted (the promise rejects)
 * @throws Any error that `onProgressAsync` throws
 */
export async function decompressRawLzma2Async(data, options) {
    const input = toUint8Array(data);
    const { dictSize, maxOutputLength } = resolveRawLzma2Options(options);
    return decompressRawLzma2DataAsync(input, dictSize, resolveOnProgressAsync(options), maxOutputLength);
}
