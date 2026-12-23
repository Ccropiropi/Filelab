/**
 * FILELAB Encoding Engine — Base85 (Adobe Ascii85 & RFC 1924 / b85)
 * Both variants support arbitrary byte lengths losslessly.
 */
import { assertTextInput, ValidationError, toUint8Array } from "../../core/validation.js";

const B85_RFC1924 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz!#$%&()*+-;<=>?@^_`{|}~";
const REV_B85 = new Int16Array(256).fill(-1);
for (let i = 0; i < 85; i++) {
    REV_B85[B85_RFC1924.charCodeAt(i)] = i;
}

const POW85 = [52200625, 614125, 7225, 85, 1];
const CHUNK_BYTES = 4 * 512 * 1024; // Exact multiple of 4 bytes

function encodeAscii85Chunk(bytes, compressZeros = true) {
    let out = "";
    const len = bytes.length;
    for (let i = 0; i < len; i += 4) {
        const rem = Math.min(4, len - i);
        let val = 0;
        for (let k = 0; k < 4; k++) {
            val = val * 256 + (k < rem ? bytes[i + k] : 0);
        }
        if (rem === 4 && val === 0 && compressZeros) {
            out += "z";
            continue;
        }
        const chars = new Array(5);
        for (let k = 4; k >= 0; k--) {
            chars[k] = String.fromCharCode((val % 85) + 33);
            val = Math.floor(val / 85);
        }
        out += chars.slice(0, rem + 1).join("");
    }
    return out;
}

function decodeAscii85(text) {
    let s = text.trim();
    if (s.startsWith("<~") && s.endsWith("~>")) {
        s = s.slice(2, -2);
    } else if (s.startsWith("<~") || s.endsWith("~>")) {
        throw new ValidationError("Mismatched Ascii85 <~ ... ~> delimiters");
    }
    const out = [];
    const group = [];
    for (let i = 0; i < s.length; i++) {
        const ch = s[i];
        if (/\s/.test(ch)) continue;
        if (ch === "z") {
            if (group.length !== 0) {
                throw new ValidationError("Invalid 'z' shortcut inside non-empty Ascii85 tuple");
            }
            out.push(0, 0, 0, 0);
            continue;
        }
        const code = ch.charCodeAt(0) - 33;
        if (code < 0 || code >= 85) {
            throw new ValidationError(`Invalid Ascii85 character "${ch}" at offset ${i}`);
        }
        group.push(code);
        if (group.length === 5) {
            let val = 0;
            for (let k = 0; k < 5; k++) val = val * 85 + group[k];
            if (val > 0xffffffff) {
                throw new ValidationError("Ascii85 5-char tuple overflows uint32");
            }
            out.push((val >>> 24) & 0xff, (val >>> 16) & 0xff, (val >>> 8) & 0xff, val & 0xff);
            group.length = 0;
        }
    }
    if (group.length === 1) {
        throw new ValidationError("Invalid final Ascii85 tuple of length 1");
    }
    if (group.length > 1) {
        const origLen = group.length - 1;
        while (group.length < 5) group.push(84);
        let val = 0;
        for (let k = 0; k < 5; k++) val = val * 85 + group[k];
        if (val > 0xffffffff) {
            throw new ValidationError("Final Ascii85 tuple overflows uint32");
        }
        for (let k = 0; k < origLen; k++) {
            out.push((val >>> (24 - k * 8)) & 0xff);
        }
    }
    return new Uint8Array(out);
}

function encodeRfc1924Chunk(bytes) {
    let out = "";
    const len = bytes.length;
    for (let i = 0; i < len; i += 4) {
        const rem = Math.min(4, len - i);
        let val = 0;
        for (let k = 0; k < 4; k++) {
            val = val * 256 + (k < rem ? bytes[i + k] : 0);
        }
        const chars = new Array(5);
        for (let k = 4; k >= 0; k--) {
            chars[k] = B85_RFC1924[val % 85];
            val = Math.floor(val / 85);
        }
        out += chars.slice(0, rem + 1).join("");
    }
    return out;
}

function decodeRfc1924(text) {
    const cleaned = text.replace(/\s+/g, "");
    if (!cleaned) return new Uint8Array(0);
    const out = [];
    const group = [];
    for (let i = 0; i < cleaned.length; i++) {
        const c = cleaned.charCodeAt(i);
        const v = c < 256 ? REV_B85[c] : -1;
        if (v === -1) {
            throw new ValidationError(`Invalid RFC 1924 Base85 character "${cleaned[i]}" at offset ${i}`);
        }
        group.push(v);
        if (group.length === 5) {
            let val = 0;
            for (let k = 0; k < 5; k++) val += group[k] * POW85[k];
            if (val > 0xffffffff) {
                throw new ValidationError("Base85 tuple overflows uint32");
            }
            out.push((val >>> 24) & 0xff, (val >>> 16) & 0xff, (val >>> 8) & 0xff, val & 0xff);
            group.length = 0;
        }
    }
    if (group.length === 1) {
        throw new ValidationError("Invalid final Base85 tuple of length 1");
    }
    if (group.length > 1) {
        const origLen = group.length - 1;
        while (group.length < 5) group.push(84);
        let val = 0;
        for (let k = 0; k < 5; k++) val += group[k] * POW85[k];
        if (val > 0xffffffff) {
            throw new ValidationError("Final Base85 tuple overflows uint32");
        }
        for (let k = 0; k < origLen; k++) {
            out.push((val >>> (24 - k * 8)) & 0xff);
        }
    }
    return new Uint8Array(out);
}

export const base85Adapter = {
    id: "base85",
    name: "Base85",
    extensions: ["b85", "a85", "txt"],
    capabilities: {
        lossless: true,
        requiresRuntime: false,
        executable: false,
        streaming: true
    },

    async encode(input, options = {}) {
        const variant = options.variant === "rfc1924" ? "rfc1924" : "ascii85";
        const wrap = options.wrap !== false;
        const blob = input instanceof Blob ? input : new Blob([await toUint8Array(input)]);
        const parts = [];
        if (variant === "ascii85" && wrap) parts.push("<~");

        for (let offset = 0; offset < blob.size; offset += CHUNK_BYTES) {
            const end = Math.min(offset + CHUNK_BYTES, blob.size);
            const chunk = new Uint8Array(await blob.slice(offset, end).arrayBuffer());
            parts.push(variant === "rfc1924" ? encodeRfc1924Chunk(chunk) : encodeAscii85Chunk(chunk));
        }

        if (variant === "ascii85" && wrap) parts.push("~>");
        const resultBlob = new Blob(parts, { type: "text/plain;charset=utf-8" });
        return options.asBlob ? resultBlob : resultBlob.text();
    },

    async decode(textOrBlob, options = {}) {
        const text = textOrBlob instanceof Blob ? await textOrBlob.text() : textOrBlob;
        assertTextInput(text, "Base85");
        const trimmed = text.trim();
        if (!trimmed) return new Uint8Array(0);
        const variant = options.variant || (trimmed.startsWith("<~") ? "ascii85" : "rfc1924");
        return variant === "rfc1924" ? decodeRfc1924(trimmed) : decodeAscii85(trimmed);
    },

    async validate(text, options = {}) {
        try {
            await this.decode(text, options);
            return { valid: true };
        } catch (err) {
            return { valid: false, error: err.message };
        }
    }
};
