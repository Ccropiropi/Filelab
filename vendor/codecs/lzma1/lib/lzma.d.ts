import { type LzmaHeader } from "./header.js";
import { type AsyncProgressOptions, type CompressAsyncOptions, type CompressionMode, type CompressionOptions } from "./options.js";
export type { CompressionMode } from "./options.js";
/** Binary input accepted by all functions: any ArrayBuffer or view of one. */
export type BinaryInput = ArrayBuffer | ArrayBufferView;
export declare function toUint8Array(data: BinaryInput): Uint8Array;
/** Compresses `data` into the `.lzma` format. */
export declare function compressData(data: Uint8Array, options?: CompressionMode | CompressionOptions): Uint8Array;
/**
 * Implements `compressAsync`: compresses `data` in slices, awaiting
 * `onProgressAsync` between them. The output is the same as
 * `compressData`'s.
 */
export declare function compressDataAsync(data: Uint8Array, options?: CompressionMode | CompressAsyncOptions): Promise<Uint8Array>;
/**
 * Decompresses `.lzma` data, or raw LZMA1 data when `header` holds its
 * properties and size. If the output would exceed `maxOutputLength`,
 * `OutputLimitError` is thrown.
 */
export declare function decompressData(data: Uint8Array, tolerateEarlyEndMarker?: boolean, header?: LzmaHeader, maxOutputLength?: number): Uint8Array;
/**
 * Implements `decompressAsync` and `decompressRawLzma1Async`: decompresses
 * like `decompressData`, awaiting `onProgressAsync` between slices of the
 * output. The output is the same as `decompressData`'s.
 */
export declare function decompressDataAsync(data: Uint8Array, tolerateEarlyEndMarker: boolean, header: LzmaHeader | undefined, onProgressAsync: AsyncProgressOptions["onProgressAsync"], maxOutputLength?: number): Promise<Uint8Array>;
/**
 * Decompresses raw LZMA2 data with the given dictionary size. If the output
 * would exceed `maxOutputLength`, `OutputLimitError` is thrown.
 */
export declare function decompressRawLzma2Data(data: Uint8Array, dictSize: number, maxOutputLength: number): Uint8Array;
/**
 * Implements `decompressRawLzma2Async`: decompresses like
 * `decompressRawLzma2Data`, awaiting `onProgressAsync` between chunks of the
 * data once about `DECOMPRESS_SLICE_SIZE` bytes of output have been decoded.
 * The output is the same as `decompressRawLzma2Data`'s.
 */
export declare function decompressRawLzma2DataAsync(data: Uint8Array, dictSize: number, onProgressAsync: AsyncProgressOptions["onProgressAsync"], maxOutputLength: number): Promise<Uint8Array>;
/**
 * Class-based API of v0.2.0. Prefer the standalone functions.
 */
export declare class LZMA {
    compress(data: BinaryInput, mode?: CompressionMode | CompressionOptions): Int8Array;
    compressString(data: string, mode?: CompressionMode | CompressionOptions): Int8Array;
    decompress(data: BinaryInput): Uint8Array;
    decompressString(data: BinaryInput): string;
}
