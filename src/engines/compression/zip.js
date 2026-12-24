/**
 * FILELAB Compression Engine — Multi-File ZIP Archive Adapter
 * Enforces central-directory & cumulative decompression byte limits before allocation.
 */
import { zipSync, unzipSync } from "../../../vendor/codecs/fflate/esm/browser.js";
import { resolveMaxDecompressedBytes, toUint8Array, ValidationError } from "../../core/validation.js";

function normalizeArchivePath(rawPath, includeDirectories = true) {
    const cleaned = String(rawPath || "file.bin")
        .replace(/\\/g, "/")
        .replace(/^\/+/, "")
        .split("/")
        .filter((seg) => seg && seg !== "." && seg !== "..")
        .join("/");
    if (!cleaned) return "file.bin";
    return includeDirectories ? cleaned : cleaned.split("/").pop();
}

export const zipAdapter = {
    id: "zip",
    name: "ZIP Archive",
    extension: "zip",
    mime: "application/zip",
    levelRange: { min: 0, max: 9, default: 6 },
    supportsMultiFile: true,

    async compress(input, options = {}) {
        const level = Math.max(0, Math.min(9, Number(options.level ?? 6)));
        const includeDirs = options.includeDirectories !== false;
        const filesMap = {};

        if (Array.isArray(input)) {
            if (input.length === 0) {
                return zipSync({}, { level });
            }
            for (const entry of input) {
                const entryPath = normalizeArchivePath(entry.path || entry.filename || "file.bin", includeDirs);
                filesMap[entryPath] = [await toUint8Array(entry.data), { level }];
            }
            if (options.includeManifest) {
                const meta = input.map((e) => ({
                    path: normalizeArchivePath(e.path || e.filename, includeDirs),
                    originalName: e.filename || e.path,
                    mime: e.mime || "application/octet-stream"
                }));
                filesMap[".filelab-meta.json"] = [
                    new TextEncoder().encode(JSON.stringify({ entries: meta }, null, 2)),
                    { level }
                ];
            }
        } else {
            const filename = normalizeArchivePath(options.filename || "file.bin", includeDirs);
            filesMap[filename] = [await toUint8Array(input), { level }];
        }

        return zipSync(filesMap, { level });
    },

    /**
     * Decompress a single-entry ZIP to Uint8Array, or return entries map when returnEntries: true.
     * Pre-validates declared entry sizes against maxOutputBytes BEFORE inflating buffers.
     */
    async decompress(input, options = {}) {
        const bytes = await toUint8Array(input);
        if (bytes.length === 0) throw new ValidationError("Cannot extract empty ZIP archive");

        const maxOutputBytes = resolveMaxDecompressedBytes(options);
        const maxEntries = Number(options.maxEntries ?? 10_000);
        let entryCount = 0;
        let declaredTotal = 0;

        const unpacked = unzipSync(bytes, {
            filter: (info) => {
                entryCount++;
                if (entryCount > maxEntries) {
                    throw new ValidationError(`ZIP archive exceeds maximum entry count (${maxEntries})`);
                }
                const sz = Number(info.originalSize || 0);
                declaredTotal += sz;
                if (sz > maxOutputBytes || declaredTotal > maxOutputBytes) {
                    throw new ValidationError(
                        `ZIP archive uncompressed size exceeds safety limit (${maxOutputBytes} bytes)`
                    );
                }
                return true;
            }
        });

        let actualTotal = 0;
        for (const v of Object.values(unpacked)) {
            actualTotal += v.byteLength;
            if (actualTotal > maxOutputBytes) {
                throw new ValidationError(
                    `ZIP archive actual extracted bytes exceed safety limit (${maxOutputBytes} bytes)`
                );
            }
        }

        if (options.returnEntries) {
            return unpacked;
        }
        const names = Object.keys(unpacked).filter((k) => !k.endsWith("/") && k !== ".filelab-meta.json");
        if (names.length === 0) return new Uint8Array(0);
        if (options.entryPath && unpacked[options.entryPath]) {
            return unpacked[options.entryPath];
        }
        if (names.length === 1) {
            return unpacked[names[0]];
        }
        throw new ValidationError(
            `ZIP contains ${names.length} entries (${names.join(", ")}); specify entryPath or returnEntries: true`
        );
    },

    async listEntries(input) {
        const bytes = await toUint8Array(input);
        const entries = [];
        unzipSync(bytes, {
            filter: (info) => {
                entries.push({
                    path: info.name,
                    size: info.originalSize,
                    compressedSize: info.size,
                    isDirectory: info.name.endsWith("/")
                });
                return false; // Inspect central directory only without inflating payloads
            }
        });
        return entries;
    }
};
