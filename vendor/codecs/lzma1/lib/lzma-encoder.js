/**
 * LZMA encoder base: codes the symbols chosen by a subclass and keeps the
 * price tables the subclasses use to choose between symbols.
 *
 * Subclasses implement `getNextSymbol()`:
 * - `LzmaEncoderFast` uses simple heuristics (levels 1-3).
 * - `LzmaEncoderNormal` searches for the cheapest symbol sequence (levels 4-9).
 *
 * Ported from XZ for Java (0BSD), `src/org/tukaani/xz/lzma/LZMAEncoder.java`,
 * by Lasse Collin and Igor Pavlov. The LZMA2 entry points and chunk limits
 * are not ported; this library produces only LZMA1 (".lzma") streams. The
 * inner coder classes take their outer encoder (or the range encoder) as
 * an explicit parameter where Java captures it implicitly.
 */
import { ALIGN_BITS, ALIGN_MASK, ALIGN_SIZE, DIST_ALIGN, DIST_MODEL_END, DIST_MODEL_START, DIST_SLOT_BITS, DIST_SLOT_OFFSET, DIST_SLOTS, DIST_STATES, distSpecialOffset, FULL_DISTANCES, getDistState, IS_MATCH, IS_REP, IS_REP0, IS_REP0_LONG, IS_REP1, IS_REP2, isLiteralState, LEN_CHOICE, LEN_CHOICE2, LEN_HIGH, LEN_LOW, LEN_MID, LengthCoder, LITERAL, LiteralCoder, LiteralSubcoder, LOW_SYMBOLS, LzmaCoder, MATCH_LEN, MATCH_LEN_MAX, MATCH_LEN_MIN, MID_SYMBOLS, REP_LEN, REPS, } from "./lzma-coder.js";
import { initProbs, } from "./range-coder.js";
import { getBitPrice, getBitTreePrice, getDirectBitsPrice, getReverseBitTreePrice, } from "./range-encoder.js";
const DIST_PRICE_UPDATE_INTERVAL = FULL_DISTANCES;
const ALIGN_PRICE_UPDATE_INTERVAL = ALIGN_SIZE;
/**
 * Gets an integer [0, 63] matching the highest two bits of an integer.
 * This is like bit scan reverse (BSR) on x86 except that this also
 * cares about the second highest bit.
 */
