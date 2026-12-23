/**
 * FILELAB Integrity Engine — Incremental & Web Crypto SHA-256
 * Supports streaming Blob hashing in fixed 4 MiB slices so large files
 * are hashed in O(chunk) memory without full-buffer duplication.
 */

const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
]);

const H_INIT = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
]);

const SUBTLE_THRESHOLD_BYTES = 16 * 1024 * 1024;
const DEFAULT_CHUNK_BYTES = 4 * 1024 * 1024;

export class Sha256Stream {
    constructor() {
        this._state = new Uint32Array(H_INIT);
        this._block = new Uint8Array(64);
        this._blockLen = 0;
        this._totalBytes = 0;
        this._w = new Uint32Array(64);
        this._finalized = false;
    }

    _compress(block, offset) {
        const w = this._w;
        for (let i = 0; i < 16; i++) {
            const j = offset + i * 4;
            w[i] = ((block[j] << 24) | (block[j + 1] << 16) | (block[j + 2] << 8) | block[j + 3]) >>> 0;
        }
        for (let i = 16; i < 64; i++) {
            const w15 = w[i - 15];
            const w2 = w[i - 2];
            const s0 = (((w15 >>> 7) | (w15 << 25)) ^ ((w15 >>> 18) | (w15 << 14)) ^ (w15 >>> 3)) >>> 0;
            const s1 = (((w2 >>> 17) | (w2 << 15)) ^ ((w2 >>> 19) | (w2 << 13)) ^ (w2 >>> 10)) >>> 0;
            w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
        }

        let a = this._state[0];
        let b = this._state[1];
        let c = this._state[2];
        let d = this._state[3];
        let e = this._state[4];
        let f = this._state[5];
        let g = this._state[6];
        let h = this._state[7];

        for (let i = 0; i < 64; i++) {
            const S1 = (((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))) >>> 0;
            const ch = ((e & f) ^ ((~e) & g)) >>> 0;
            const temp1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
            const S0 = (((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))) >>> 0;
            const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
            const temp2 = (S0 + maj) >>> 0;

            h = g;
            g = f;
            f = e;
            e = (d + temp1) >>> 0;
            d = c;
            c = b;
            b = a;
            a = (temp1 + temp2) >>> 0;
        }

        this._state[0] = (this._state[0] + a) >>> 0;
        this._state[1] = (this._state[1] + b) >>> 0;
        this._state[2] = (this._state[2] + c) >>> 0;
        this._state[3] = (this._state[3] + d) >>> 0;
        this._state[4] = (this._state[4] + e) >>> 0;
        this._state[5] = (this._state[5] + f) >>> 0;
        this._state[6] = (this._state[6] + g) >>> 0;
        this._state[7] = (this._state[7] + h) >>> 0;
    }

    /**
     * Feed a Uint8Array chunk into the incremental SHA-256 state.
     * @param {Uint8Array} chunk
     */
    update(chunk) {
        if (this._finalized) {
            throw new Error("Sha256Stream already finalized");
        }
        if (!(chunk instanceof Uint8Array)) {
            chunk = new Uint8Array(chunk);
        }
        const len = chunk.length;
        if (len === 0) return this;

        this._totalBytes += len;
        let offset = 0;

        if (this._blockLen > 0) {
            const need = 64 - this._blockLen;
            if (len < need) {
                this._block.set(chunk, this._blockLen);
                this._blockLen += len;
                return this;
            }
            this._block.set(chunk.subarray(0, need), this._blockLen);
            this._compress(this._block, 0);
            this._blockLen = 0;
            offset = need;
        }

        while (offset + 64 <= len) {
            this._compress(chunk, offset);
            offset += 64;
        }

        if (offset < len) {
            this._block.set(chunk.subarray(offset), 0);
            this._blockLen = len - offset;
        }

        return this;
    }

