/**
 * FILELAB Integrity Comparison & Byte-Level Verification
 */
import { sha256Hex } from "./sha256.js";

function getByteSize(input) {
    if (input instanceof Uint8Array) return input.byteLength;
    if (input instanceof ArrayBuffer) return input.byteLength;
    if (typeof Blob !== "undefined" && input instanceof Blob) return input.size;
    throw new TypeError("Unsupported input type for byte comparison");
}

async function readSlice(input, start, end) {
    if (input instanceof ArrayBuffer) {
        return new Uint8Array(input, start, end - start);
    }
    if (input instanceof Uint8Array) {
        return input.subarray(start, end);
    }
    if (typeof Blob !== "undefined" && input instanceof Blob) {
        return new Uint8Array(await input.slice(start, end).arrayBuffer());
    }
    throw new TypeError("Unsupported input type for slice read");
}

/**
 * Verify cryptographic identity and locate first byte mismatch if digests differ.
 * @param {Uint8Array|ArrayBuffer|Blob} original
 * @param {Uint8Array|ArrayBuffer|Blob} reconstructed
 * @param {{ expectedSha256?: string, findFirstMismatch?: boolean, signal?: AbortSignal }} [options]
 */
export async function compareIntegrity(original, reconstructed, options = {}) {
    const originalSize = getByteSize(original);
    const reconstructedSize = getByteSize(reconstructed);

    const originalSha256 = options.expectedSha256 || await sha256Hex(original, { signal: options.signal });
    const reconstructedSha256 = await sha256Hex(reconstructed, { signal: options.signal });

    const hashMatch = originalSha256 === reconstructedSha256;
    const sizeMatch = originalSize === reconstructedSize;
    const exactMatch = hashMatch && sizeMatch;

    let firstMismatch = null;
    if (!exactMatch && options.findFirstMismatch !== false) {
        const minSize = Math.min(originalSize, reconstructedSize);
        const chunk = 1024 * 1024;
        for (let offset = 0; offset < minSize; offset += chunk) {
            const end = Math.min(offset + chunk, minSize);
            const a = await readSlice(original, offset, end);
            const b = await readSlice(reconstructed, offset, end);
            for (let i = 0; i < a.length; i++) {
                if (a[i] !== b[i]) {
                    firstMismatch = {
                        offset: offset + i,
                        expectedByte: a[i],
                        actualByte: b[i]
                    };
                    break;
                }
            }
            if (firstMismatch) break;
        }
        if (!firstMismatch && !sizeMatch) {
            firstMismatch = {
                offset: minSize,
                expectedByte: originalSize > minSize ? (await readSlice(original, minSize, minSize + 1))[0] : null,
                actualByte: reconstructedSize > minSize ? (await readSlice(reconstructed, minSize, minSize + 1))[0] : null
            };
        }
    }

    return {
        algorithm: "SHA-256",
        exactMatch,
        hashMatch,
        sizeMatch,
        originalSize,
        reconstructedSize,
        originalSha256,
        reconstructedSha256,
        firstMismatch
    };
}
