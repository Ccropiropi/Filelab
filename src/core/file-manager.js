/**
 * FILELAB Core File Manager & Format Sniffer
 * Strictly maintains separation across the 5 artifact stages:
 *   1. originalBytes
 *   2. textualRepresentation
 *   3. transformedPayload
 *   4. encryptedPayload
 *   5. reconstructedOutput
 */
import { sha256Hex } from "../engines/integrity/sha256.js";
import { compareIntegrity } from "../engines/integrity/compare.js";
import { IntegrityError, sanitizeExportFilename, toBlob } from "./validation.js";

const EXTENSION_GROUPS = {
    png: { format: "PNG", mime: "image/png" },
    jpg: { format: "JPEG", mime: "image/jpeg" },
    jpeg: { format: "JPEG", mime: "image/jpeg" },
    gif: { format: "GIF", mime: "image/gif" },
    webp: { format: "WebP", mime: "image/webp" },
    bmp: { format: "BMP", mime: "image/bmp" },
    avif: { format: "AVIF", mime: "image/avif" },
    svg: { format: "SVG", mime: "image/svg+xml" },
    mp4: { format: "MP4", mime: "video/mp4" },
    m4v: { format: "MP4", mime: "video/mp4" },
    webm: { format: "WebM", mime: "video/webm" },
    mov: { format: "MOV", mime: "video/quicktime" },
    mp3: { format: "MP3", mime: "audio/mpeg" },
    wav: { format: "WAV", mime: "audio/wav" },
    ogg: { format: "OGG", mime: "audio/ogg" },
    flac: { format: "FLAC", mime: "audio/flac" },
    pdf: { format: "PDF", mime: "application/pdf" },
    zip: { format: "ZIP", mime: "application/zip" },
    gz: { format: "GZIP", mime: "application/gzip" },
    gzip: { format: "GZIP", mime: "application/gzip" },
    zst: { format: "ZSTD", mime: "application/zstd" },
    xz: { format: "XZ", mime: "application/x-xz" },
    lzma: { format: "LZMA", mime: "application/x-lzma" },
    br: { format: "Brotli", mime: "application/x-brotli" },
    flab: { format: "FLAB", mime: "application/x-filelab" },
    exe: { format: "PE/EXE", mime: "application/vnd.microsoft.portable-executable" },
    dll: { format: "PE/DLL", mime: "application/vnd.microsoft.portable-executable" },
    wasm: { format: "WebAssembly", mime: "application/wasm" },
    txt: { format: "Text", mime: "text/plain" },
    md: { format: "Markdown", mime: "text/markdown" },
    csv: { format: "CSV", mime: "text/csv" },
    xml: { format: "XML", mime: "application/xml" },
    json: { format: "JSON", mime: "application/json" },
    html: { format: "HTML", mime: "text/html" },
    js: { format: "JavaScript", mime: "text/javascript" },
    mjs: { format: "JavaScript", mime: "text/javascript" },
    py: { format: "Python", mime: "text/x-python" },
    java: { format: "Java", mime: "text/x-java-source" },
    c: { format: "C", mime: "text/x-c" },
    cpp: { format: "C++", mime: "text/x-c++src" },
    h: { format: "C/C++ Header", mime: "text/x-c" },
    cs: { format: "C#", mime: "text/x-csharp" },
    rs: { format: "Rust", mime: "text/rust" },
    go: { format: "Go", mime: "text/x-go" },
    rb: { format: "Ruby", mime: "text/x-ruby" },
    lua: { format: "Lua", mime: "text/x-lua" },
    asm: { format: "Assembly", mime: "text/x-asm" },
    bf: { format: "Brainfuck", mime: "text/plain" }
};

function startsWithBytes(bytes, sig, offset = 0) {
    if (bytes.length < offset + sig.length) return false;
    for (let i = 0; i < sig.length; i++) {
        if (bytes[offset + i] !== sig[i]) return false;
    }
    return true;
}

function asciiAt(bytes, offset, len) {
    if (bytes.length < offset + len) return "";
    let out = "";
    for (let i = 0; i < len; i++) {
        out += String.fromCharCode(bytes[offset + i]);
    }
    return out;
}

