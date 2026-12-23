/**
 * Normal LZMA encoder: "optimal parsing".
 *
 * Instead of deciding one symbol at a time, it looks ahead up to `OPTS`
 * bytes and computes the cheapest way to reach every position (like a
 * shortest-path search where the edge weights are symbol prices). The
 * cheapest path is then walked backwards and returned symbol by symbol.
 *
 * Ported from XZ for Java (0BSD), `src/org/tukaani/xz/lzma/LZMAEncoderNormal.java`
 * and `Optimum.java`, by Lasse Collin and Igor Pavlov.
 */
import type { LzEncoder } from "./lz-encoder.js";
import { LzmaEncoder, type LzmaEncoderConfig } from "./lzma-encoder.js";
import type { RangeEncoder } from "./range-encoder.js";
/** Maximum number of positions optimized at once. */
export declare const OPTS = 4096;
export declare const NORMAL_EXTRA_SIZE_BEFORE = 4096;
export declare const NORMAL_EXTRA_SIZE_AFTER = 4096;
export interface LzmaEncoderNormalConfig extends LzmaEncoderConfig {
    /**
     * Number of positions to allocate, at most `OPTS`. When the input size
     * is known, `inputSize + 2` is enough (contract adaptation; the
     * Java code always allocates `OPTS`).
     */
    optsSize: number;
}
export declare class LzmaEncoderNormal extends LzmaEncoder {
    private readonly opts;
    private optCur;
    private optEnd;
    private matches;
    private readonly repLens;
    /** State after the symbols being priced, as in the Java code. */
    private nextState;
    constructor(rc: RangeEncoder, lz: LzEncoder, config: LzmaEncoderNormalConfig);
    reset(): void;
    /**
     * Converts the opts array from backward indexes to forward indexes.
     * Then it will be simple to get the next symbol from the array
     * in later calls to `getNextSymbol()`.
     */
    private convertOpts;
    protected getNextSymbol(): number;
    /** Updates the state and reps for the current byte in the opts array. */
    private updateOptStateAndReps;
    /** Calculates prices of a literal, a short rep, and literal + rep0. */
    private calc1BytePrices;
    /**
     * Calculates prices of long rep and long rep + literal + rep0.
     */
    private calcLongRepPrices;
    /**
     * Calculates prices of a normal match and normal match + literal + rep0.
     */
    private calcNormalMatchPrices;
}
