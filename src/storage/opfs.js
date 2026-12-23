/**
 * FILELAB Origin Private File System (OPFS) Layer
 * Stores large temporary and persistent binary payloads off JS heap.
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
