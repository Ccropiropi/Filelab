/**
 * Compression options and presets, the decompression options, and the
 * options of raw decoding.
 */
import { type LzmaHeader } from "./header.js";
import type { MatchFinderType } from "./lz-encoder.js";
/**
 * LZMA compression level (1-9).
 * Higher values compress better but are slower and use more memory.
 */
export type CompressionMode = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
export interface CompressionOptions {
    /**
     * Preset level 1-9, default 5. Levels 1-3 use the fast encoder with a
     * hash chain match finder, levels 4-9 the normal encoder with a binary
     * tree match finder. The other options override values of the preset.
     */
    level?: CompressionMode | undefined;
    /**
     * Dictionary size in bytes (4 KiB - 768 MiB). How far back matches can
     * reach. When the input size is known, a smaller dictionary is written
     * to the header if it's enough to cover the whole input.
     */
    dictSize?: number | undefined;
    /** Literal context bits (0-4, `lc + lp <= 4`), default 3. */
    lc?: number | undefined;
    /** Literal position bits (0-4, `lc + lp <= 4`), default 0. */
    lp?: number | undefined;
    /** Position bits (0-4), default 2. */
    pb?: number | undefined;
    /** Encoder mode: `"fast"` (heuristic) or `"normal"` (optimal parsing). */
    mode?: "fast" | "normal" | undefined;
    /** Match length (8-273) that is good enough to stop searching. */
    niceLen?: number | undefined;
    /** Match finder: `"hc4"` (hash chain, faster) or `"bt4"` (binary tree, better). */
    matchFinder?: MatchFinderType | undefined;
    /** Maximum match finder search depth, 0 = automatic. */
    depth?: number | undefined;
    /**
     * Write an end marker after the data. The default is `false` when the
     * size is known, as in `compress`, and `true` when it isn't, as in
     * `Compress`, like XZ for Java. The header holds a known size, so the
     * marker is redundant for decoders that read it, and omitting it saves
     * 5-6 bytes.
     *
     * Omitting it is safe when the decoder knows the size: this library,
     * `xz --format=lzma`, 7-Zip, or a format that stores the size elsewhere.
     * Decoders of raw LZMA data or streams that don't know the size (e.g.
     * `xz --format=raw`, Python's `FORMAT_RAW`) need `true`: without the
     * marker they report an error or decode past the end. Strict decoders
     * that know the size may reject a marker, e.g. XZ for Java's raw
     * `LZMAInputStream` constructor without `enableRelaxedEndCondition()`.
     *
     * Omitting it requires a known size: `Compress` throws a `RangeError` for
     * `false`.
     */
    endMarker?: boolean | undefined;
}
/** Progress of an async function, passed to `onProgressAsync`. */
export interface ProgressEventArgs {
    /** Fraction of the input processed so far, from 0 at the start to 1 at the end. */
    readonly progress: number;
}
/** Options shared by the async functions. */
export interface AsyncProgressOptions {
    /**
     * Callback that the async functions await regularly while they work,
     * default none. It gets called with progress 0 before any work, at
     * intervals during the work, and with progress 1 at the end.
     *
     * The time between calls is unspecified, but the interval will be large
     * enough to ensure negligible overhead even for a callback that simply
     * returns. The callback should decide when to update the page and yield,
     * for example by checking the clock. It can be synchronous if it never
     * yields. If the callback throws an exception, that cancels the
     * operation.
     *
     * @example
     * Check for cancellation at every call, but update a progress bar and
     * yield to the browser at most every 100 ms:
     *
     * ```ts
     * let lastYield = performance.now();
     *
     * const compressed = await compressAsync(data, {
     * 	onProgressAsync: async ({ progress }) => {
     * 		controller.signal.throwIfAborted();
     *
     * 		if (progress < 1 && performance.now() - lastYield < 100) {
     * 			return;
     * 		}
     *
     * 		progressBar.value = progress;
     *
     * 		// setTimeout starts a new task, which lets the browser repaint
     * 		// and handle input. Awaiting an already-resolved promise would not.
     * 		await new Promise((resolve) => setTimeout(resolve, 0));
     * 		lastYield = performance.now();
     * 	},
     * });
     * ```
     */
    onProgressAsync?: ((eventArgs: ProgressEventArgs) => void | Promise<void>) | undefined;
}
/** Options of `compressAsync`. */
export interface CompressAsyncOptions extends CompressionOptions, AsyncProgressOptions {
}
/** Returns `onProgressAsync`, or `undefined` if it isn't set. */
export declare function resolveOnProgressAsync(options?: AsyncProgressOptions): AsyncProgressOptions["onProgressAsync"];
export interface ResolvedOptions {
    dictSize: number;
    lc: number;
    lp: number;
    pb: number;
    mode: "fast" | "normal";
    niceLen: number;
    matchFinder: MatchFinderType;
    depth: number;
    /**
     * `undefined` leaves it to `AloneEncoder`, which knows whether the size
     * is known.
     */
    endMarker: boolean | undefined;
}
export declare const DEFAULT_LEVEL: CompressionMode;
export declare const DICT_SIZE_MIN: number;
export declare const DICT_SIZE_MAX: number;
export declare const NICE_LEN_MIN = 8;
export declare const NICE_LEN_MAX = 273;
export declare function resolveOptions(options?: CompressionMode | CompressionOptions): ResolvedOptions;
/**
 * Returns the smallest dictionary size that covers `inputSize` bytes, but
 * at most `dictSize`. Sizes are rounded up to `2^n` or `2^n + 2^(n-1)`,
 * which some decoders expect.
 */
