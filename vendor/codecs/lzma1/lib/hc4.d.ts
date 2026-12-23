/**
 * Hash chain match finder with 2-, 3- and 4-byte hashing.
 *
 * Every position links to the previous position with the same 4-byte hash.
 * Faster than the binary tree finder but finds fewer long matches.
 *
 * Ported from XZ for Java (0BSD), `src/org/tukaani/xz/lz/HC4.java`, by
 * Lasse Collin and Igor Pavlov.
 */
import { LzEncoder, type LzEncoderConfig, Matches } from "./lz-encoder.js";
export declare class HC4 extends LzEncoder {
    private readonly hash;
    /** Previous position with the same hash, per position in the cyclic buffer. */
    private readonly chain;
    private readonly matches;
    private readonly depthLimit;
    private readonly cyclicSize;
    private cyclicPos;
    /** Position counter stored in the hash tables and chain. */
    private lzPos;
    constructor(config: LzEncoderConfig);
    /**
     * Prepares for a new input without clearing the tables: positions
     * continue after the previous input, so its entries are too far back
     * (`delta >= cyclicSize`) and get ignored like empty ones.
     */
    reset(): void;
    getMatches(): Matches;
    skip(len: number): void;
    private movePosition;
}
