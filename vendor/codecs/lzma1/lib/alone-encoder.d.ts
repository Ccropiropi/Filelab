/**
 * Encoder for the `.lzma` format: header followed by raw LZMA data and an
 * end marker, which is optional when the header holds the size.
 */
import { type ResolvedOptions } from "./options.js";
export declare class AloneEncoder {
    private readonly rc;
    private readonly lzma;
    private readonly expectedSize;
    private readonly poolKey;
    private readonly endMarker;
    private inputSize;
    /**
     * @param options Resolved compression options
     * @param uncompressedSize Total input size, or `UNKNOWN_SIZE` when streaming
     * @param reuse Take the encoder from, and return it to, the pool of
     *        small encoders.
     */
    constructor(options: ResolvedOptions, uncompressedSize?: number, reuse?: boolean);
    /** Compresses `input`. Output is buffered until `take()` or `finish()`. */
    write(input: Uint8Array): void;
    /** Returns the compressed bytes produced so far. */
    take(): Uint8Array;
    /** Compresses the remaining input, writes the end marker if enabled and returns the rest of the output. */
    finish(): Uint8Array;
}