export function getDistSlot(dist) {
    if (dist <= DIST_MODEL_START && dist >= 0) {
        return dist;
    }
    // 31 - Integer.numberOfLeadingZeros(dist)
    const i = 31 - Math.clz32(dist);
    return (i << 1) + ((dist >>> (i - 1)) & 1);
}
export class LzmaEncoder extends LzmaCoder {
    rc;
    lz;
    literalEncoder;
    matchLenEncoder;
    repLenEncoder;
    niceLen;
    distPriceCount = 0;
    alignPriceCount = 0;
    /** Whether a distance was encoded since the last reset. */
    distModelsUsed = false;
    /** Whether align bits were encoded since the last reset. */
    alignModelUsed = false;
    distSlotPricesSize;
    distSlotPrices;
    fullDistPrices = newPriceArray(DIST_STATES, FULL_DISTANCES);
    alignPrices = new Int32Array(ALIGN_SIZE);
    /**
     * Symbol chosen by `getNextSymbol()`:
     * -1 = literal, 0-3 = rep match, 4+ = match with distance `back - REPS`.
     */
    back = 0;
    /** Bytes the match finder is ahead of the encoder. Package-private in Java. */
    readAhead = -1;
    constructor(rc, lz, config) {
        super(config.lc, config.lp, config.pb);
        this.rc = rc;
        this.lz = lz;
        this.niceLen = config.niceLen;
        this.literalEncoder = new LiteralEncoder(this, config.lc, config.lp);
        this.matchLenEncoder = new LengthEncoder(this.probs, MATCH_LEN, config.pb, config.niceLen);
        this.repLenEncoder = new LengthEncoder(this.probs, REP_LEN, config.pb, config.niceLen);
        this.distSlotPricesSize = getDistSlot(config.dictSize - 1) + 1;
        this.distSlotPrices = newPriceArray(DIST_STATES, this.distSlotPricesSize);
        this.reset();
    }
    /**
     * Prepares for a new, independent input written to `rc` (contract
     * adaptation: lets a pooled encoder be reused by a later call).
     */
    restart(rc) {
        this.rc = rc;
        this.lz.reset();
        this.reset();
    }
    reset() {
        super.reset();
        this.matchLenEncoder.reset();
        this.repLenEncoder.reset();
        this.distPriceCount = 0;
        this.alignPriceCount = 0;
        this.distModelsUsed = false;
        this.alignModelUsed = false;
        this.readAhead = -1;
    }
    /** Compress for LZMA1. */
    encode() {
        if (!this.lz.isStarted() && !this.encodeInit()) {
            return;
        }
        while (this.encodeSymbol()) { }
    }
    encodeEndMarker() {
        // End of stream marker is encoded as a match with the maximum
        // possible distance. The length is ignored by the decoder,
        // but the minimum length has been used by the LZMA SDK.
        //
        // Distance is a 32-bit unsigned integer in LZMA.
        // As an int32, UINT32_MAX becomes -1.
        const posState = (this.lz.getPos() - this.readAhead) & this.posMask;
        this.rc.encodeBit(this.probs, IS_MATCH + (this.state.get() << 4) + posState, 1);
        this.rc.encodeBit(this.probs, IS_REP + this.state.get(), 0);
        this.encodeMatch(-1, MATCH_LEN_MIN, posState);
    }
    encodeInit() {
        if (!this.lz.hasEnoughData(0)) {
            return false;
        }
        // The first symbol must be a literal.
        this.skip(1);
        this.rc.encodeBit(this.probs, IS_MATCH + (this.state.get() << 4), 0);
        this.literalEncoder.encodeInit(this.rc);
        --this.readAhead;
        return true;
    }
    encodeSymbol() {
        if (!this.lz.hasEnoughData(this.readAhead + 1)) {
            return false;
        }
        const len = this.getNextSymbol();
        const posState = (this.lz.getPos() - this.readAhead) & this.posMask;
        if (this.back === -1) {
            // Literal i.e. eight-bit byte
            this.rc.encodeBit(this.probs, IS_MATCH + (this.state.get() << 4) + posState, 0);
            this.literalEncoder.encode(this.rc);
        }
        else {
            // Some type of match
            this.rc.encodeBit(this.probs, IS_MATCH + (this.state.get() << 4) + posState, 1);
            if (this.back < REPS) {
                // Repeated match i.e. the same distance
                // has been used earlier.
                this.rc.encodeBit(this.probs, IS_REP + this.state.get(), 1);
                this.encodeRepMatch(this.back, len, posState);
            }
            else {
                // Normal match
                this.rc.encodeBit(this.probs, IS_REP + this.state.get(), 0);
                this.encodeMatch(this.back - REPS, len, posState);
            }
        }
        this.readAhead -= len;
        return true;
    }
    encodeMatch(dist, len, posState) {
        this.state.updateMatch();
        this.matchLenEncoder.encode(this.rc, len, posState);
        const distSlot = getDistSlot(dist);
        this.rc.encodeBitTree(this.probs, DIST_SLOT_OFFSET + (getDistState(len) << DIST_SLOT_BITS), DIST_SLOT_BITS, distSlot);
        this.distModelsUsed = true;
        if (distSlot >= DIST_MODEL_START) {
            const footerBits = (distSlot >>> 1) - 1;
            const base = (2 | (distSlot & 1)) << footerBits;
            const distReduced = dist - base;
            if (distSlot < DIST_MODEL_END) {
                this.rc.encodeReverseBitTree(this.probs, distSpecialOffset(distSlot, base), footerBits, distReduced);
            }
            else {
                this.rc.encodeDirectBits(distReduced >>> ALIGN_BITS, footerBits - ALIGN_BITS);
                this.rc.encodeReverseBitTree(this.probs, DIST_ALIGN, ALIGN_BITS, distReduced & ALIGN_MASK);
                this.alignModelUsed = true;
                --this.alignPriceCount;
            }
        }
        this.reps[3] = this.reps[2];
        this.reps[2] = this.reps[1];
        this.reps[1] = this.reps[0];
        this.reps[0] = dist;
        --this.distPriceCount;
    }
    encodeRepMatch(rep, len, posState) {
        if (rep === 0) {
            this.rc.encodeBit(this.probs, IS_REP0 + this.state.get(), 0);
            this.rc.encodeBit(this.probs, IS_REP0_LONG + (this.state.get() << 4) + posState, len === 1 ? 0 : 1);
        }
        else {
            const dist = this.reps[rep];
            this.rc.encodeBit(this.probs, IS_REP0 + this.state.get(), 1);
            if (rep === 1) {
                this.rc.encodeBit(this.probs, IS_REP1 + this.state.get(), 0);
            }
            else {
                this.rc.encodeBit(this.probs, IS_REP1 + this.state.get(), 1);
                this.rc.encodeBit(this.probs, IS_REP2 + this.state.get(), rep - 2);
                if (rep === 3) {
                    this.reps[3] = this.reps[2];
                }
                this.reps[2] = this.reps[1];
            }
            this.reps[1] = this.reps[0];
            this.reps[0] = dist;
        }
        if (len === 1) {
            this.state.updateShortRep();
        }
        else {
            this.repLenEncoder.encode(this.rc, len, posState);
            this.state.updateLongRep();
        }
    }
    getMatches() {
        ++this.readAhead;
        return this.lz.getMatches();
    }
    skip(len) {
        this.readAhead += len;
        this.lz.skip(len);
    }
    getAnyMatchPrice(state, posState) {
        return getBitPrice(this.probs[IS_MATCH + (state << 4) + posState], 1);
    }
    getNormalMatchPrice(anyMatchPrice, state) {
        return anyMatchPrice
            + getBitPrice(this.probs[IS_REP + state], 0);
    }
    getAnyRepPrice(anyMatchPrice, state) {
        return anyMatchPrice
            + getBitPrice(this.probs[IS_REP + state], 1);
    }
    getShortRepPrice(anyRepPrice, state, posState) {
        return anyRepPrice
            + getBitPrice(this.probs[IS_REP0 + state], 0)
            + getBitPrice(this.probs[IS_REP0_LONG + (state << 4) + posState], 0);
    }
    getLongRepPrice(anyRepPrice, rep, state, posState) {
        let price = anyRepPrice;
        if (rep === 0) {
            price += getBitPrice(this.probs[IS_REP0 + state], 0)
                + getBitPrice(this.probs[IS_REP0_LONG + (state << 4) + posState], 1);
        }
        else {
            price += getBitPrice(this.probs[IS_REP0 + state], 1);
            if (rep === 1) {
                price += getBitPrice(this.probs[IS_REP1 + state], 0);
            }
            else {
                price += getBitPrice(this.probs[IS_REP1 + state], 1)
                    + getBitPrice(this.probs[IS_REP2 + state], rep - 2);
            }
        }
        return price;
    }
    getLongRepAndLenPrice(rep, len, state, posState) {
        const anyMatchPrice = this.getAnyMatchPrice(state, posState);
        const anyRepPrice = this.getAnyRepPrice(anyMatchPrice, state);
        const longRepPrice = this.getLongRepPrice(anyRepPrice, rep, state, posState);
        return longRepPrice + this.repLenEncoder.getPrice(len, posState);
    }
    getDistPrice(distState, dist) {
        if (dist < FULL_DISTANCES) {
            return this.fullDistPrices[distState][dist];
        }
        // Note that distSlotPrices includes also
        // the price of direct bits.
        const distSlot = getDistSlot(dist);
        return this.distSlotPrices[distState][distSlot]
            + this.alignPrices[dist & ALIGN_MASK];
    }
    getMatchAndLenPrice(normalMatchPrice, dist, len, posState) {
        return normalMatchPrice
            + this.matchLenEncoder.getPrice(len, posState)
            + this.getDistPrice(getDistState(len), dist);
    }
    updateDistPrices() {
        this.distPriceCount = DIST_PRICE_UPDATE_INTERVAL;
        if (this.distModelsUsed) {
            computeDistPrices(this.probs, this.distSlotPricesSize, this.distSlotPrices, this.fullDistPrices);
        }
        else {
            // The models still have their initial probabilities.
            const initial = getInitialPrices();
            for (let distState = 0; distState < DIST_STATES; ++distState) {
                this.distSlotPrices[distState].set(initial.distSlotPrices[distState].subarray(0, this.distSlotPricesSize));
                this.fullDistPrices[distState].set(initial.fullDistPrices[distState]);
            }
        }
    }
    updateAlignPrices() {
        this.alignPriceCount = ALIGN_PRICE_UPDATE_INTERVAL;
        if (this.alignModelUsed) {
            computeAlignPrices(this.probs, this.alignPrices);
        }
        else {
            this.alignPrices.set(getInitialPrices().alignPrices);
        }
    }
    /**
     * Updates the lookup tables used for calculating match distance
     * and length prices. The updating is skipped for performance reasons
     * if the tables haven't changed much since the previous update.
     */
    updatePrices() {
        if (this.distPriceCount <= 0) {
            this.updateDistPrices();
        }
        if (this.alignPriceCount <= 0) {
            this.updateAlignPrices();
        }
        this.matchLenEncoder.updatePrices();
        this.repLenEncoder.updatePrices();
    }
}
function computeDistPrices(probs, distSlotPricesSize, distSlotPrices, fullDistPrices) {
    for (let distState = 0; distState < DIST_STATES; ++distState) {
        for (let distSlot = 0; distSlot < distSlotPricesSize; ++distSlot) {
            distSlotPrices[distState][distSlot] = getBitTreePrice(probs, DIST_SLOT_OFFSET + (distState << DIST_SLOT_BITS), DIST_SLOT_BITS, distSlot);
        }
        for (let distSlot = DIST_MODEL_END; distSlot < distSlotPricesSize; ++distSlot) {
            const count = (distSlot >>> 1) - 1 - ALIGN_BITS;
            distSlotPrices[distState][distSlot] += getDirectBitsPrice(count);
        }
        for (let dist = 0; dist < DIST_MODEL_START; ++dist) {
            fullDistPrices[distState][dist] = distSlotPrices[distState][dist];
        }
    }
    let dist = DIST_MODEL_START;
    for (let distSlot = DIST_MODEL_START; distSlot < DIST_MODEL_END; ++distSlot) {
        const footerBits = (distSlot >>> 1) - 1;
        const base = (2 | (distSlot & 1)) << footerBits;
        const limit = 1 << footerBits;
        for (let i = 0; i < limit; ++i) {
            const distReduced = dist - base;
            const price = getReverseBitTreePrice(probs, distSpecialOffset(distSlot, base), footerBits, distReduced);
            for (let distState = 0; distState < DIST_STATES; ++distState) {
                fullDistPrices[distState][dist] = distSlotPrices[distState][distSlot] + price;
            }
            ++dist;
        }
    }
}
function computeAlignPrices(probs, alignPrices) {
    for (let i = 0; i < ALIGN_SIZE; ++i) {
        alignPrices[i] = getReverseBitTreePrice(probs, DIST_ALIGN, ALIGN_BITS, i);
    }
}
function newPriceArray(count, size) {
    return Array.from({ length: count }, () => new Int32Array(size));
}
export class LiteralEncoder extends LiteralCoder {
    encoder;
    subencoders;
    constructor(encoder, lc, lp) {
        super(lc, lp);
        this.encoder = encoder;
        this.subencoders = Array.from({ length: 1 << (lc + lp) }, (_, i) => new LiteralSubencoder(encoder, LITERAL + 0x300 * i));
    }
    encodeInit(rc) {
        // When encoding the first byte of the stream, there is
        // no previous byte in the dictionary so the encode function
        // wouldn't work.
        this.subencoders[0].encode(rc);
    }
    encode(rc) {
        const encoder = this.encoder;
        const i = this.getSubcoderIndex(encoder.lz.getByte(1 + encoder.readAhead), encoder.lz.getPos() - encoder.readAhead);
        this.subencoders[i].encode(rc);
    }
    getPrice(curByte, matchByte, prevByte, pos, state) {
        const encoder = this.encoder;
        let price = getBitPrice(encoder.probs[IS_MATCH + (state << 4) + (pos & encoder.posMask)], 0);
        const i = this.getSubcoderIndex(prevByte, pos);
        price += isLiteralState(state)
            ? this.subencoders[i].getNormalPrice(curByte)
            : this.subencoders[i].getMatchedPrice(curByte, matchByte);
        return price;
    }
}
class LiteralSubencoder extends LiteralSubcoder {
    encoder;
    constructor(encoder, literalOffset) {
        super(encoder.probs, literalOffset);
        this.encoder = encoder;
    }
    encode(rc) {
        const encoder = this.encoder;
        const probs = this.probs;
        let symbol = encoder.lz.getByte(encoder.readAhead) | 0x100;
        if (encoder.state.isLiteral()) {
            let subencoderIndex;
            let bit;
            do {
                subencoderIndex = symbol >>> 8;
                bit = (symbol >>> 7) & 1;
                rc.encodeBit(probs, this.literalOffset + subencoderIndex, bit);
                symbol <<= 1;
            } while (symbol < 0x10000);
        }
        else {
            let matchByte = encoder.lz.getByte(encoder.reps[0] + 1 + encoder.readAhead);
            let offset = 0x100;
            let subencoderIndex;
            let matchBit;
            let bit;
            do {
                matchByte <<= 1;
                matchBit = matchByte & offset;
                subencoderIndex = offset + matchBit + (symbol >>> 8);
                bit = (symbol >>> 7) & 1;
                rc.encodeBit(probs, this.literalOffset + subencoderIndex, bit);
                symbol <<= 1;
                offset &= ~(matchByte ^ symbol);
            } while (symbol < 0x10000);
        }
        encoder.state.updateLiteral();
    }
    getNormalPrice(symbol) {
        const probs = this.probs;
        let price = 0;
        let subencoderIndex;
        let bit;
        symbol |= 0x100;
        do {
            subencoderIndex = symbol >>> 8;
            bit = (symbol >>> 7) & 1;
            price += getBitPrice(probs[this.literalOffset + subencoderIndex], bit);
            symbol <<= 1;
        } while (symbol < (0x100 << 8));
        return price;
    }
    getMatchedPrice(symbol, matchByte) {
        const probs = this.probs;
        let price = 0;
        let offset = 0x100;
        let subencoderIndex;
        let matchBit;
        let bit;
        symbol |= 0x100;
        do {
            matchByte <<= 1;
            matchBit = matchByte & offset;
            subencoderIndex = offset + matchBit + (symbol >>> 8);
            bit = (symbol >>> 7) & 1;
            price += getBitPrice(probs[this.literalOffset + subencoderIndex], bit);
            symbol <<= 1;
            offset &= ~(matchByte ^ symbol);
        } while (symbol < (0x100 << 8));
        return price;
    }
}
export class LengthEncoder extends LengthCoder {
    /**
     * The prices are updated after at least
     * `PRICE_UPDATE_INTERVAL` many lengths
     * have been encoded with the same posState.
     */
    static PRICE_UPDATE_INTERVAL = 32;
    counters;
    prices;
    /** Whether a length was encoded since the last reset. */
    used = false;
    constructor(probs, coder, pb, niceLen) {
        super(probs, coder);
        const posStates = 1 << pb;
        this.counters = new Int32Array(posStates);
        // Always allocate at least LOW_SYMBOLS + MID_SYMBOLS because
        // it makes updatePrices slightly simpler. The prices aren't
        // usually needed anyway if niceLen < 18.
        const lenSymbols = Math.max(niceLen - MATCH_LEN_MIN + 1, LOW_SYMBOLS + MID_SYMBOLS);
        this.prices = newPriceArray(posStates, lenSymbols);
    }
    reset() {
        // Reset counters to zero to force price update before
        // the prices are needed.
        this.counters.fill(0);
        this.used = false;
    }
    encode(rc, len, posState) {
        len -= MATCH_LEN_MIN;
        if (len < LOW_SYMBOLS) {
            rc.encodeBit(this.probs, this.coder + LEN_CHOICE, 0);
            rc.encodeBitTree(this.probs, this.coder + LEN_LOW + posState * LOW_SYMBOLS, 3, len);
        }
        else {
            rc.encodeBit(this.probs, this.coder + LEN_CHOICE, 1);
            len -= LOW_SYMBOLS;
            if (len < MID_SYMBOLS) {
                rc.encodeBit(this.probs, this.coder + LEN_CHOICE2, 0);
                rc.encodeBitTree(this.probs, this.coder + LEN_MID + posState * MID_SYMBOLS, 3, len);
            }
            else {
                rc.encodeBit(this.probs, this.coder + LEN_CHOICE2, 1);
                rc.encodeBitTree(this.probs, this.coder + LEN_HIGH, 8, len - MID_SYMBOLS);
            }
        }
        --this.counters[posState];
        this.used = true;
    }
    getPrice(len, posState) {
        return this.prices[posState][len - MATCH_LEN_MIN];
    }
    getPriceRow(posState) {
        return this.prices[posState];
    }
    updatePrices() {
        for (let posState = 0; posState < this.counters.length; ++posState) {
            if (this.counters[posState] <= 0) {
                this.counters[posState] = LengthEncoder.PRICE_UPDATE_INTERVAL;
                this.updatePosStatePrices(posState);
            }
        }
    }
    updatePosStatePrices(posState) {
        if (this.used) {
            computeLengthPrices(this.probs, this.coder, posState, this.prices[posState]);
        }
        else {
            // The model still has its initial probabilities.
            const prices = this.prices[posState];
            prices.set(getInitialPrices().lengthPrices.subarray(0, prices.length));
        }
    }
}
function computeLengthPrices(probs, coder, posState, prices) {
    let choice0Price = getBitPrice(probs[coder + LEN_CHOICE], 0);
    let i = 0;
    for (; i < LOW_SYMBOLS; ++i) {
        prices[i] = choice0Price
            + getBitTreePrice(probs, coder + LEN_LOW + posState * LOW_SYMBOLS, 3, i);
    }
    choice0Price = getBitPrice(probs[coder + LEN_CHOICE], 1);
    let choice1Price = getBitPrice(probs[coder + LEN_CHOICE2], 0);
    for (; i < LOW_SYMBOLS + MID_SYMBOLS; ++i) {
        prices[i] = choice0Price + choice1Price
            + getBitTreePrice(probs, coder + LEN_MID + posState * MID_SYMBOLS, 3, i - LOW_SYMBOLS);
    }
    choice1Price = getBitPrice(probs[coder + LEN_CHOICE2], 1);
    for (; i < prices.length; ++i) {
        prices[i] = choice0Price + choice1Price
            + getBitTreePrice(probs, coder + LEN_HIGH, 8, i - LOW_SYMBOLS - MID_SYMBOLS);
    }
}
let initialPrices;
/**
 * Price tables for models that still have their initial probabilities.
 * They are the same for every encoder, so they are computed once, by the
 * same functions the encoders use, on an array of initial probabilities.
 */
function getInitialPrices() {
    if (initialPrices === undefined) {
        const probs = new Uint16Array(LITERAL);
        initProbs(probs);
        const distSlotPrices = newPriceArray(DIST_STATES, DIST_SLOTS);
        const fullDistPrices = newPriceArray(DIST_STATES, FULL_DISTANCES);
        computeDistPrices(probs, DIST_SLOTS, distSlotPrices, fullDistPrices);
        const alignPrices = new Int32Array(ALIGN_SIZE);
        computeAlignPrices(probs, alignPrices);
        const lengthPrices = new Int32Array(MATCH_LEN_MAX - MATCH_LEN_MIN + 1);
        computeLengthPrices(probs, MATCH_LEN, 0, lengthPrices);
        initialPrices = { distSlotPrices, fullDistPrices, alignPrices, lengthPrices };
    }
    return initialPrices;
}
