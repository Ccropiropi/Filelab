/**
 * Streaming compression as `TransformStream`s, used with
 * `ReadableStream.pipeThrough()` like the built-in `CompressionStream`.
 */
import { AloneDecoder } from "./alone-decoder.js";
import { AloneEncoder } from "./alone-encoder.js";
import { toUint8Array, } from "./lzma.js";
import { resolveMaxOutputLength, resolveOptions, resolveTolerateEarlyEndMarker, } from "./options.js";
// Resolved at construction time, so importing this module doesn't fail in
// runtimes without Web Streams.
export const TransformStreamBase = globalThis.TransformStream
    ?? class {
        constructor() {
            throw new Error("TransformStream is not available in this runtime");
        }
    };
/**
 * Compresses a stream of bytes into the `.lzma` format. The uncompressed
 * size is not known in advance, so the header marks it as unknown and the
 * data ends with an end marker. `endMarker: false` throws a `RangeError`.
 *
 * @example
 * const compressed = file.stream().pipeThrough(new Compress(5));
 */
export class Compress extends TransformStreamBase {
    constructor(options) {
        const encoder = new AloneEncoder(resolveOptions(options));
        super({
            transform(chunk, controller) {
                encoder.write(toUint8Array(chunk));
                const output = encoder.take();
                if (output.length > 0) {
                    controller.enqueue(output);
                }
            },
            flush(controller) {
                controller.enqueue(encoder.finish());
            },
        });
    }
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
export class Decompress extends TransformStreamBase {
    constructor(options) {
        const tolerateEarlyEndMarker = resolveTolerateEarlyEndMarker(options);
        const maxOutputLength = resolveMaxOutputLength(options);
        super(createDecoderTransformer((sink) => new AloneDecoder(sink, 0, false, tolerateEarlyEndMarker, maxOutputLength)));
    }
}
export function createDecoderTransformer(create) {
    let enqueue;
    const decoder = create((chunk) => enqueue(chunk.slice()));
    return {
        start(controller) {
            enqueue = (chunk) => controller.enqueue(chunk);
        },
        transform(chunk) {
            decoder.write(toUint8Array(chunk));
        },
        flush() {
            decoder.end();
        },
    };
}
