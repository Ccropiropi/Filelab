/**
 * Range encoder writing to its own growable buffer.
 *
 * Ported from XZ for Java (0BSD), `src/org/tukaani/xz/rangecoder/RangeEncoder.java`
 * and `RangeEncoderToBuffer.java`, by Lasse Collin and Igor Pavlov.
 *
 * Integer adaptations (see the hazard checklist in `docs/verification.md`):
 * - `low` needs 33 bits (32 bits plus a carry), so it is a regular number;
 *   doubles represent integers up to 2^53 exactly. The carry test uses
 *   division instead of `low >>> 32`.
 * - `range` is an unsigned 32-bit value in a regular number: `<<` is
 *   followed by `>>> 0`, and `(range & TOP_MASK) == 0` becomes an
 *   unsigned `range < TOP_VALUE`.
 * - Bitwise ops on values that may exceed 2^31 are kept off the signed
 *   int32 path (`low`'s 24-bit wrap multiplies by 256 instead of
 *   shifting).
 */
import { type Probs } from "./range-coder.js";
export declare function createPriceTable(): Uint32Array;
export declare function getBitPrice(prob: number, bit: number): number;
export declare function getBitTreePrice(probs: Probs, offset: number, bits: number, symbol: number): number;
export declare function getReverseBitTreePrice(probs: Probs, offset: number, bits: number, symbol: number): number;
export declare function getDirectBitsPrice(count: number): number;
export declare class RangeEncoder {
    private low;
    private range;
    private cache;
    /**
     * NOTE: int is OK for LZMA2 because a compressed chunk is not more
     * than 64 KiB, but with LZMA1 there is no chunking so in theory
     * cacheSize can grow very big. A JS number counts well past 2^32.
     */
    private cacheSize;
    private buf;
    private size;
    constructor(initialCapacity: number);
    reset(): void;
    /** Appends bytes that are not range coded, e.g. a header. */
    writeBytes(bytes: Uint8Array): void;
    /** Returns a copy of the output written so far and empties the buffer. */
    take(): Uint8Array;
    /** Flushes all pending bytes and returns the rest of the output. */
    finish(): Uint8Array;
    private writeByte;
    private shiftLow;
    encodeBit(probs: Probs, index: number, bit: number): void;
    encodeBitTree(probs: Probs, offset: number, bits: number, symbol: number): void;
    encodeReverseBitTree(probs: Probs, offset: number, bits: number, symbol: number): void;
    encodeDirectBits(value: number, count: number): void;
    private ensureCapacity;
}
