/**
 * Decoder-side LZ window: a circular buffer holding the most recent output
 * (the dictionary), which matches copy from.
 *
 * The buffer starts small and doubles until it reaches the dictionary size,
 * so small outputs don't allocate the whole dictionary up front, unless
 * `preallocate` is set. Bytes are passed to `sink` before they get
 * overwritten.
 *
 * Ported from XZ for Java (0BSD), `src/org/tukaani/xz/lz/LZDecoder.java`,
 * by Lasse Collin and Igor Pavlov; the fixed dictionary buffer flushed by
 * the caller became this growing buffer with a sink, and the Java code's
 * mid-match output limit (`pendingLen`) is not needed, because
 * `LzmaDecoder` enforces its output limit, the declared size or the end of
 * an LZMA2 chunk, before each match.
 */
export declare class LzDecoder {
    buf: Uint8Array;
    private readonly maxSize;
    private readonly sink;
    /** Next write position. */
    pos: number;
    /** Start of the bytes not yet passed to the sink. */
    start: number;
    wrapped: boolean;
    /**
     * @param dictSize Largest distance a match may reach back
     * @param sink Receives decoded data. The chunk is only valid during the call.
     * @param preallocate Allocate the whole dictionary now instead of growing
     */
    constructor(dictSize: number, sink: (chunk: Uint8Array) => void, preallocate?: boolean);
    /** Returns the byte `dist + 1` positions back. */
    getByte(dist: number): number;
    putByte(byte: number): void;
    /** Copies `len` bytes starting `dist + 1` positions back. */
    repeat(dist: number, len: number): void;
    /** Passes all pending bytes to the sink. */
    flush(): void;
    /** Grows the buffer, or passes its bytes to the sink and wraps around. */
    onBufferEnd(): void;
}
