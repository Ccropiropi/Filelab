/**
 * Growable byte buffer used as the sink for compressed and decompressed data.
 */
export declare class OutputBuffer {
    private buf;
    private size;
    constructor(initialCapacity?: number);
    write(bytes: Uint8Array): void;
    /** Returns the written bytes. The buffer must not be used afterwards. */
    finish(): Uint8Array;
    private grow;
}
