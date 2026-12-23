/**
 * Range decoder reading from an in-memory byte array.
 *
 * Ported from XZ for Java (0BSD), `src/org/tukaani/xz/rangecoder/RangeDecoder.java`
 * and `RangeDecoderFromStream.java`, by Lasse Collin and Igor Pavlov.
 *
 * Integer adaptations: `range` and `code` are unsigned 32-bit values in
 * regular numbers (`<<` followed by `>>> 0`), so `Integer.compareUnsigned`
 * becomes a plain `<`, and `(range & TOP_MASK) == 0` becomes `range <
 * TOP_VALUE`. In `decodeDirectBits`, `(code - range) >>> 31` wraps to the
 * same 32-bit pattern as Java's int subtraction.
 *
 * Contract adaptations: instead of an input stream, the input arrives in
 * chunks (`setInput`) and running out of it throws, so a truncated stream
 * is detected like the Java code's read past the end of the stream. An
 * LZMA2 chunk is a buffer with spare bytes after its data, and a read into
 * them makes the chunk fail, at the latest at its end check in
 * `lzma2-decoder.ts`.
 */
import { type Probs } from "./range-coder.js";
/** Number of bytes the range decoder reads on initialization. */
export declare const RANGE_DECODER_INIT_SIZE = 5;
/**
 * Upper bound of input bytes a single symbol can consume. The range decoder
 * reads at most one byte per bit, and the longest symbol (a match with the
 * largest distance) is 48 bits.
 *
 * XZ for Java has no such constant, because it reads from a stream. It lives
 * here rather than in `alone-decoder.ts`, so that a bundle that decodes only
 * LZMA2 doesn't pull in the `.lzma` decoder.
 */
export declare const INPUT_MARGIN = 64;
export declare class RangeDecoder {
    range: number;
    code: number;
    input: Uint8Array;
    /** Position of the next unread input byte. */
    pos: number;
    /** Reads the initial bytes from `input` starting at `pos`. */
    init(input: Uint8Array, pos: number): void;
    /** Continues decoding from a different buffer (used when streaming). */
    setInput(input: Uint8Array, pos: number): void;
    /** True when the encoder's flush bytes have been consumed exactly. */
    isFinished(): boolean;
    private readByte;
    normalize(): void;
    decodeBit(probs: Probs, index: number): number;
    decodeBitTree(probs: Probs, offset: number, bits: number): number;
    decodeReverseBitTree(probs: Probs, offset: number, bits: number): number;
    decodeDirectBits(count: number): number;
}
