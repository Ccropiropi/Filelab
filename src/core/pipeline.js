/**
 * FILELAB Reversible Transformation Pipeline & Preset Engine
 * Chains compression, AES-256-GCM .flab encryption, encodings, and language wrappers.
 * Records parameters and reverse instructions WITHOUT ever storing secret keys.
 */
import { representationRegistry } from "../engines/encoding/registry.js";
import "../engines/languages/index.js";
import { compressionRegistry } from "../engines/compression/compression-registry.js";
import { createEncryptedFlabContainer, openFlabContainer } from "./container.js";
import { sha256Hex } from "../engines/integrity/sha256.js";
import { idbDelete, idbGetAll, idbPut } from "../storage/idb.js";
import { toBlob, toUint8Array, ValidationError } from "./validation.js";

function sanitizeStepParams(step) {
    const clean = { ...(step.params || {}) };
    // Never store raw secret keys or ephemeral key objects in saved presets
    delete clean.recoveryKey;
    delete clean.deviceKeyRecord;
    delete clean.secret;
    return clean;
}

export function buildReverseRecipe(steps) {
    const rev = [];
    for (let i = steps.length - 1; i >= 0; i--) {
        const s = steps[i];
        if (s.kind === "compress") {
            rev.push({ kind: "decompress", id: s.id, params: sanitizeStepParams(s) });
        } else if (s.kind === "encrypt") {
            rev.push({ kind: "decrypt", id: "flab-aes-gcm", params: { requiresKey: true } });
        } else if (s.kind === "represent") {
            rev.push({ kind: "decode", id: s.id, params: sanitizeStepParams(s) });
        }
    }
    return rev;
}

/**
 * Execute a forward sequence of steps starting from an original Blob/Uint8Array.
 * Returns final output plus typed intermediate records and reverse instructions.
 * @param {Blob|Uint8Array} input
 * @param {Array<{ kind: "compress"|"encrypt"|"represent", id?: string, params?: object }>} steps
 * @param {{ filename?: string, mime?: string, extension?: string, recoveryKey?: string, deviceKeyRecord?: object }} [context]
 */
export async function executePipeline(input, steps, context = {}) {
    if (!Array.isArray(steps) || steps.length === 0) {
        throw new ValidationError("Pipeline requires at least one transformation step");
    }

    let currentData = toBlob(input, context.mime || "application/octet-stream");
    let currentKind = "binary";
    const originalSha256 = await sha256Hex(currentData);
    const trace = [];
    let lastCompression = null;
    let lastRepresentation = null;

    for (let i = 0; i < steps.length; i++) {
        const step = steps[i];
        const params = step.params || {};

        if (step.kind === "compress") {
            if (currentKind === "text") {
                currentData = new Blob([new TextEncoder().encode(currentData)]);
            }
            const adapter = compressionRegistry.get(step.id);
            const compressed = await adapter.compress(currentData, {
                ...params,
                filename: context.filename
            });
            currentData = new Blob([compressed], { type: adapter.mime });
            currentKind = "binary";
            lastCompression = step.id;
            trace.push({
                step: i + 1,
                kind: "compress",
                id: step.id,
                outputSize: currentData.size
            });
        } else if (step.kind === "encrypt") {
            const payloadBytes = currentKind === "text"
                ? new TextEncoder().encode(currentData)
                : currentData;
            const packed = await createEncryptedFlabContainer({
                payloadBytes,
                originalName: context.filename || "pipeline.bin",
                mime: context.mime || "application/octet-stream",
                extension: context.extension || "",
                originalSize: context.originalSize ?? (payloadBytes instanceof Blob ? payloadBytes.size : payloadBytes.byteLength),
                originalSha256,
                compression: lastCompression,
                representation: lastRepresentation,
                recoveryKey: params.recoveryKey || context.recoveryKey || null,
                deviceKeyRecord: params.deviceKeyRecord || context.deviceKeyRecord || null,
                pbkdf2Iterations: params.pbkdf2Iterations
            });
            currentData = packed.containerBlob;
            currentKind = "binary";
            trace.push({
                step: i + 1,
                kind: "encrypt",
                id: "flab-aes-gcm",
                fileId: packed.fileId,
                deviceKeyId: packed.deviceKeyId,
                outputSize: currentData.size
            });
        } else if (step.kind === "represent") {
            const adapter = representationRegistry.get(step.id);
            const binInput = currentKind === "text"
                ? new TextEncoder().encode(currentData)
                : currentData;
            const text = await adapter.encode(binInput, {
                ...params,
                filename: context.filename
            });
            currentData = text;
            currentKind = "text";
            lastRepresentation = step.id;
            trace.push({
                step: i + 1,
                kind: "represent",
                id: step.id,
                outputSize: new TextEncoder().encode(text).byteLength
            });
        } else {
            throw new ValidationError(`Unknown pipeline step kind "${step.kind}"`);
        }
    }

    return {
        output: currentData,
        outputKind: currentKind,
        originalSha256,
        trace,
        reverseRecipe: buildReverseRecipe(steps)
    };
}

/**
 * Reverse a pipeline output back to original bytes using the recorded reverse recipe.
 */
export async function reversePipeline(outputData, reverseRecipe, options = {}) {
    let current = outputData;
    for (const step of reverseRecipe) {
        if (step.kind === "decode") {
            const adapter = representationRegistry.get(step.id);
            let text;
            if (typeof current === "string") {
                text = current;
            } else if (current instanceof Blob) {
                text = await current.text();
            } else if (current instanceof Uint8Array || current instanceof ArrayBuffer) {
                text = new TextDecoder("utf-8", { fatal: true }).decode(current);
            } else {
                text = String(current);
            }
            current = await adapter.decode(text, step.params || {});
        } else if (step.kind === "decrypt") {
            const bytes = await toUint8Array(current);
            const opened = await openFlabContainer(bytes, {
                recoveryKey: options.recoveryKey || null
            });
            current = opened.payloadBlob;
        } else if (step.kind === "decompress") {
            const adapter = compressionRegistry.get(step.id);
            current = await adapter.decompress(current, step.params || {});
        } else {
            throw new ValidationError(`Unknown reverse step kind "${step.kind}"`);
        }
    }

    const blob = toBlob(current);
    const reconstructedSha256 = await sha256Hex(blob);
    return {
        blob,
        byteLength: blob.size,
        reconstructedSha256,
        matchesOriginal: options.expectedSha256
            ? reconstructedSha256 === options.expectedSha256
            : null
    };
}

/**
 * Save a reusable pipeline preset (sanitizing out any secret keys).
 */
export async function savePipelinePreset({ id, name, steps }) {
    if (!name || !name.trim()) throw new ValidationError("Preset name is required");
    const cleanSteps = steps.map((s) => ({
        kind: s.kind,
        id: s.id,
        params: sanitizeStepParams(s)
    }));
    const preset = {
        id: id || (crypto.randomUUID ? crypto.randomUUID() : `preset_${Date.now()}`),
        name: name.trim(),
        steps: cleanSteps,
        reverseRecipe: buildReverseRecipe(cleanSteps),
        updatedAt: new Date().toISOString()
    };
    await idbPut("pipelines", preset);
    return preset;
}

export async function listPipelinePresets() {
    const all = await idbGetAll("pipelines");
    return all.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
}

export async function deletePipelinePreset(id) {
    await idbDelete("pipelines", id);
}
