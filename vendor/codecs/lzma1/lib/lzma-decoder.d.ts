/**
 * LZMA decoder: turns range-coded symbols back into literals and matches.
 *
 * Ported from XZ for Java (0BSD), `src/org/tukaani/xz/lzma/LZMADecoder.java`,
 * by Lasse Collin and Igor Pavlov.
 *
 * Contract adaptations, pinned by the recorded malformed-stream
 * expectations in `fixtures/malformed.json` and
 * `fixtures/raw-malformed.json`:
 * - `decode(outLimit, inLimit)` drives the loop by the number of bytes
 *   produced (`outPos`) and the input position, instead of the Java code's
 *   `LZDecoder` window limit, because the input arrives in chunks and the
 *   output goes to a sink. `outPos` also provides the position bits
 *   (`posState` and the literal subcoder index). The Java code reads them
 *   from `LZDecoder.getPos()`, its position in a circular dictionary
 *   buffer that `LZMAInputStream.getDictSize` and
 *   `LZMA2InputStream.getDictSize` round up to a multiple of 16 for exactly
 *   this purpose, so that position equals `outPos` modulo 16. LZMA2 sets
 *   `outPos` to the bytes since the last dictionary reset, where
 *   `LZDecoder.reset` puts the Java position back to 0. The position masks
 *   keep at most the low 4 bits (`pb`, `lp` <= 4), so the two agree for
 *   every dictionary size.
 * - The end marker returns `true` instead of surfacing as the error the
 *   Java code's `lz.repeat` raises for it; a match that would cross the
 *   output limit, the declared size or the end of an LZMA2 chunk, is an
 *   error.
 * - `decode` can also stop at the first symbol boundary at or after
 *   `pauseAt`, so that the async functions can call back while decoding.
 *   The Java code stops exactly at its window limit, in the middle of a
 *   match if need be (`LZDecoder.pendingLen`); nothing here needs that.
 */
import type { LzDecoder } from "./lz-decoder.js";
import { LzmaCoder } from "./lzma-coder.js";
import type { RangeDecoder } from "./range-decoder.js";
export declare class LzmaDecoder extends LzmaCoder {
    readonly lz: LzDecoder;
    readonly rc: RangeDecoder;
    private readonly literalDecoder;
    private readonly matchLenDecoder;
    private readonly repLenDecoder;
    /** Bytes decoded so far; for LZMA2, since the last dictionary reset. */
    outPos: number;
    /**
     * @param probs Probability array of an earlier decoder to reuse, of
     *        `probsSize(lc, lp)` entries; a new one is allocated without it.
     */
    constructor(lz: LzDecoder, rc: RangeDecoder, lc: number, lp: number, pb: number, probs?: Uint16Array);
    /**
     * Returns true if LZMA end marker was detected. It is encoded as
     * the maximum match distance which with int32 values becomes -1.
     */
    private endMarkerDetected;
    /**
     * Decodes symbols until `outPos` reaches `outLimit` or `pauseAt`, or the
     * input position passes `inLimit`.
     *
     * @param pauseAt Output position at or after which to stop, at a symbol
     *        boundary. Unlike `outLimit`, a match may cross it.
     * @returns `true` if the end marker was decoded
     */
    decode(outLimit: number, inLimit: number, pauseAt?: number): boolean;
    private decodeMatch;
    private decodeRepMatch;
}