function looksLikeText(bytes) {
    if (bytes.length === 0) return { isText: true, encoding: "Empty (0 bytes)" };
    if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
        return { isText: true, encoding: "UTF-8 (BOM)" };
    }
    if (bytes.length >= 2 && ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff))) {
        return { isText: true, encoding: "UTF-16" };
    }
    let badControl = 0;
    for (let i = 0; i < bytes.length; i++) {
        const b = bytes[i];
        if (b === 0) return { isText: false, encoding: "Binary" };
        if (b < 0x09 || (b > 0x0d && b < 0x20)) badControl++;
    }
    if (badControl / bytes.length > 0.02) {
        return { isText: false, encoding: "Binary" };
    }
    try {
        new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        return { isText: true, encoding: "UTF-8" };
    } catch {
        return { isText: false, encoding: "Binary" };
    }
}

export function extractExtension(filename) {
    if (typeof filename !== "string") return "";
    const base = filename.split(/[/\\]/).pop() || "";
    const idx = base.lastIndexOf(".");
    if (idx <= 0 || idx === base.length - 1) return "";
    return base.slice(idx + 1).toLowerCase();
}

/**
 * Inspect first 4 KiB magic bytes and distinguish detected content from filename extension.
 * @param {Blob|Uint8Array} input
 * @param {string} filename
 * @param {string} declaredMime
 */
