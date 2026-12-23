/**
 * Compression options and presets, the decompression options, and the
 * options of raw decoding.
 */
import { UNKNOWN_SIZE, } from "./header.js";
import { Lzma2Decoder } from "./lzma2-decoder.js";
import { MemoryLimitError } from "./memory-limit.js";
import { checkDeclaredSize } from "./output-limit.js";
/** Returns `onProgressAsync`, or `undefined` if it isn't set. */
export function resolveOnProgressAsync(options = {}) {
    const onProgressAsync = options.onProgressAsync;
    if (onProgressAsync !== undefined && typeof onProgressAsync !== "function") {
        // Report the type, not the value: putting a symbol in a template string
        // throws a TypeError.
        throw new RangeError(`Invalid onProgressAsync: ${typeof onProgressAsync} (expected a function)`);
    }
    return onProgressAsync;
}
export const DEFAULT_LEVEL = 5;
export const DICT_SIZE_MIN = 1 << 12;
export const DICT_SIZE_MAX = 768 << 20;
export const NICE_LEN_MIN = 8;
export const NICE_LEN_MAX = 273;
// Levels 1-3 match xz's presets. Levels 4-9 keep the dictionary sizes of
// earlier versions of this library, which bound memory use.
// dprint-ignore
const PRESETS = {
    1: { dictSize: 1 << 20, mode: "fast", matchFinder: "hc4", niceLen: 128, depth: 8 },
    2: { dictSize: 1 << 21, mode: "fast", matchFinder: "hc4", niceLen: 273, depth: 24 },
    3: { dictSize: 1 << 22, mode: "fast", matchFinder: "hc4", niceLen: 273, depth: 48 },
    4: { dictSize: 1 << 20, mode: "normal", matchFinder: "bt4", niceLen: 32, depth: 0 },
    5: { dictSize: 1 << 21, mode: "normal", matchFinder: "bt4", niceLen: 64, depth: 0 },
    6: { dictSize: 1 << 22, mode: "normal", matchFinder: "bt4", niceLen: 64, depth: 0 },
    7: { dictSize: 1 << 23, mode: "normal", matchFinder: "bt4", niceLen: 64, depth: 0 },
    8: { dictSize: 1 << 24, mode: "normal", matchFinder: "bt4", niceLen: 128, depth: 0 },
    9: { dictSize: 1 << 25, mode: "normal", matchFinder: "bt4", niceLen: 273, depth: 0 },
};
export function resolveOptions(options = {}) {
    if (typeof options !== "object") {
        options = { level: options };
    }
    const level = options.level ?? DEFAULT_LEVEL;
    const preset = Object.hasOwn(PRESETS, level) ? PRESETS[level] : undefined;
    if (preset === undefined) {
        throw new RangeError(`Invalid compression level: ${level}`);
    }
    const resolved = {
        ...preset,
        lc: options.lc ?? 3,
        lp: options.lp ?? 0,
        pb: options.pb ?? 2,
        dictSize: options.dictSize ?? preset.dictSize,
        mode: options.mode ?? preset.mode,
        niceLen: options.niceLen ?? preset.niceLen,
        matchFinder: options.matchFinder ?? preset.matchFinder,
        depth: options.depth ?? preset.depth,
        endMarker: options.endMarker,
    };
    checkInteger("lc", resolved.lc, 0, 4);
    checkInteger("lp", resolved.lp, 0, 4);
    if (resolved.lc + resolved.lp > 4) {
        throw new RangeError(`Invalid lc + lp: ${resolved.lc + resolved.lp} (xz accepts at most 4)`);
    }
    checkInteger("pb", resolved.pb, 0, 4);
    checkInteger("dictSize", resolved.dictSize, DICT_SIZE_MIN, DICT_SIZE_MAX);
    checkInteger("niceLen", resolved.niceLen, NICE_LEN_MIN, NICE_LEN_MAX);
    checkInteger("depth", resolved.depth, 0, 0x7FFFFFFF);
    if (resolved.mode !== "fast" && resolved.mode !== "normal") {
        throw new RangeError(`Invalid mode: ${resolved.mode}`);
    }
    if (resolved.matchFinder !== "hc4" && resolved.matchFinder !== "bt4") {
        throw new RangeError(`Invalid matchFinder: ${resolved.matchFinder}`);
    }
    if (resolved.endMarker !== undefined && typeof resolved.endMarker !== "boolean") {
        throw new RangeError(`Invalid endMarker: ${resolved.endMarker} (expected a boolean)`);
    }
    return resolved;
}
/**
 * Returns the smallest dictionary size that covers `inputSize` bytes, but
 * at most `dictSize`. Sizes are rounded up to `2^n` or `2^n + 2^(n-1)`,
 * which some decoders expect.
 */
