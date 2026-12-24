/**
 * FILELAB Origin Private File System (OPFS) Layer
 * Stores large temporary and persistent binary payloads off JS heap,
 * including incremental writable stream sinks for chunked cryptography.
 */
import { idbDelete, idbGet, idbPut, idbClear } from "./idb.js";

const ROOT_FOLDER = "filelab_workspace";

export function isOpfsSupported() {
    return typeof navigator !== "undefined" &&
        navigator.storage &&
        typeof navigator.storage.getDirectory === "function";
}

async function getFolder(subdir = "temp") {
    const root = await navigator.storage.getDirectory();
    const appDir = await root.getDirectoryHandle(ROOT_FOLDER, { create: true });
    return appDir.getDirectoryHandle(subdir, { create: true });
}

export async function opfsWriteBlob(name, blobOrBytes, subdir = "temp") {
    const safeName = name.replace(/[^a-zA-Z0-9._-]/g, "_");
    if (!isOpfsSupported()) {
        const blob = blobOrBytes instanceof Blob ? blobOrBytes : new Blob([blobOrBytes]);
        await idbPut("blobs", { id: `${subdir}/${safeName}`, blob, updatedAt: Date.now() });
        return { backend: "idb", path: `${subdir}/${safeName}`, size: blob.size };
    }
    const dir = await getFolder(subdir);
    const handle = await dir.getFileHandle(safeName, { create: true });
    const writable = await handle.createWritable();
    try {
        if (blobOrBytes instanceof Blob) {
            await blobOrBytes.stream().pipeTo(writable);
        } else {
            await writable.write(blobOrBytes);
            await writable.close();
        }
    } catch (err) {
        try { await writable.abort(); } catch {}
        throw err;
    }
    const file = await handle.getFile();
    return { backend: "opfs", path: `${subdir}/${safeName}`, size: file.size };
}

export async function opfsReadFile(name, subdir = "temp") {
    const safeName = name.replace(/[^a-zA-Z0-9._-]/g, "_");
    if (!isOpfsSupported()) {
        const rec = await idbGet("blobs", `${subdir}/${safeName}`);
        return rec ? rec.blob : null;
    }
    try {
        const dir = await getFolder(subdir);
        const handle = await dir.getFileHandle(safeName, { create: false });
        return await handle.getFile();
    } catch {
        return null;
    }
}

export async function opfsDeleteFile(name, subdir = "temp") {
    const safeName = name.replace(/[^a-zA-Z0-9._-]/g, "_");
    if (!isOpfsSupported()) {
        await idbDelete("blobs", `${subdir}/${safeName}`);
        return;
    }
    try {
        const dir = await getFolder(subdir);
        await dir.removeEntry(safeName);
    } catch {}
}

export async function opfsClearSubdir(subdir = "temp") {
    if (!isOpfsSupported()) {
        await idbClear("blobs");
        return;
    }
    try {
        const root = await navigator.storage.getDirectory();
        const appDir = await root.getDirectoryHandle(ROOT_FOLDER, { create: false });
        await appDir.removeEntry(subdir, { recursive: true });
    } catch {}
}

/**
 * Create an incremental writable sink backed by OPFS when supported,
 * falling back cleanly to Blob parts if OPFS or createWritable is unavailable.
 * @param {string} [prefix]
 * @param {string} [subdir]
 */
export async function opfsCreateTempStream(prefix = "stream", subdir = "temp") {
    const safePrefix = prefix.replace(/[^a-zA-Z0-9._-]/g, "_");
    const uniqueName = `${safePrefix}_${Date.now()}_${Math.random().toString(16).slice(2, 10)}.bin`;

    if (isOpfsSupported()) {
        try {
            const dir = await getFolder(subdir);
            const handle = await dir.getFileHandle(uniqueName, { create: true });
            if (typeof handle.createWritable === "function") {
                const writable = await handle.createWritable();
                let closed = false;
                return {
                    backend: "opfs",
                    name: uniqueName,
                    async write(chunk) {
                        const data = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk);
                        await writable.write(data);
                    },
                    async closeAndGetFile() {
                        if (!closed) {
                            await writable.close();
                            closed = true;
                        }
                        return handle.getFile();
                    },
                    async abortAndCleanup() {
                        try {
                            if (!closed) await writable.abort();
                        } catch {}
                        closed = true;
                        try { await dir.removeEntry(uniqueName); } catch {}
                    },
                    async cleanup() {
                        try { await dir.removeEntry(uniqueName); } catch {}
                    }
                };
            }
        } catch {
            // Fall through to Blob-parts fallback
        }
    }

    const fallbackParts = [];
    let aborted = false;
    return {
        backend: "blob-fallback",
        name: uniqueName,
        async write(chunk) {
            if (aborted) return;
            const copy = chunk instanceof Uint8Array ? chunk.slice() : new Uint8Array(chunk);
            fallbackParts.push(copy);
        },
        async closeAndGetFile() {
            const blob = new Blob(fallbackParts, { type: "application/octet-stream" });
            fallbackParts.length = 0;
            return blob;
        },
        async abortAndCleanup() {
            aborted = true;
            fallbackParts.length = 0;
        },
        async cleanup() {
            fallbackParts.length = 0;
        }
    };
}
