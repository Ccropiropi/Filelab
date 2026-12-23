/**
 * Binary tree match finder with 2-, 3- and 4-byte hashing.
 *
 * Every position is inserted into a binary search tree sorted by the bytes
 * that follow it. Searching the tree finds the longest matches at the cost
 * of more work per byte than the hash chain finder.
 *
 * Ported from XZ for Java (0BSD), `src/org/tukaani/xz/lz/BT4.java`, by
 * Lasse Collin and Igor Pavlov.
 */
import { LzEncoder, type LzEncoderConfig, Matches } from "./lz-encoder.js";
export declare class BT4 extends LzEncoder {
    private readonly hash;
    /** Two child links (smaller, larger) per position in the cyclic buffer. */
    private readonly tree;
    private readonly matches;
    private readonly depthLimit;
    private readonly cyclicSize;
    private cyclicPos;
    /** Position counter stored in the hash tables and tree. */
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
    /** Inserts the current position into the tree without collecting matches. */
    private updateTree;
    private movePosition;
}