export declare function fitDictSize(dictSize: number, inputSize: number): number;
/** Options for the functions and streams that decode `.lzma`, raw LZMA1, and raw LZMA2 data. */
export interface OutputLimitOptions {
    /**
     * The maximum number of bytes of output, or no limit if omitted. Use this
     * when decompressing untrusted input, to protect against "decompression
     * bomb" attacks where a few bytes of compressed data expand to gigabytes.
     *
     * If the header (or `uncompressedSize`) declares a size larger than the
     * limit, `OutputLimitError` is thrown before anything gets allocated. With
     * `tolerateEarlyEndMarker`, an end marker can still end the data within the
     * limit, so such a size is treated like an unknown one: `OutputLimitError`
     * is thrown as soon as the output exceeds the limit, and none of the excess
     * bytes are returned or enqueued. Raw LZMA2 data doesn't declare its size,
     * so it is always limited that way. An output of exactly `maxOutputLength`
     * bytes is allowed.
     *
     * For `decompressString()`, the limit counts UTF-8 bytes, not characters.
     */
    maxOutputLength?: number | undefined;
}
/** Options of `decompress`, `decompressString` and `Decompress`. */
export interface DecompressionOptions extends OutputLimitOptions {
    /**
     * Tolerate an end marker before the size the header declares, which the
     * LZMA specification forbids, default false. The data then ends at the
     * marker, with less output than the header declares. Data that goes on
     * past the declared size is still an error. XZ for Java and xz reject
     * such a marker.
     */
    tolerateEarlyEndMarker?: boolean | undefined;
}
/** Options of `decompressAsync`. */
export interface DecompressAsyncOptions extends DecompressionOptions, AsyncProgressOptions {
}
/** Validates the decompression options. Returns `tolerateEarlyEndMarker`. */
export declare function resolveTolerateEarlyEndMarker(options?: DecompressionOptions): boolean;
/**
 * Validates `maxOutputLength` and returns it, or returns `Infinity` if it
 * isn't specified.
 */
export declare function resolveMaxOutputLength(options?: OutputLimitOptions): number;
/**
 * Properties of raw LZMA1 data, which has no `.lzma` header. They come from
 * the container, e.g. the coder properties of a 7z entry.
 */
export interface RawLzma1Options extends OutputLimitOptions {
    /** Literal context bits, 0-8. */
    lc: number;
    /** Literal position bits, 0-4. */
    lp: number;
    /** Position bits, 0-4. */
    pb: number;
    /** Dictionary size in bytes, 0 to 4 GiB - 1. */
    dictSize: number;
    /**
     * Uncompressed size in bytes, default unknown. When it is known, the
     * data has to end after that many bytes, with or without an end marker,
     * and the dictionary is no larger than this size. When it is unknown,
     * the data has to end with an end marker.
     */
    uncompressedSize?: number | undefined;
    /**
     * Memory limit in KiB, default none. If decoding would need more, the
     * call throws a `MemoryLimitError` before it allocates anything. The
     * estimate counts the dictionary at `dictSize` and the probabilities of
     * `lc` and `lp`, as XZ for Java does. It doesn't count the output buffer,
     * which `decompressRawLzma1` sizes from `uncompressedSize`, up to 16 MiB
     * at first, or at 4 times the input length when the size is unknown.
     */
    memoryLimitKb?: number | undefined;
}
/** Options of `decompressRawLzma1Async`. */
export interface RawLzma1AsyncOptions extends RawLzma1Options, AsyncProgressOptions {
}
/**
 * Properties of raw LZMA2 data, the format inside `.xz` blocks and 7z
 * LZMA2 entries.
 */
export interface RawLzma2Options extends OutputLimitOptions {
    /**
     * Dictionary size in bytes, 4 KiB to 4 GiB - 1. It comes from the
     * container's LZMA2 properties byte. The uncompressed size, if known and
     * at least 4 KiB, works too, since matches can't reach back before the
     * start of the data. A smaller size lowers the estimate checked against
     * `memoryLimitKb`.
     */
    dictSize: number;
    /**
     * Memory limit in KiB, default none. If decoding would need more, the
     * call throws a `MemoryLimitError` before it allocates anything. The
     * estimate counts the dictionary at `dictSize`, as XZ for Java does. It
     * doesn't count the buffer that collects the output.
     */
    memoryLimitKb?: number | undefined;
}
/** Options of `decompressRawLzma2Async`. */
export interface RawLzma2AsyncOptions extends RawLzma2Options, AsyncProgressOptions {
}
/** The options of raw LZMA1 decoding, validated. */
export interface ResolvedRawLzma1Options {
    /** The properties and the size, in the form of a `.lzma` header */
    header: LzmaHeader;
    /** The output limit, `Infinity` if none was given */
    maxOutputLength: number;
}
/**
 * Validates the options for raw LZMA1 decoding, and checks the memory limit
 * and the output limit. Returns the properties in the form of a `.lzma`
 * header, and the output limit.
 */
export declare function resolveRawLzma1Options(options: RawLzma1Options): ResolvedRawLzma1Options;
/** The options of raw LZMA2 decoding, validated. */
export interface ResolvedRawLzma2Options {
    /** The dictionary size in bytes */
    dictSize: number;
    /** The output limit, `Infinity` if none was given */
    maxOutputLength: number;
}
/**
 * Validates the options of raw LZMA2 decoding and checks the memory limit.
 * Returns the dictionary size and the output limit.
 */
export declare function resolveRawLzma2Options(options: RawLzma2Options): ResolvedRawLzma2Options;