    /**
     * Finalize padding and return raw 32-byte digest.
     * @returns {Uint8Array}
     */
    digestBytes() {
        if (!this._finalized) {
            this._finalized = true;
            const padBlock = new Uint8Array(128);
            padBlock.set(this._block.subarray(0, this._blockLen), 0);
            padBlock[this._blockLen] = 0x80;

            const padLen = this._blockLen < 56 ? 64 : 128;
            const bitLenHigh = Math.floor((this._totalBytes * 8) / 0x100000000);
            const bitLenLow = (this._totalBytes * 8) >>> 0;

            const dv = new DataView(padBlock.buffer);
            dv.setUint32(padLen - 8, bitLenHigh >>> 0, false);
            dv.setUint32(padLen - 4, bitLenLow, false);

            this._compress(padBlock, 0);
            if (padLen === 128) {
                this._compress(padBlock, 64);
            }
        }

        const out = new Uint8Array(32);
        const outView = new DataView(out.buffer);
        for (let i = 0; i < 8; i++) {
            outView.setUint32(i * 4, this._state[i], false);
        }
        return out;
    }

    /**
     * Finalize and return lowercase 64-character hex digest.
     * @returns {string}
     */
    digestHex() {
        return bytesToHex(this.digestBytes());
    }
}

export function bytesToHex(bytes) {
    let hex = "";
    for (let i = 0; i < bytes.length; i++) {
        hex += bytes[i].toString(16).padStart(2, "0");
    }
    return hex;
}

/**
 * Compute SHA-256 hex digest of a Uint8Array, ArrayBuffer, or Blob/File.
 * @param {Uint8Array|ArrayBuffer|Blob} input
 * @param {{ chunkSize?: number, signal?: AbortSignal, onProgress?: (done: number, total: number) => void }} [options]
 * @returns {Promise<string>}
 */
export async function sha256Hex(input, options = {}) {
    const signal = options.signal;
    const onProgress = options.onProgress;
    const chunkSize = options.chunkSize || DEFAULT_CHUNK_BYTES;

    if (signal?.aborted) {
        throw new DOMException("Hashing aborted", "AbortError");
    }

    if (input instanceof ArrayBuffer) {
        input = new Uint8Array(input);
    }

    if (input instanceof Uint8Array) {
        if (input.byteLength <= SUBTLE_THRESHOLD_BYTES && globalThis.crypto?.subtle) {
            const buf = input.byteOffset === 0 && input.byteLength === input.buffer.byteLength
                ? input.buffer
                : input.slice().buffer;
            const digest = await crypto.subtle.digest("SHA-256", buf);
            onProgress?.(input.byteLength, input.byteLength);
            return bytesToHex(new Uint8Array(digest));
        }
        const stream = new Sha256Stream();
        for (let offset = 0; offset < input.byteLength; offset += chunkSize) {
            if (signal?.aborted) throw new DOMException("Hashing aborted", "AbortError");
            const end = Math.min(offset + chunkSize, input.byteLength);
            stream.update(input.subarray(offset, end));
            onProgress?.(end, input.byteLength);
        }
        return stream.digestHex();
    }

    if (typeof Blob !== "undefined" && input instanceof Blob) {
        if (input.size <= SUBTLE_THRESHOLD_BYTES && globalThis.crypto?.subtle) {
            const buf = await input.arrayBuffer();
            if (signal?.aborted) throw new DOMException("Hashing aborted", "AbortError");
            const digest = await crypto.subtle.digest("SHA-256", buf);
            onProgress?.(input.size, input.size);
            return bytesToHex(new Uint8Array(digest));
        }
        const stream = new Sha256Stream();
        const total = input.size;
        for (let offset = 0; offset < total; offset += chunkSize) {
            if (signal?.aborted) throw new DOMException("Hashing aborted", "AbortError");
            const end = Math.min(offset + chunkSize, total);
            const sliceBuf = await input.slice(offset, end).arrayBuffer();
            stream.update(new Uint8Array(sliceBuf));
            onProgress?.(end, total);
        }
        return stream.digestHex();
    }

    throw new TypeError("sha256Hex expects Uint8Array, ArrayBuffer, or Blob");
}