export async function sniffFormat(input, filename = "", declaredMime = "") {
    let head;
    if (input instanceof Uint8Array) {
        head = input.subarray(0, Math.min(4096, input.length));
    } else {
        const slice = input.slice(0, 4096);
        head = new Uint8Array(await slice.arrayBuffer());
    }

    const ext = extractExtension(filename);
    const expectedFromExt = EXTENSION_GROUPS[ext] || null;
    let detectedFormat = "Unknown Binary";
    let detectedMime = "application/octet-stream";
    let category = "binary";
    let encoding = "Binary";
    let metadata = {};

    if (head.length === 0) {
        detectedFormat = "Empty";
        detectedMime = "application/x-empty";
        category = "empty";
        encoding = "Empty (0 bytes)";
    } else if (startsWithBytes(head, [0x46, 0x4c, 0x41, 0x42])) {
        detectedFormat = "FLAB Container";
        detectedMime = "application/x-filelab";
        category = "container";
    } else if (startsWithBytes(head, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
        detectedFormat = "PNG";
        detectedMime = "image/png";
        category = "image";
        if (head.length >= 24 && asciiAt(head, 12, 4) === "IHDR") {
            const dv = new DataView(head.buffer, head.byteOffset, head.byteLength);
            metadata.width = dv.getUint32(16, false);
            metadata.height = dv.getUint32(20, false);
            metadata.bitDepth = head[24];
            metadata.colorType = head[25];
        }
    } else if (startsWithBytes(head, [0xff, 0xd8, 0xff])) {
        detectedFormat = "JPEG";
        detectedMime = "image/jpeg";
        category = "image";
    } else if (asciiAt(head, 0, 6) === "GIF87a" || asciiAt(head, 0, 6) === "GIF89a") {
        detectedFormat = "GIF";
        detectedMime = "image/gif";
        category = "image";
        if (head.length >= 10) {
            const dv = new DataView(head.buffer, head.byteOffset, head.byteLength);
            metadata.width = dv.getUint16(6, true);
            metadata.height = dv.getUint16(8, true);
        }
    } else if (asciiAt(head, 0, 2) === "BM" && head.length >= 26) {
        detectedFormat = "BMP";
        detectedMime = "image/bmp";
        category = "image";
    } else if (asciiAt(head, 0, 4) === "RIFF" && head.length >= 12) {
        const sub = asciiAt(head, 8, 4);
        if (sub === "WEBP") {
            detectedFormat = "WebP";
            detectedMime = "image/webp";
            category = "image";
        } else if (sub === "WAVE") {
            detectedFormat = "WAV";
            detectedMime = "audio/wav";
            category = "audio";
        } else if (sub === "AVI ") {
            detectedFormat = "AVI";
            detectedMime = "video/x-msvideo";
            category = "video";
        }
    } else if (head.length >= 12 && asciiAt(head, 4, 4) === "ftyp") {
        const brand = asciiAt(head, 8, 4);
        if (brand === "avif" || brand === "avis") {
            detectedFormat = "AVIF";
            detectedMime = "image/avif";
            category = "image";
        } else if (brand === "qt  ") {
            detectedFormat = "MOV";
            detectedMime = "video/quicktime";
            category = "video";
        } else {
            detectedFormat = "MP4";
            detectedMime = "video/mp4";
            category = "video";
        }
        metadata.ftypBrand = brand;
    } else if (startsWithBytes(head, [0x1a, 0x45, 0xdf, 0xa3])) {
        const headText = new TextDecoder("latin1").decode(head.subarray(0, 128));
        detectedFormat = headText.includes("webm") ? "WebM" : "Matroska";
        detectedMime = headText.includes("webm") ? "video/webm" : "video/x-matroska";
        category = "video";
    } else if (asciiAt(head, 0, 4) === "fLaC") {
        detectedFormat = "FLAC";
        detectedMime = "audio/flac";
        category = "audio";
    } else if (asciiAt(head, 0, 4) === "OggS") {
        detectedFormat = "OGG";
        detectedMime = "audio/ogg";
        category = "audio";
    } else if (asciiAt(head, 0, 3) === "ID3" || (head.length >= 2 && head[0] === 0xff && (head[1] & 0xe0) === 0xe0)) {
        detectedFormat = "MP3";
        detectedMime = "audio/mpeg";
        category = "audio";
    } else if (asciiAt(head, 0, 5) === "%PDF-") {
        detectedFormat = "PDF";
        detectedMime = "application/pdf";
        category = "document";
        const match = asciiAt(head, 0, Math.min(head.length, 16)).match(/%PDF-(\d+\.\d+)/);
        if (match) metadata.pdfVersion = match[1];
    } else if (
        startsWithBytes(head, [0x50, 0x4b, 0x03, 0x04]) ||
        startsWithBytes(head, [0x50, 0x4b, 0x05, 0x06]) ||
        startsWithBytes(head, [0x50, 0x4b, 0x07, 0x08])
    ) {
        detectedFormat = "ZIP";
        detectedMime = "application/zip";
        category = "archive";
    } else if (startsWithBytes(head, [0x1f, 0x8b, 0x08])) {
        detectedFormat = "GZIP";
        detectedMime = "application/gzip";
        category = "compressed";
    } else if (startsWithBytes(head, [0x28, 0xb5, 0x2f, 0xfd])) {
        detectedFormat = "ZSTD";
        detectedMime = "application/zstd";
        category = "compressed";
    } else if (startsWithBytes(head, [0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00])) {
        detectedFormat = "XZ";
        detectedMime = "application/x-xz";
        category = "compressed";
    } else if (startsWithBytes(head, [0x4d, 0x5a])) {
        detectedFormat = "PE/EXE";
        detectedMime = "application/vnd.microsoft.portable-executable";
        category = "executable";
    } else if (startsWithBytes(head, [0x7f, 0x45, 0x4c, 0x46])) {
        detectedFormat = "ELF";
        detectedMime = "application/x-elf";
        category = "executable";
    } else if (startsWithBytes(head, [0x00, 0x61, 0x73, 0x6d])) {
        detectedFormat = "WebAssembly";
        detectedMime = "application/wasm";
        category = "executable";
    } else {
        const textCheck = looksLikeText(head);
        encoding = textCheck.encoding;
        if (textCheck.isText) {
            category = "text";
            const sample = new TextDecoder("utf-8", { fatal: false }).decode(head).trimStart();
            if (sample.startsWith("<svg") || (sample.startsWith("<?xml") && sample.includes("<svg"))) {
                detectedFormat = "SVG";
                detectedMime = "image/svg+xml";
                category = "image";
            } else if (sample.startsWith("<?xml") || (sample.startsWith("<") && ext === "xml")) {
                detectedFormat = "XML";
                detectedMime = "application/xml";
                category = "document";
            } else if (/^<!doctype html/i.test(sample) || /^<html/i.test(sample)) {
                detectedFormat = "HTML";
                detectedMime = "text/html";
                category = "code";
            } else if ((sample.startsWith("{") || sample.startsWith("[")) && ext === "json") {
                detectedFormat = "JSON";
                detectedMime = "application/json";
                category = "code";
            } else if (expectedFromExt) {
                detectedFormat = expectedFromExt.format;
                detectedMime = expectedFromExt.mime;
                if (["md", "csv", "txt", "xml"].includes(ext)) category = "document";
                else if (["js", "mjs", "py", "java", "c", "cpp", "h", "cs", "rs", "go", "rb", "lua", "asm", "bf", "json", "html"].includes(ext)) {
                    category = "code";
                }
            } else {
                detectedFormat = "Plain Text";
                detectedMime = "text/plain";
                category = "document";
            }
        }
    }

    let extensionMismatch = false;
    let mismatchReason = null;
    if (expectedFromExt && head.length > 0) {
        const binaryMismatch = expectedFromExt.mime !== detectedMime &&
            !(category === "text" || category === "code" || category === "document") &&
            !(ext === "svg" && detectedFormat === "SVG") &&
            !(ext === "gz" && detectedFormat === "GZIP") &&
            !(ext === "exe" && detectedFormat === "PE/EXE") &&
            !(ext === "dll" && detectedFormat === "PE/EXE");

        const textExpectedButBinary =
            ["txt", "md", "csv", "json", "xml", "html", "svg", "js", "py", "c", "cpp", "java", "rs", "go", "rb", "lua"].includes(ext) &&
            encoding === "Binary";

        if (binaryMismatch || textExpectedButBinary) {
            extensionMismatch = true;
            mismatchReason = `Extension ".${ext}" typically denotes ${expectedFromExt.format} (${expectedFromExt.mime}), but file bytes match ${detectedFormat} (${detectedMime}).`;
        }
    }

    return {
        extension: ext ? ext.toUpperCase() : "NONE",
        rawExtension: ext,
        declaredMime: declaredMime || "application/octet-stream",
        detectedFormat,
        detectedMime,
        category,
        encoding,
        extensionMismatch,
        mismatchReason,
        metadata
    };
}

/**
 * Create a new immutable FileArtifact holding OriginalBytes separately from all derived outputs.
 * @param {File|Blob|Uint8Array} input
 * @param {{ name?: string, mime?: string, onHashProgress?: (done: number, total: number) => void }} [options]
 */
export async function createFileArtifact(input, options = {}) {
    const isFile = typeof File !== "undefined" && input instanceof File;
    const filename = options.name || (isFile ? input.name : "untitled.bin");
    const declaredMime = options.mime || (input instanceof Blob && input.type ? input.type : "application/octet-stream");
    const blob = toBlob(input, declaredMime);

    const [sha256, sniff] = await Promise.all([
        sha256Hex(blob, { onProgress: options.onHashProgress }),
        sniffFormat(blob, filename, declaredMime)
    ]);

    const id = crypto.randomUUID ? crypto.randomUUID() : `art_${Date.now()}_${Math.random().toString(16).slice(2)}`;

    return {
        id,
        createdAt: new Date().toISOString(),
        originalBytes: {
            blob,
            size: blob.size,
            filename,
            exportFilename: sanitizeExportFilename(filename),
            extension: sniff.extension,
            rawExtension: sniff.rawExtension,
            declaredMime,
            detectedFormat: sniff.detectedFormat,
            detectedMime: sniff.detectedMime,
            category: sniff.category,
            encoding: sniff.encoding,
            extensionMismatch: sniff.extensionMismatch,
            mismatchReason: sniff.mismatchReason,
            metadata: sniff.metadata,
            sha256
        },
        textualRepresentation: null,
        transformedPayload: null,
        encryptedPayload: null,
        reconstructedOutput: null,
        operations: []
    };
}

export function attachTextualRepresentation(artifact, payload) {
    return {
        ...artifact,
        textualRepresentation: {
            formatId: payload.formatId,
            formatName: payload.formatName,
            extension: payload.extension,
            text: payload.text ?? null,
            blob: payload.blob ?? null,
            size: payload.blob ? payload.blob.size : new TextEncoder().encode(payload.text || "").byteLength,
            lossless: payload.lossless !== false,
            executable: Boolean(payload.executable),
            createdAt: new Date().toISOString()
        },
        operations: [
            ...artifact.operations,
            { type: "represent", formatId: payload.formatId, timestamp: new Date().toISOString() }
        ]
    };
}

export function attachTransformedPayload(artifact, payload) {
    const blob = toBlob(payload.data, payload.mime || "application/octet-stream");
    const origSize = artifact.originalBytes.size;
    const savingsPercent = origSize > 0
        ? Number((((1 - blob.size / origSize) * 100)).toFixed(2))
        : 0;
    return {
        ...artifact,
        transformedPayload: {
            kind: payload.kind || "compression",
            algorithm: payload.algorithm,
            params: payload.params || {},
            blob,
            size: blob.size,
            savingsPercent,
            verifiedRoundtrip: Boolean(payload.verifiedRoundtrip),
            sha256: payload.sha256 || null,
            createdAt: new Date().toISOString()
        },
        operations: [
            ...artifact.operations,
            { type: payload.kind || "transform", algorithm: payload.algorithm, params: payload.params || {}, timestamp: new Date().toISOString() }
        ]
    };
}

export function attachEncryptedPayload(artifact, payload) {
    const blob = toBlob(payload.containerBlob || payload.containerBytes, "application/x-filelab");
    return {
        ...artifact,
        encryptedPayload: {
            blob,
            size: blob.size,
            fileId: payload.fileId,
            deviceKeyId: payload.deviceKeyId,
            hasRecoveryWrap: Boolean(payload.hasRecoveryWrap),
            algorithm: payload.algorithm || "AES-256-GCM",
            version: payload.version || 1,
            createdAt: new Date().toISOString()
        },
        operations: [
            ...artifact.operations,
            { type: "encrypt", algorithm: payload.algorithm || "AES-256-GCM", fileId: payload.fileId, timestamp: new Date().toISOString() }
        ]
    };
}

export async function attachReconstructedOutput(artifact, outputData, sourceLabel = "decode", options = {}) {
    const mime = options.mime || artifact.originalBytes.detectedMime || "application/octet-stream";
    const blob = toBlob(outputData, mime);

    let comparison;
    if (options.expectedSha256) {
        const reconstructedSha256 = await sha256Hex(blob);
        const expectedSize = options.expectedSize ?? blob.size;
        const hashMatch = reconstructedSha256.toLowerCase() === String(options.expectedSha256).toLowerCase();
        const sizeMatch = blob.size === expectedSize;
        comparison = {
            algorithm: "SHA-256",
            exactMatch: hashMatch && sizeMatch,
            hashMatch,
            sizeMatch,
            originalSize: expectedSize,
            reconstructedSize: blob.size,
            originalSha256: String(options.expectedSha256).toLowerCase(),
            reconstructedSha256,
            firstMismatch: null
        };
    } else {
        comparison = await compareIntegrity(artifact.originalBytes.blob, blob, {
            expectedSha256: artifact.originalBytes.sha256
        });
    }

    return {
        ...artifact,
        reconstructedOutput: {
            blob,
            size: blob.size,
            sha256: comparison.reconstructedSha256,
            matchesOriginal: comparison.exactMatch,
            verifiedAgainst: options.expectedSha256 ? "manifest" : "artifact-original",
            restoredFilename: options.restoredFilename || artifact.originalBytes.filename,
            restoredMime: mime,
            comparison,
            sourceLabel,
            createdAt: new Date().toISOString()
        },
        operations: [
            ...artifact.operations,
            {
                type: "reconstruct",
                sourceLabel,
                matchesOriginal: comparison.exactMatch,
                verifiedAgainst: options.expectedSha256 ? "manifest" : "artifact-original",
                timestamp: new Date().toISOString()
            }
        ]
    };
}

/**
 * Verify a decrypted (and optionally decompressed) .flab payload against its
 * authenticated manifest SHA-256/size and construct a clean FileArtifact with
 * original filename and MIME metadata restored.
 */
export async function finalizeDecryptedFlabPayload(openedContainer, payloadBlob, sourceArtifact = null) {
    const manifest = openedContainer?.manifest || {};
    const mime = manifest.mime || "application/octet-stream";
    const typedBlob = toBlob(payloadBlob, mime);
    const actualSha256 = await sha256Hex(typedBlob);

    if (manifest.original_sha256) {
        if (actualSha256.toLowerCase() !== manifest.original_sha256.toLowerCase()) {
            throw new IntegrityError(
                `Decrypted payload SHA-256 (${actualSha256}) does not match authenticated container manifest digest (${manifest.original_sha256})`,
                { expectedSha256: manifest.original_sha256, actualSha256 }
            );
        }
    }

    if (typeof manifest.original_size === "number" && typedBlob.size !== manifest.original_size) {
        throw new IntegrityError(
            `Decrypted payload size (${typedBlob.size} B) does not match authenticated manifest size (${manifest.original_size} B)`
        );
    }

    const restoredName = manifest.original_name || "decrypted.bin";
    const restoredArtifact = await createFileArtifact(typedBlob, {
        name: restoredName,
        mime
    });

    let updatedSourceArtifact = sourceArtifact;
    if (sourceArtifact) {
        updatedSourceArtifact = await attachReconstructedOutput(sourceArtifact, typedBlob, "decrypt:.flab", {
            expectedSha256: manifest.original_sha256 || actualSha256,
            expectedSize: typeof manifest.original_size === "number" ? manifest.original_size : typedBlob.size,
            restoredFilename: restoredName,
            mime
        });
    }

    return {
        restoredArtifact,
        updatedSourceArtifact,
        verifiedAgainstManifest: Boolean(manifest.original_sha256),
        sha256: actualSha256,
        filename: restoredName,
        mime
    };
}
