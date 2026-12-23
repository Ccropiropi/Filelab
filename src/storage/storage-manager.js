/**
 * FILELAB Unified Local Storage & Privacy Manager
 * Coordinates Temporary vs. Persistent modes, quota estimation, and workspace/key wipe.
 */
import { clearAllKeys, clearWorkspaceStores, idbGet, idbGetAll, idbPut } from "./idb.js";
import { isOpfsSupported, opfsClearSubdir } from "./opfs.js";

const MODE_KEY = "workspace_mode";

export async function getWorkspaceMode() {
    const rec = await idbGet("settings", MODE_KEY);
    return rec?.value === "persistent" ? "persistent" : "temporary";
}

export async function setWorkspaceMode(mode) {
    const normalized = mode === "persistent" ? "persistent" : "temporary";
    await idbPut("settings", { key: MODE_KEY, value: normalized, updatedAt: Date.now() });
    return normalized;
}

export async function getStorageStats() {
    let usage = 0;
    let quota = 0;
    let percentUsed = 0;
    let persisted = false;

    if (navigator.storage?.estimate) {
        const est = await navigator.storage.estimate();
        usage = est.usage || 0;
        quota = est.quota || 0;
        percentUsed = quota > 0 ? Number(((usage / quota) * 100).toFixed(2)) : 0;
    }
    if (navigator.storage?.persisted) {
        try {
            persisted = await navigator.storage.persisted();
        } catch {}
    }

    const keys = await idbGetAll("keys");
    const projects = await idbGetAll("projects");
    const pipelines = await idbGetAll("pipelines");

    return {
        usageBytes: usage,
        quotaBytes: quota,
        percentUsed,
        quotaWarning: percentUsed >= 80,
        persisted,
        opfsSupported: isOpfsSupported(),
        storedKeyCount: keys.length,
        savedProjectCount: projects.length,
        savedPipelineCount: pipelines.length
    };
}

export async function clearWorkspaceData() {
    await clearWorkspaceStores();
    await opfsClearSubdir("temp");
    await opfsClearSubdir("persistent");
}

export async function deleteStoredKeys() {
    await clearAllKeys();
}
