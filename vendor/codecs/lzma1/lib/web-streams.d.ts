/**
 * Streaming compression as `TransformStream`s, used with
 * `ReadableStream.pipeThrough()` like the built-in `CompressionStream`.
 */
import { type BinaryInput } from "./lzma.js";
import { type CompressionMode, type CompressionOptions, type DecompressionOptions } from "./options.js";
export declare const TransformStreamBase: typeof TransformStream;
/**
 * Compresses a stream of bytes into the `.lzma` format. The uncompressed
 * size is not known in advance, so the header marks it as unknown and the
 * data ends with an end marker. `endMarker: false` throws a `RangeError`.
 *
 * @example
 * const compressed = file.stream().pipeThrough(new Compress(5));
 */
export declare class Compress extends TransformStreamBase<BinaryInput, Uint8Array> {
    constructor(options?: CompressionMode | CompressionOptions);
}
/**
 * Decompresses a stream of `.lzma` data. An invalid option throws a
 * `RangeError`. If the output would exceed `maxOutputLength`, the stream fails
 * with `OutputLimitError`, after first delivering the chunks that fit within
 * the limit.
 *
 * @example
 * const response = await fetch("data.lzma");
 * const text = await new Response(response.body!.pipeThrough(new Decompress())).text();
 */
export declare class Decompress extends TransformStreamBase<BinaryInput, Uint8Array> {
    constructor(options?: DecompressionOptions);
}
/** Decoder that takes its input in pieces, then checks that it is complete. */
export interface StreamDecoder {
    write(chunk: Uint8Array): void;
    end(): void;
}
export declare function createDecoderTransformer(create: (sink: (chunk: Uint8Array) => void) => StreamDecoder): Transformer<BinaryInput, Uint8Array>;
