/**
 * Encoder-side LZ window and the base class of the match finders.
 *
 * The window holds `keepSizeBefore` bytes of history (the dictionary plus
 * what the encoder needs) and `keepSizeAfter` bytes of lookahead. When the
 * read position gets close to the end of the buffer, the window is moved
 * back to the start of the buffer.
 *
 * Ported from XZ for Java (0BSD), `src/org/tukaani/xz/lz/LZEncoder.java`,
 * `Matches.java` and `MatchLength.java`, by Lasse Collin and Igor Pavlov.
 */
export type MatchFinderType = "hc4" | "bt4";
/** Matches found at one position, sorted by increasing length. */
export declare class Matches {
    readonly len: Int32Array;
    /** Distances minus one (0 means the previous byte). */
    readonly dist: Int32Array;
    count: number;
    constructor(countMax: number);
}
/**
 * Returns how many bytes starting at `off + len` equal the bytes `delta`
 * positions earlier, up to `lenLimit` in total.
 */
export declare function getMatchLen(buf: Uint8Array, off: number, delta: number, len: number, lenLimit: number): number;
/** Subtracts `offset` from all positions, clamping at zero. */
export declare function normalizePositions(positions: Int32Array, offset: number): void;
export interface LzEncoderConfig {
    dictSize: number;
    extraSizeBefore: number;
    extraSizeAfter: number;
    niceLen: number;
    matchLenMax: number;
    /** Search depth limit, 0 = automatic */
    depthLimit: number;
    /** Total input size, when known in advance, to avoid oversized buffers */
    inputSize?: number | undefined;
}
export declare abstract class LzEncoder {
    private readonly keepSizeBefore;
    private readonly keepSizeAfter;
    readonly matchLenMax: number;
    readonly niceLen: number;
    readonly buf: Uint8Array;
    /** Position of the byte most recently returned by the match finder. */
    protected readPos: number;
    private readLimit;
    private finishing;
    private writePos;
    /** Bytes that were skipped because there wasn't enough lookahead yet. */
    private pendingSize;
    constructor(config: LzEncoderConfig);
    /** Prepares the window for a new, independent input. */
    reset(): void;
    /** Returns matches at the next position. */
    abstract getMatches(): Matches;
    /** Advances `len` positions, updating the match finder structures. */
    abstract skip(len: number): void;
    /**
     * Copies input into the window.
     *
     * @returns number of bytes consumed; call again with the rest
     */
    fillWindow(input: Uint8Array, off: number, len: number): number;
    /** Marks the end of input so that the lookahead can be used up. */
    setFinishing(): void;
    isStarted(): boolean;
    /** True if there is enough input to encode more symbols. */
    hasEnoughData(alreadyReadLen: number): boolean;
    /** Bytes available from the read position, including it. */
    getAvail(): number;
    getPos(): number;
    /** Byte `backward` positions before the read position. */
    getByte(backward: number): number;
    /** Byte `backward` positions before `forward` bytes after the read position. */
    getByteAt(forward: number, backward: number): number;
    /** Length of the match at distance `dist` starting `forward` bytes ahead. */
    getMatchLen(forward: number, dist: number, lenLimit: number): number;
    /**
     * Advances the read position.
     *
     * @returns number of bytes available, or 0 if the position must be
     *          processed later when more input has arrived
     */
    protected movePos(requiredForFlushing: number, requiredForFinishing: number): number;
    private moveWindow;
    private processPendingBytes;
}