export function fitDictSize(dictSize, inputSize) {
    if (inputSize >= dictSize) {
        return dictSize;
    }
    for (let n = 12; n < 31; ++n) {
        if (1 << n >= inputSize)
            return Math.min(1 << n, dictSize);
        if ((1 << n) + (1 << (n - 1)) >= inputSize)
            return Math.min((1 << n) + (1 << (n - 1)), dictSize);
    }
    return dictSize;
}
/** Validates the decompression options. Returns `tolerateEarlyEndMarker`. */
export function resolveTolerateEarlyEndMarker(options = {}) {
    const tolerateEarlyEndMarker = options.tolerateEarlyEndMarker ?? false;
    if (typeof tolerateEarlyEndMarker !== "boolean") {
        throw new RangeError(`Invalid tolerateEarlyEndMarker: ${tolerateEarlyEndMarker} (expected a boolean)`);
    }
    return tolerateEarlyEndMarker;
}
/**
 * Validates `maxOutputLength` and returns it, or returns `Infinity` if it
 * isn't specified.
 */
export function resolveMaxOutputLength(options = {}) {
    const maxOutputLength = options.maxOutputLength;
    if (maxOutputLength === undefined) {
        return Infinity;
    }
    checkInteger("maxOutputLength", maxOutputLength, 0, Number.MAX_SAFE_INTEGER);
    return maxOutputLength;
}
/** Largest dictionary size a container can declare: 4 GiB - 1. */
const RAW_DICT_SIZE_MAX = 0xFFFFFFFF;
/**
 * Validates the options for raw LZMA1 decoding, and checks the memory limit
 * and the output limit. Returns the properties in the form of a `.lzma`
 * header, and the output limit.
 */
export function resolveRawLzma1Options(options) {
    const { lc, lp, pb, dictSize, uncompressedSize, memoryLimitKb } = options;
    checkInteger("lc", lc, 0, 8);
    checkInteger("lp", lp, 0, 4);
    checkInteger("pb", pb, 0, 4);
    checkInteger("dictSize", dictSize, 0, RAW_DICT_SIZE_MAX);
    if (uncompressedSize !== undefined) {
        checkInteger("uncompressedSize", uncompressedSize, 0, Number.MAX_SAFE_INTEGER);
    }
    // Before the memory limit, so that an invalid maxOutputLength throws a
    // RangeError rather than a MemoryLimitError.
    const maxOutputLength = resolveMaxOutputLength(options);
    checkMemoryLimit(getLzma1MemoryUsageKb(dictSize, lc, lp), memoryLimitKb);
    // `AloneDecoder.start()` checks the size again, but the async functions
    // call it only after the first `onProgressAsync` call. Checking here
    // rejects the size before that call, as with the memory limit.
    const header = { lc, lp, pb, dictSize, uncompressedSize: uncompressedSize ?? UNKNOWN_SIZE };
    checkDeclaredSize(header.uncompressedSize, maxOutputLength);
    return { header, maxOutputLength };
}
/**
 * Validates the options of raw LZMA2 decoding and checks the memory limit.
 * Returns the dictionary size and the output limit.
 */
export function resolveRawLzma2Options(options) {
    const { dictSize, memoryLimitKb } = options;
    checkInteger("dictSize", dictSize, DICT_SIZE_MIN, RAW_DICT_SIZE_MAX);
    // Before the memory limit, so that an invalid maxOutputLength throws a
    // RangeError rather than a MemoryLimitError, as for raw LZMA1.
    const maxOutputLength = resolveMaxOutputLength(options);
    checkMemoryLimit(Lzma2Decoder.getMemoryUsageKb(dictSize), memoryLimitKb);
    return { dictSize, maxOutputLength };
}
/**
 * Approximate memory needed to decode raw LZMA1 data, in KiB, as XZ for
 * Java's `LZMAInputStream.getMemoryUsage` computes it. It counts the
 * dictionary at the given size, before it is reduced to the uncompressed
 * size.
 */
function getLzma1MemoryUsageKb(dictSize, lc, lp) {
    // Roughly 10 KiB for the base state, the dictionary buffer, and 0x300
    // two-byte probabilities for each of the 2^(lc + lp) literal coders.
    return 10 + Math.floor(getDictSize(Math.max(dictSize, DICT_SIZE_MIN)) / 1024) + Math.floor(((2 * 0x300) << (lc + lp)) / 1024);
}
/**
 * Dictionary size rounded up to a multiple of 16, as XZ for Java allocates
 * it, so the estimates match its numbers.
 */
function getDictSize(dictSize) {
    // Not `(dictSize + 15) & ~15`, which turns sizes of 2 GiB and up negative.
    return Math.ceil(dictSize / 16) * 16;
}
/** Throws a `MemoryLimitError` if `memoryNeededKb` exceeds `memoryLimitKb`. */
function checkMemoryLimit(memoryNeededKb, memoryLimitKb) {
    if (memoryLimitKb === undefined) {
        return;
    }
    checkInteger("memoryLimitKb", memoryLimitKb, 0, Number.MAX_SAFE_INTEGER);
    if (memoryNeededKb > memoryLimitKb) {
        throw new MemoryLimitError(memoryNeededKb, memoryLimitKb);
    }
}
function checkInteger(name, value, min, max) {
    if (!Number.isInteger(value) || value < min || value > max) {
        throw new RangeError(`Invalid ${name}: ${value} (expected an integer ${min}-${max})`);
    }
}
