/**
 * LZMA encoder base: codes the symbols chosen by a subclass and keeps the
 * price tables the subclasses use to choose between symbols.
 *
 * Subclasses implement `getNextSymbol()`:
 * - `LzmaEncoderFast` uses simple heuristics (levels 1-3).
 * - `LzmaEncoderNormal` searches for the cheapest symbol sequence (levels 4-9).
 *
 * Ported from XZ for Java (0BSD), `src/org/tukaani/xz/lzma/LZMAEncoder.java`,
 * by Lasse Collin and Igor Pavlov. The LZMA2 entry points and chunk limits
 * are not ported; this library produces only LZMA1 (".lzma") streams. The
 * inner coder classes take their outer encoder (or the range encoder) as
 * an explicit parameter where Java captures it implicitly.
 */
import type { LzEncoder, Matches } from "./lz-encoder.js";
import { LengthCoder, LiteralCoder, LzmaCoder } from "./lzma-coder.js";
import { type Probs } from "./range-coder.js";
import { type RangeEncoder } from "./range-encoder.js";
/**
 * Gets an integer [0, 63] matching the highest two bits of an integer.
 * This is like bit scan reverse (BSR) on x86 except that this also
 * cares about the second highest bit.
 */
export declare function getDistSlot(dist: number): number;
export interface LzmaEncoderConfig {
    lc: number;
    lp: number;
    pb: number;
    dictSize: number;
    niceLen: number;
}
export declare abstract class LzmaEncoder extends LzmaCoder {
    private rc;
    readonly lz: LzEncoder;
    readonly literalEncoder: LiteralEncoder;
    readonly matchLenEncoder: LengthEncoder;
    readonly repLenEncoder: LengthEncoder;
    readonly niceLen: number;
    private distPriceCount;
    private alignPriceCount;
    /** Whether a distance was encoded since the last reset. */
    private distModelsUsed;
    /** Whether align bits were encoded since the last reset. */
    private alignModelUsed;
    private readonly distSlotPricesSize;
    private readonly distSlotPrices;
    private readonly fullDistPrices;
    private readonly alignPrices;
    /**
     * Symbol chosen by `getNextSymbol()`:
     * -1 = literal, 0-3 = rep match, 4+ = match with distance `back - REPS`.
     */
    protected back: number;
    /** Bytes the match finder is ahead of the encoder. Package-private in Java. */
    readAhead: number;
    constructor(rc: RangeEncoder, lz: LzEncoder, config: LzmaEncoderConfig);
    /**
     * Prepares for a new, independent input written to `rc` (contract
     * adaptation: lets a pooled encoder be reused by a later call).
     */
    restart(rc: RangeEncoder): void;
    /**
     * Gets the next LZMA symbol.
     *
     * There are three types of symbols: literal (a single byte),
     * repeated match, and normal match. The symbol is indicated
     * by the return value and by the variable `back`.
     *
     * Literal: `back == -1` and return value is `1`.
     * The literal itself needs to be read from `lz` separately.
     *
     * Repeated match: `back` is in the range [0, 3] and
     * the return value is the length of the repeated match.
     *
     * Normal match: `back - REPS` (`back - 4`)
     * is the distance of the match and the return value is the length
     * of the match.
     */
    protected abstract getNextSymbol(): number;
    reset(): void;
    /** Compress for LZMA1. */
    encode(): void;
    encodeEndMarker(): void;
    private encodeInit;
    private encodeSymbol;
    private encodeMatch;
    private encodeRepMatch;
    protected getMatches(): Matches;
    protected skip(len: number): void;
    getAnyMatchPrice(state: number, posState: number): number;
    getNormalMatchPrice(anyMatchPrice: number, state: number): number;
    getAnyRepPrice(anyMatchPrice: number, state: number): number;
    getShortRepPrice(anyRepPrice: number, state: number, posState: number): number;
    getLongRepPrice(anyRepPrice: number, rep: number, state: number, posState: number): number;
    getLongRepAndLenPrice(rep: number, len: number, state: number, posState: number): number;
    getDistPrice(distState: number, dist: number): number;
    getMatchAndLenPrice(normalMatchPrice: number, dist: number, len: number, posState: number): number;
    private updateDistPrices;
    private updateAlignPrices;
    /**
     * Updates the lookup tables used for calculating match distance
     * and length prices. The updating is skipped for performance reasons
     * if the tables haven't changed much since the previous update.
     */
    updatePrices(): void;
}
export declare class LiteralEncoder extends LiteralCoder {
    private readonly encoder;
    private readonly subencoders;
    constructor(encoder: LzmaEncoder, lc: number, lp: number);
    encodeInit(rc: RangeEncoder): void;
    encode(rc: RangeEncoder): void;
    getPrice(curByte: number, matchByte: number, prevByte: number, pos: number, state: number): number;
}
export declare class LengthEncoder extends LengthCoder {
    /**
     * The prices are updated after at least
     * `PRICE_UPDATE_INTERVAL` many lengths
     * have been encoded with the same posState.
     */
    private static readonly PRICE_UPDATE_INTERVAL;
    private readonly counters;
    private readonly prices;
    /** Whether a length was encoded since the last reset. */
    private used;
    constructor(probs: Probs, coder: number, pb: number, niceLen: number);
    reset(): void;
    encode(rc: RangeEncoder, len: number, posState: number): void;
    getPrice(len: number, posState: number): number;
    getPriceRow(posState: number): Int32Array;
    updatePrices(): void;
    private updatePosStatePrices;
}
