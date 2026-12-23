/**
 * String <-> bytes conversion.
 *
 * Strings are encoded and decoded as standard UTF-8. Decoding replaces each
 * invalid sequence with U+FFFD, like `TextDecoder` does by default.
 */
export declare function encodeUtf8(text: string): Uint8Array;
export declare function decodeUtf8(bytes: Uint8Array): string;
