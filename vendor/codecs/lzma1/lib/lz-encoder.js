/**
 * Encoder-side LZ window and the base class of the match finders.
 *
 * The window holds `keepSizeBefore` bytes of history (the dictionary plus
 * what the encoder needs) and `keepSizeAfter` bytes of lookahead. When the
 * read position gets close to the end of the buffer, the window is moved
 * back to the start of the buffer.
 *
 * Ported from XZ for Java (0BSD), `src/org/tukaani/xz/lz/LZEncoder.java`,
 * `Matches.java` and `MatchLength.java`, by Lasse Collin and Igor Pavlov.
 */
/** Matches found at one position, sorted by increasing length. */
export class Matches {
    len;
    /** Distances minus one (0 means the previous byte). */
    dist;
    count = 0;
    constructor(countMax) {
        this.len = new Int32Array(countMax);
        this.dist = new Int32Array(countMax);
    }
}
/**
 * Returns how many bytes starting at `off + len` equal the bytes `delta`
 * positions earlier, up to `lenLimit` in total.
 */
export function getMatchLen(buf, off, delta, len, lenLimit) {
    const end = off + lenLimit;
    let i = off + len;
    while (i < end && buf[i] === buf[i - delta]) {
        ++i;
    }
    return i - off;
}
/** Subtracts `offset` from all positions, clamping at zero. */
export function normalizePositions(positions, offset) {
    for (let i = 0; i < positions.length; ++i) {
        positions[i] = positions[i] <= offset ? 0 : positions[i] - offset;
    }
}
export class LzEncoder {
    keepSizeBefore;
    keepSizeAfter;
    matchLenMax;
    niceLen;
    buf;
    /** Position of the byte most recently returned by the match finder. */
    readPos = -1;
    readLimit = -1;
    finishing = false;
    writePos = 0;
    /** Bytes that were skipped because there wasn't enough lookahead yet. */
    pendingSize = 0;
    constructor(config) {
        this.keepSizeBefore = config.extraSizeBefore + config.dictSize;
        this.keepSizeAfter = config.extraSizeAfter + config.matchLenMax;
        this.matchLenMax = config.matchLenMax;
        this.niceLen = config.niceLen;
        const reserveSize = Math.min((config.dictSize >>> 1) + (256 << 10), 512 << 20);
        let bufSize = this.keepSizeBefore + this.keepSizeAfter + reserveSize;
        if (config.inputSize !== undefined) {
            // The whole input fits, so the window never has to move.
            bufSize = Math.min(bufSize, config.inputSize + this.keepSizeAfter);
        }
        this.buf = new Uint8Array(bufSize);
    }
    /** Prepares the window for a new, independent input. */
    reset() {
        this.readPos = -1;
        this.readLimit = -1;
        this.finishing = false;
        this.writePos = 0;
        this.pendingSize = 0;
    }
    /**
     * Copies input into the window.
     *
     * @returns number of bytes consumed; call again with the rest
     */
    fillWindow(input, off, len) {
        if (this.readPos >= this.buf.length - this.keepSizeAfter) {
            this.moveWindow();
        }
        len = Math.min(len, this.buf.length - this.writePos);
        this.buf.set(input.subarray(off, off + len), this.writePos);
        this.writePos += len;
        if (this.writePos >= this.keepSizeAfter) {
            this.readLimit = this.writePos - this.keepSizeAfter;
        }
        this.processPendingBytes();
        return len;
    }
    /** Marks the end of input so that the lookahead can be used up. */
    setFinishing() {
        this.readLimit = this.writePos - 1;
        this.finishing = true;
        this.processPendingBytes();
    }
    isStarted() {
        return this.readPos !== -1;
    }
    /** True if there is enough input to encode more symbols. */
    hasEnoughData(alreadyReadLen) {
        return this.readPos - alreadyReadLen < this.readLimit;
    }
    /** Bytes available from the read position, including it. */
    getAvail() {
        return this.writePos - this.readPos;
    }
    getPos() {
        return this.readPos;
    }
    /** Byte `backward` positions before the read position. */
    getByte(backward) {
        return this.buf[this.readPos - backward];
    }
    /** Byte `backward` positions before `forward` bytes after the read position. */
    getByteAt(forward, backward) {
        return this.buf[this.readPos + forward - backward];
    }
    /** Length of the match at distance `dist` starting `forward` bytes ahead. */
    getMatchLen(forward, dist, lenLimit) {
        return getMatchLen(this.buf, this.readPos + forward, dist + 1, 0, lenLimit);
    }
    /**
     * Advances the read position.
     *
     * @returns number of bytes available, or 0 if the position must be
     *          processed later when more input has arrived
     */
    movePos(requiredForFlushing, requiredForFinishing) {
        ++this.readPos;
        let avail = this.writePos - this.readPos;
        if (avail < requiredForFlushing) {
            if (avail < requiredForFinishing || !this.finishing) {
                ++this.pendingSize;
                avail = 0;
            }
        }
        return avail;
    }
    moveWindow() {
        // Keep the offset a multiple of 16 so that the low bits of positions,
        // which select probabilities, don't change.
        const moveOffset = (this.readPos + 1 - this.keepSizeBefore) & ~15;
        this.buf.copyWithin(0, moveOffset, this.writePos);
        this.readPos -= moveOffset;
        this.readLimit -= moveOffset;
        this.writePos -= moveOffset;
    }
    processPendingBytes() {
        if (this.pendingSize > 0 && this.readPos < this.readLimit) {
            this.readPos -= this.pendingSize;
            const oldPendingSize = this.pendingSize;
            this.pendingSize = 0;
            this.skip(oldPendingSize);
        }
    }
}
