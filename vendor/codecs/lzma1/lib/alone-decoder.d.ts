/**
 * Decoder for the `.lzma` format: header followed by raw LZMA data. It also
 * decodes raw LZMA data without the header when the properties come from
 * elsewhere, such as a 7z archive: `start()` takes them before the data.
 *
 * Input may arrive in chunks. Decoding pauses whenever fewer than
 * `INPUT_MARGIN` bytes are left, so a symbol never runs out of input halfway.
 * When the whole input is in memory, `decodeInMemory` decodes it where it
 * is instead, and pauses only where its caller asks.
 */
import { type LzmaHeader } from "./header.js";
export declare class AloneDecoder {
    private readonly sink;
    private readonly rc;
    private header;
    private lzma;
    private lz;
    /** Unconsumed input carried over to the next `write()`. */
    private pending;
    private rcStarted;
    private done;
    /** Set when `decodeInMemory` stopped before the end of the stream. */
    private paused;
    private readonly preallocateLimit;
    private readonly reuse;
    private readonly tolerateEarlyEndMarker;
    private readonly maxOutputLength;
    /** The number of bytes that have been passed to the sink so far. */
    private outputLength;
    /**
     * True when the whole output fits into the dictionary buffer, which is
     * then allocated at once: the chunks passed to the sink are consecutive
     * views of one buffer. Only an end check that fails writes into it again,
     * right before it throws. Known after the header.
     */
    contiguousOutput: boolean;
    /**
     * @param sink Receives decompressed data. The chunk is only valid during
     *        the call, unless `contiguousOutput` is set.
     * @param preallocateLimit Largest declared size for which the output
     *        buffer is allocated at once
     * @param reuse Reuse probability arrays of earlier decoders.
     * @param tolerateEarlyEndMarker Accept an end marker before the declared
     *        size
     * @param maxOutputLength Throw `OutputLimitError` if the output would
     *        exceed this many bytes
     */
    constructor(sink: (chunk: Uint8Array) => void, preallocateLimit?: number, reuse?: boolean, tolerateEarlyEndMarker?: boolean, maxOutputLength?: number);
    /** Uncompressed size from the header, once it has been read. */
    get uncompressedSize(): number | undefined;
    /** Bytes of input consumed so far by `decodeInMemory`. */
    get inputPos(): number;
    /** Decodes as much of `chunk` as possible. */
    write(chunk: Uint8Array): void;
    /** Decodes the remaining input. Throws if the stream is incomplete. */
    end(): void;
    /**
     * Decodes `input`, which holds the whole rest of the stream, but stops at
     * the first symbol boundary once the output reaches `pauseAt` bytes. Call
     * it again with the same `input` to continue. Throws like `end()` if the
     * stream is incomplete.
     *
     * @returns `true` once the stream has ended
     */
    decodeInMemory(input: Uint8Array, pauseAt: number): boolean;
    private decode;
    /** Returns the probability array for reuse by a later decoder. */
    private release;
    /**
     * Sets the properties and the size. `decode` calls it with the `.lzma`
     * header; for raw data, which has none, the caller does before `write`.
     */
    start(header: LzmaHeader): void;
}
