/**
 * FILELAB Compression Engine — Multi-File ZIP Archive Adapter
 * Supports directory hierarchies, MIME/filename metadata preservation, and extraction.
 */
import { zipSync, unzipSync } from "../../../vendor/codecs/fflate/esm/browser.js";
import { toUint8Array, ValidationError } from "../../core/validation.js";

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

    /**
     * Compress either a single binary input or an array of { path, data, mime? } entries.
     */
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
     */
    async decompress(input, options = {}) {
        const bytes = await toUint8Array(input);
        if (bytes.length === 0) throw new ValidationError("Cannot extract empty ZIP archive");
        const unpacked = unzipSync(bytes);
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
        const unpacked = unzipSync(bytes);
        return Object.entries(unpacked).map(([path, data]) => ({
            path,
            size: data.byteLength,
            isDirectory: path.endsWith("/")
        }));
    }
};
