/**
 * The 13-byte header of the `.lzma` ("LZMA_Alone") format:
 *
 * | bytes | field                                        |
 * | ----- | -------------------------------------------- |
 * | 0     | properties: `(pb * 5 + lp) * 9 + lc`         |
 * | 1-4   | dictionary size, uint32 little-endian        |
 * | 5-12  | uncompressed size, uint64 little-endian,     |
 * |       | or all 0xFF when unknown (end marker is used)|
 */
export declare const HEADER_SIZE = 13;
/** Uncompressed size value meaning "unknown, ends with an end marker". */
export declare const UNKNOWN_SIZE = -1;
export interface LzmaHeader {
    /** Literal context bits (0-8) */
    lc: number;
    /** Literal position bits (0-4) */
    lp: number;
    /** Position bits (0-4) */
    pb: number;
    dictSize: number;
    /** Uncompressed size in bytes, or `UNKNOWN_SIZE` */
    uncompressedSize: number;
}
/**
 * Rounds up to `2^n` or `2^n + 2^(n-1)`, the only dictionary sizes xz and
 * 7-Zip accept in a `.lzma` header. A larger size than the encoder used is
 * always valid, and liblzma rounds the same way.
 */
export declare function roundDictSize(dictSize: number): number;
export declare function encodeHeader(header: LzmaHeader): Uint8Array;
export declare function decodeHeader(bytes: Uint8Array): LzmaHeader;
