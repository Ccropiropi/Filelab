/**
 * Fast LZMA encoder: picks symbols with simple heuristics, similar to a
 * lazy-matching LZ77 encoder.
 *
 * Ported from XZ for Java (0BSD), `src/org/tukaani/xz/lzma/LZMAEncoderFast.java`,
 * by Lasse Collin and Igor Pavlov.
 */
import { LzmaEncoder } from "./lzma-encoder.js";
export declare const FAST_EXTRA_SIZE_BEFORE = 1;
export declare const FAST_EXTRA_SIZE_AFTER: number;
export declare class LzmaEncoderFast extends LzmaEncoder {
    private matches;
    protected getNextSymbol(): number;
}
