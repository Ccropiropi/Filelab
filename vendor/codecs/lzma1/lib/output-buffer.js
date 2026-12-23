/**
 * Growable byte buffer used as the sink for compressed and decompressed data.
 */
export class OutputBuffer {
    buf;
    size = 0;
    constructor(initialCapacity = 256) {
        this.buf = new Uint8Array(Math.max(16, initialCapacity));
    }
    write(bytes) {
        const end = this.size + bytes.length;
        if (end > this.buf.length) {
            this.grow(end);
        }
        this.buf.set(bytes, this.size);
        this.size = end;
    }
    /** Returns the written bytes. The buffer must not be used afterwards. */
    finish() {
        return this.size === this.buf.length
            ? this.buf
            : this.buf.slice(0, this.size);
    }
    grow(minCapacity) {
        const next = new Uint8Array(Math.max(minCapacity, this.buf.length * 2));
        next.set(this.buf.subarray(0, this.size));
        this.buf = next;
    }
}
