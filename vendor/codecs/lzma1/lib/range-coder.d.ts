/**
 * Constants shared by the range encoder and decoder.
 *
 * Ported from XZ for Java (0BSD), `src/org/tukaani/xz/rangecoder/RangeCoder.java`,
 * by Lasse Collin and Igor Pavlov. The Java code's `(range & TOP_MASK) == 0`
 * test appears here as the unsigned comparison `range < TOP_VALUE`.
 *
 * LZMA's entropy coder is a binary range coder: every coded bit has an
 * adaptive probability (an 11-bit integer, the chance that the bit is 0)
 * that is updated after each use.
 */
/** When the range drops below this value, one byte is shifted in or out. */
export declare const TOP_VALUE: number;
export declare const BIT_MODEL_TOTAL_BITS = 11;
export declare const BIT_MODEL_TOTAL: number;
/** Initial probability: 0 and 1 are equally likely. */
export declare const PROB_INIT: number;
/** Adaptation speed of the probabilities. */
export declare const MOVE_BITS = 5;
/** Probability array. Each entry is an 11-bit probability of a 0 bit. */
export type Probs = Uint16Array;
export declare function initProbs(probs: Probs): void;
