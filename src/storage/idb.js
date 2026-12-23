/**
 * FILELAB IndexedDB Storage Layer
 * Manages projects, metadata, non-extractable CryptoKeys, settings, pipelines, and fallback blobs.
 */

const DB_NAME = "filelab_local_db";
const DB_VERSION = 1;
const STORES = ["projects", "metadata", "keys", "settings", "pipelines", "blobs"];

let dbPromise = null;

export function openDatabase() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
            const db = req.result;
            for (const store of STORES) {
                if (!db.objectStoreNames.contains(store)) {
                    const keyPath = store === "settings" ? "key" : "id";
                    db.createObjectStore(store, { keyPath });
                }
            }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => {
            dbPromise = null;
            reject(req.error || new Error("Failed to open IndexedDB"));
        };
    });
    return dbPromise;
}

function runTx(storeName, mode, fn) {
    return openDatabase().then((db) => new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, mode);
        const store = tx.objectStore(storeName);
        let result;
        try {
            result = fn(store);
        } catch (err) {
            reject(err);
            return;
        }
        tx.oncomplete = () => resolve(result instanceof IDBRequest ? result.result : result);
        tx.onerror = () => reject(tx.error || new Error(`IndexedDB transaction failed on ${storeName}`));
        tx.onabort = () => reject(tx.error || new Error(`IndexedDB transaction aborted on ${storeName}`));
    }));
}

export async function idbGet(storeName, key) {
    return runTx(storeName, "readonly", (store) => store.get(key));
}

export async function idbPut(storeName, value) {
    return runTx(storeName, "readwrite", (store) => store.put(value));
}

export async function idbDelete(storeName, key) {
    return runTx(storeName, "readwrite", (store) => store.delete(key));
}

export async function idbClear(storeName) {
    return runTx(storeName, "readwrite", (store) => store.clear());
}

export async function idbGetAll(storeName) {
    return runTx(storeName, "readonly", (store) => store.getAll());
}

export async function clearWorkspaceStores() {
    await Promise.all([
        idbClear("projects"),
        idbClear("metadata"),
        idbClear("blobs")
    ]);
}

export async function clearAllKeys() {
    await idbClear("keys");
}
