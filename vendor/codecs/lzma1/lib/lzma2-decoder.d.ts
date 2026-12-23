/**
 * Decoder for raw LZMA2 data, the chunked format inside `.xz` blocks and
 * 7z LZMA2 entries. LZMA2 has no header of its own. The container stores
 * the dictionary size.
 *
 * Each chunk starts with a control byte:
 *
 * | control   | chunk                                                  |
 * | --------- | ------------------------------------------------------ |
 * | 0x00      | end of the data                                        |
 * | 0x01      | uncompressed, dictionary reset                         |
 * | 0x02      | uncompressed, no reset                                 |
 * | 0x80-0x9F | LZMA, no reset                                         |
 * | 0xA0-0xBF | LZMA, state reset                                      |
 * | 0xC0-0xDF | LZMA, state reset and new properties                   |
 * | 0xE0-0xFF | LZMA, dictionary reset, state reset and new properties |
 *
 * The sizes follow as big-endian values minus one, then the data:
 *
 * | bytes | uncompressed chunk | LZMA chunk                                 |
 * | ----- | ------------------ | ------------------------------------------ |
 * | 1-2   | size               | uncompressed size, bits 0-15; bits 16-20   |
 * |       |                    | are the low 5 bits of the control byte     |
 * | 3-4   |                    | compressed size                            |
 * | 5     |                    | `(pb * 5 + lp) * 9 + lc`, 0xC0 and up      |
 *
 * The first chunk has to reset the dictionary, and after a dictionary reset
 * the next LZMA chunk has to set properties. Every LZMA chunk starts a new
 * range coder, and LZMA2 doesn't use the end marker of the LZMA layer.
 *
 * Input may arrive in pieces. The decoder copies uncompressed chunks as
 * they arrive and decodes an LZMA chunk once its compressed data, at most
 * 64 KiB, is complete.
 *
 * Ported from XZ for Java (0BSD), `src/org/tukaani/xz/LZMA2InputStream.java`,
 * with `rangecoder/RangeDecoderFromBuffer.java` and the LZMA2-only methods of
 * `lz/LZDecoder.java` as functions, by Lasse Collin and Igor Pavlov.
 */
import { LzDecoder } from "./lz-decoder.js";
export declare class Lzma2Decoder {
    private readonly lz;
    private readonly rc;
    private lzma;
    private uncompressedSize;
    private compressedSize;
    private isLzmaChunk;
    private needDictReset;
    private needProps;
    private endReached;
    /**
     * Bytes decoded since the last dictionary reset. LZMA's position bits
     * come from it. XZ for Java reads it from the dictionary
     * (`lz.getPos()`); `LzmaDecoder` counts it in `outPos`.
     */
    private outPos;
    /** Header of the next chunk, collected until it is complete. */
    private readonly header;
    private headerPos;
    /**
     * Compressed data of the current LZMA chunk, collected until it is
     * complete. `INPUT_MARGIN` bytes after the data leave room for corrupt
     * input, which can make the decoder read past it.
     */
    private readonly inBuf;
    private inPos;
    private _outputLength;
    private _inputPos;
    /**
     * @param dictSize Dictionary size in bytes
     * @param sink Receives decompressed data. The chunk is only valid during
     *        the call.
     */
    constructor(dictSize: number, sink: (chunk: Uint8Array) => void);
    /**
     * Approximate memory needed to decode, in KiB, as XZ for Java's
     * `LZMA2InputStream.getMemoryUsage` computes it.
     */
    static getMemoryUsageKb(dictSize: number): number;
    /** Bytes of output decoded so far, which `decodeInMemory` pauses on. */
    get outputLength(): number;
    /** Bytes of input consumed so far by `decodeInMemory`. */
    get inputPos(): number;
    /** Decodes as much of `input` as possible. */
    write(input: Uint8Array): void;
    /** Throws if the data ended before its end marker. */
    end(): void;
    /**
     * Decodes `input`, which holds the whole rest of the data, but stops at
     * the first chunk boundary once the output reaches `pauseAt` bytes. Call
     * it again with the same `input` to continue. Throws like `end()` if the
     * data is incomplete.
     *
     * @returns `true` once the data has ended
     */
    decodeInMemory(input: Uint8Array, pauseAt: number): boolean;
    /**
     * Decodes `input` from `pos`, and returns the position after the input
     * consumed. Decoding stops at the end of the input, at the end of the
     * data, or once the output reaches `pauseAt` bytes. The output is checked
     * only between steps. When the whole input is available, every step that
     * produces output completes a chunk, so a pause comes between chunks.
     */
    private decode;
    /** Collects the chunk header and decodes it once it is complete. */
    private readChunkHeader;
    private decodeChunkHeader;
    private decodeProps;
    private decodeLzmaChunk;
}
/**
 * Copies `len` bytes of uncompressed data from `input` at `inPos` into the
 * dictionary: `LZDecoder.copyUncompressed`. XZ for Java copies up to the end
 * of the buffer and leaves the rest to its caller; this copy continues past
 * the end like `repeat`.
 */
export declare function copyUncompressed(lz: LzDecoder, input: Uint8Array, inPos: number, len: number): void;
/**
 * Empties the dictionary, so matches can't reach back before this point:
 * `LZDecoder.reset`.
 */
export declare function resetDictionary(lz: LzDecoder): void;
