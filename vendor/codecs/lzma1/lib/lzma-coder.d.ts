/**
 * Probability models and state machine shared by the LZMA encoder and decoder.
 *
 * Ported from XZ for Java (0BSD), `src/org/tukaani/xz/lzma/LZMACoder.java`
 * and `State.java`, by Lasse Collin and Igor Pavlov.
 *
 * The nested coder classes of the Java code (`LiteralCoder.LiteralSubcoder`,
 * `LengthCoder`) are top-level classes here, because TypeScript has no inner
 * classes; subclasses in the encoder and decoder files pass their outer
 * coder explicitly where Java captures it implicitly.
 */
import { type Probs } from "./range-coder.js";
export declare const POS_STATES_MAX: number;
export declare const MATCH_LEN_MIN = 2;
export declare const LOW_SYMBOLS: number;
export declare const MID_SYMBOLS: number;
export declare const HIGH_SYMBOLS: number;
export declare const MATCH_LEN_MAX: number;
/**
 * Layout of a length coder, relative to its offset. Lengths 2-9 use a
 * `low` tree, 10-17 a `mid` tree (both per position state), and 18-273 the
 * `high` tree.
 */
export declare const LEN_CHOICE = 0;
export declare const LEN_CHOICE2 = 1;
export declare const LEN_LOW = 2;
export declare const LEN_MID: number;
export declare const LEN_HIGH: number;
export declare const LEN_SIZE: number;
export declare const DIST_STATES = 4;
export declare const DIST_SLOTS: number;
/** Bits of a distance slot: the depth of the slot bit trees. */
export declare const DIST_SLOT_BITS = 6;
export declare const DIST_MODEL_START = 4;
export declare const DIST_MODEL_END = 14;
export declare const FULL_DISTANCES: number;
export declare const ALIGN_BITS = 4;
export declare const ALIGN_SIZE: number;
export declare const ALIGN_MASK: number;
/** Number of recent match distances ("reps") that can be reused cheaply. */
export declare const REPS = 4;
/** Distances are coded with different probabilities for lengths 2, 3, 4 and 5+. */
export declare function getDistState(len: number): number;
/** Number of probabilities of a coder with `lc` and `lp` literal bits. */
export declare function probsSize(lc: number, lp: number): number;
/**
 * The coder state remembers the kinds of the most recent symbols
 * (literal, match, long rep, short rep). It selects which probabilities
 * are used for the next symbol.
 */
export declare class State {
    static readonly STATES = 12;
    private state;
    constructor(other?: State);
    reset(): void;
    get(): number;
    set(other: State): void;
    updateLiteral(): void;
    updateMatch(): void;
    updateLongRep(): void;
    updateShortRep(): void;
    isLiteral(): boolean;
}
export declare const STATES = 12;
export declare function stateAfterLiteral(state: number): number;
export declare function stateAfterMatch(state: number): number;
export declare function stateAfterLongRep(state: number): number;
export declare function stateAfterShortRep(state: number): number;
export declare function isLiteralState(state: number): boolean;
/**
 * Layout of the probability array. All probabilities of a coder live in one
 * `Uint16Array`, like in the LZMA SDK and liblzma, instead of the
 * Java code's per-model arrays: one allocation, and the hot loops index a
 * single array.
 *
 * Bit trees of `2^n` leaves occupy `2^n` entries starting at their offset;
 * index 0 of a tree is unused.
 */
export declare const IS_MATCH = 0;
export declare const IS_REP: number;
export declare const IS_REP0: number;
export declare const IS_REP1: number;
export declare const IS_REP2: number;
export declare const IS_REP0_LONG: number;
/** Bit trees of 6 bits per distance state. */
export declare const DIST_SLOT_OFFSET: number;
/** Reverse bit trees for the low bits of distances in slots 4-13. */
export declare const DIST_SPECIAL: number;
/** Reverse bit tree for the lowest 4 bits of distances in slots 14+. */
export declare const DIST_ALIGN: number;
export declare const MATCH_LEN: number;
export declare const REP_LEN: number;
/** `2^(lc + lp)` literal coders of 0x300 probabilities each. */
export declare const LITERAL: number;
/**
 * Offset of the reverse bit tree for the footer bits of `distSlot` (4-13).
 * The trees are packed like in the LZMA SDK: the tree of a slot starts at
 * `base - distSlot - 1` where `base` is the slot's lowest distance, so the
 * trees of all slots fill `FULL_DISTANCES - DIST_MODEL_END` entries.
 */
export declare function distSpecialOffset(distSlot: number, base: number): number;
export declare abstract class LzmaCoder {
    readonly posMask: number;
    readonly reps: Int32Array<ArrayBuffer>;
    readonly state: State;
    readonly probs: Probs;
    /**
     * @param probs Probability array to reuse, of `probsSize(lc, lp)` entries.
     *        Its contents are overwritten by `reset()`.
     */
    constructor(lc: number, lp: number, pb: number, probs?: Probs);
    reset(): void;
}
export declare abstract class LiteralCoder {
    private readonly lc;
    private readonly literalPosMask;
    constructor(lc: number, lp: number);
    getSubcoderIndex(prevByte: number, pos: number): number;
}
export declare abstract class LiteralSubcoder {
    readonly probs: Probs;
    /** Offset of this subcoder's 0x300 probabilities in `probs`. */
    readonly literalOffset: number;
    constructor(probs: Probs, literalOffset: number);
}
export declare abstract class LengthCoder {
    readonly probs: Probs;
    /** Offset of this length coder in `probs`. */
    readonly coder: number;
    constructor(probs: Probs, coder: number);
}
