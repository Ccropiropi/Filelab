/**
 * FILELAB Modular Tool Panels
 * Implements dedicated UIs for Files, Converter, Binary Lab, Compression,
 * Encryption, Obfuscation, Pipeline Editor, Viewer, and Settings.
 */
import { appState } from "../app/state.js";
import { jobManager } from "../app/jobs.js";
import { navigateTo } from "../app/router.js";
import {
    attachEncryptedPayload,
    attachReconstructedOutput,
    attachTextualRepresentation,
    attachTransformedPayload,
    createFileArtifact,
    finalizeDecryptedFlabPayload
} from "../core/file-manager.js";
import { sanitizeExportFilename } from "../core/validation.js";
import { representationRegistry } from "../engines/encoding/registry.js";
import "../engines/languages/index.js";
import { compressionRegistry, compressWithStats, batchCompress } from "../engines/compression/compression-registry.js";
import {
    buildRecoverySheetText,
    createDeviceKeyRecord,
    generateRecoveryKey,
    getOrCreateActiveDeviceKey,
    listStoredDeviceKeys,
    probeWebAuthnSupport
} from "../engines/crypto/key-manager.js";
import {
    createEncryptedFlabContainer,
    createPlainFlabContainer,
    inspectFlabContainer,
    openFlabContainer,
    rotateContainerDeviceKey
} from "../core/container.js";
import { obfuscationRegistry } from "../engines/obfuscation/obfuscator-registry.js";
import "../engines/obfuscation/js-obfuscator.js";
import "../engines/obfuscation/python-ast.js";
import "../engines/obfuscation/cpp-obfuscator.js";
import "../engines/obfuscation/generic-obfuscator.js";
import {
    deletePipelinePreset,
    executePipeline,
    listPipelinePresets,
    reversePipeline,
    savePipelinePreset
} from "../core/pipeline.js";
import { createCodeViewer } from "../engines/viewers/code-viewer.js";
import { renderImageViewer } from "../engines/viewers/image-viewer.js";
import { renderVideoViewer } from "../engines/viewers/video-viewer.js";
import { renderAudioViewer } from "../engines/viewers/audio-viewer.js";
import { renderHexEditor } from "../engines/viewers/hex-editor.js";
import { renderDocumentViewer } from "../engines/viewers/document-viewer.js";
import { formatByteSize } from "../engines/viewers/inspector.js";
import {
    clearWorkspaceData,
    deleteStoredKeys,
    getStorageStats,
    setWorkspaceMode
} from "../storage/storage-manager.js";

export function downloadBlob(blobOrText, filename, mime = "application/octet-stream") {
    const blob = blobOrText instanceof Blob ? blobOrText : new Blob([blobOrText], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = sanitizeExportFilename(filename);
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function escapeHtml(s) {
    return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function requireActiveBanner() {
    return `<div class="panel-card"><div class="alert alert-info">No active file selected. Import a file or load a built-in sample in <strong>Files</strong>.</div></div>`;
}

export function renderFilesPanel(container, { importFiles, loadSample }) {
    const tabs = appState.state.tabs;
    const history = appState.state.history;
    container.innerHTML = `
        <div class="panel-card">
            <div class="controls-row" style="justify-content:space-between">
                <div>
                    <h2 style="margin:0">Files &amp; Workspace</h2>
                    <div class="muted">Import arbitrary files locally. Original bytes remain immutable across every operation.</div>
                </div>
                <div class="controls-row">
                    <button class="btn-primary" data-act="pick-files">Import Files</button>
                    <button data-act="sample-png">Sample PNG</button>
                    <button data-act="sample-py">Sample Python</button>
                    <button data-act="sample-spoof">Sample Spoofed .jpg (ZIP)</button>
                </div>
            </div>
            <div class="dropzone" data-role="dropzone">
                <strong>Drag &amp; Drop files here</strong> or click to browse (supports multiple files &amp; Unicode filenames)
                <input type="file" multiple data-role="file-input" style="display:none" />
            </div>
        </div>
        <div class="split-grid">
            <div class="panel-card">
                <h3 style="margin:0">Open Artifacts (${tabs.length})</h3>
                ${tabs.length === 0 ? `<div class="muted">Workspace is empty.</div>` : tabs.map((t) => `
                    <div class="pipeline-step">
                        <div>
                            <strong>${escapeHtml(t.originalBytes.filename)}</strong>
                            <div class="muted mono">${escapeHtml(t.originalBytes.detectedFormat)} · ${formatByteSize(t.originalBytes.size)}</div>
                        </div>
                        <div class="controls-row">
                            <button data-open-tab="${t.id}">Select</button>
                            <button data-view-tab="${t.id}">Inspect</button>
                        </div>
                    </div>
                `).join("")}
            </div>
            <div class="panel-card">
                <h3 style="margin:0">Operation History</h3>
                ${history.length === 0 ? `<div class="muted">No operations recorded yet.</div>` : history.slice(0, 12).map((h) => `
                    <div class="mono" style="font-size:12px"><span class="muted">[${h.timestamp}]</span> ${escapeHtml(h.message)}</div>
                `).join("")}
            </div>
        </div>
    `;

    const dz = container.querySelector('[data-role="dropzone"]');
    const fi = container.querySelector('[data-role="file-input"]');
    container.querySelector('[data-act="pick-files"]').onclick = () => fi.click();
    dz.onclick = () => fi.click();
    fi.onchange = (e) => { if (e.target.files?.length) importFiles(e.target.files); };
    dz.ondragover = (e) => { e.preventDefault(); dz.classList.add("dragover"); };
    dz.ondragleave = () => dz.classList.remove("dragover");
    dz.ondrop = (e) => {
        e.preventDefault();
        dz.classList.remove("dragover");
        if (e.dataTransfer?.files?.length) importFiles(e.dataTransfer.files);
    };

    container.querySelector('[data-act="sample-png"]').onclick = () => loadSample("png");
    container.querySelector('[data-act="sample-py"]').onclick = () => loadSample("python");
    container.querySelector('[data-act="sample-spoof"]').onclick = () => loadSample("spoof");
    container.querySelectorAll("[data-open-tab]").forEach((b) => {
        b.onclick = () => appState.selectTab(b.dataset.openTab);
    });
    container.querySelectorAll("[data-view-tab]").forEach((b) => {
        b.onclick = () => { appState.selectTab(b.dataset.viewTab); navigateTo("viewer"); };
    });
}

export function renderConverterPanel(container, artifact) {
    if (!artifact) {
        container.innerHTML = requireActiveBanner();
        return () => {};
    }

    const encodings = representationRegistry.list("encoding");
    const languages = representationRegistry.list("language");
    const currentFmt = artifact.textualRepresentation?.formatId || "python-bytes";

    container.innerHTML = `
        <div class="panel-card">
            <div class="controls-row" style="justify-content:space-between">
                <div>
                    <h2 style="margin:0">Representation &amp; Language Converter</h2>
                    <div class="muted">Convert immutable original bytes into encodings or non-executing language wrappers, then reconstruct &amp; verify SHA-256.</div>
                </div>
                <div class="controls-row">
                    <span class="badge badge-format">Lossless Mode</span>
                    <button data-act="undo" ${appState.canUndoActive() ? "" : "disabled"}>Undo</button>
                </div>
            </div>
            <div class="controls-row">
                <label>Target Format:
                    <select data-role="format-select">
                        <optgroup label="Binary / Text Encodings">
                            ${encodings.map((a) => `<option value="${a.id}" ${a.id === currentFmt ? "selected" : ""}>${escapeHtml(a.name)}</option>`).join("")}
                        </optgroup>
                        <optgroup label="Programming Languages (Non-Executing)">
                            ${languages.map((a) => `<option value="${a.id}" ${a.id === currentFmt ? "selected" : ""}>${escapeHtml(a.name)}${a.capabilities.conditional ? " (Conditional)" : ""}</option>`).join("")}
                        </optgroup>
                    </select>
                </label>
                <label>Variant / Mode:
                    <select data-role="mode-select">
                        <option value="">Default</option>
                        <option value="base64">Base64 Wrapper</option>
                        <option value="bytes">Raw Byte Literal / Array</option>
                        <option value="dump">Hex Dump (Offsets + ASCII)</option>
                        <option value="url">Base64 URL-Safe</option>
                        <option value="hex">Base32 Extended Hex</option>
                        <option value="rfc1924">Base85 RFC 1924</option>
                        <option value="gas">GAS Assembly (.byte)</option>
                    </select>
                </label>
                <button class="btn-primary" data-act="encode">Encode Original Bytes</button>
                <button data-act="decode">Decode &amp; Verify SHA-256</button>
                <button data-act="export-text" ${artifact.textualRepresentation ? "" : "disabled"}>Export Source / Text</button>
                <button data-act="export-reconstructed" ${artifact.reconstructedOutput ? "" : "disabled"}>Export Reconstructed File</button>
            </div>
            <div data-role="status-area"></div>
        </div>
        <div class="panel-card">
            <h3 style="margin:0">Textual Representation Preview (Editable)</h3>
            <div data-role="editor-mount"></div>
        </div>
    `;

    const fmtSelect = container.querySelector('[data-role="format-select"]');
    const modeSelect = container.querySelector('[data-role="mode-select"]');
    const statusArea = container.querySelector('[data-role="status-area"]');
    const editorMount = container.querySelector('[data-role="editor-mount"]');

    let destroyed = false;
    const initialText = artifact.textualRepresentation?.text
        || (artifact.textualRepresentation?.blob ? "/* Loading large representation preview... */" : "// Click 'Encode Original Bytes' to generate representation.");

    const editor = createCodeViewer(editorMount, {
        code: initialText,
        language: currentFmt,
        darkTheme: appState.state.theme === "dark"
    });

    if (artifact.textualRepresentation?.blob && !artifact.textualRepresentation?.text) {
        artifact.textualRepresentation.blob.slice(0, 128 * 1024).text().then((preview) => {
            if (!destroyed) {
                editor.setValue(
                    preview + "\n\n/* Preview truncated at 128 KiB for large file; full Blob ready for export/decode */",
                    currentFmt
                );
            }
        }).catch(() => {});
    }

    const renderVerificationBadge = () => {
        const active = appState.getActiveArtifact() || artifact;
        const tr = active?.textualRepresentation;
        const rec = active?.reconstructedOutput;
        const blocks = [];
        if (tr) {
            blocks.push(
                `<div class="alert alert-info"><strong>Representation Ready:</strong> ${escapeHtml(tr.formatName)} (${formatByteSize(tr.size)}) · Executable: <strong>${tr.executable ? "Yes" : "No"}</strong></div>`
            );
        }
        if (rec) {
            blocks.push(rec.matchesOriginal
                ? `<div class="alert alert-success"><strong>SHA-256 Verified Exact Match</strong> — Original &amp; Reconstructed hashes identical: <span class="mono">${rec.sha256}</span></div>`
                : `<div class="alert alert-danger"><strong>SHA-256 Mismatch</strong> — First diff at offset ${rec.comparison?.firstMismatch?.offset ?? "?"}</div>`);
        }
        statusArea.innerHTML = blocks.join("");
    };
    renderVerificationBadge();

    container.querySelector('[data-act="undo"]').onclick = () => appState.undoActive();

    container.querySelector('[data-act="encode"]').onclick = async () => {
        const formatId = fmtSelect.value;
        const modeVal = modeSelect.value;
        const options = { filename: artifact.originalBytes.filename };
        if (modeVal === "url" || modeVal === "hex" || modeVal === "rfc1924") options.variant = modeVal;
        else if (modeVal === "gas") options.target = "gas";
        else if (modeVal) options.mode = modeVal;

        try {
            statusArea.innerHTML = `<div class="alert alert-info">Encoding in Web Worker...</div>`;
            const useBlob = artifact.originalBytes.size > 2 * 1024 * 1024;
            const job = jobManager.runWorker("/src/workers/codec-worker.js", "encode", {
                formatId,
                input: artifact.originalBytes.blob,
                options: { ...options, asBlob: useBlob }
            }, `Encode ${formatId}`);
            const res = await job.promise;
            const adapter = representationRegistry.get(formatId);
            const updated = attachTextualRepresentation(artifact, {
                formatId,
                formatName: adapter.name,
                extension: adapter.extensions[0] || "txt",
                text: res.encoded instanceof Blob ? null : res.encoded,
                blob: res.encoded instanceof Blob ? res.encoded : null,
                lossless: adapter.capabilities.lossless,
                executable: adapter.capabilities.executable
            });
            await appState.updateActiveArtifact(updated, `Encoded ${artifact.originalBytes.filename} as ${adapter.name}`);
        } catch (err) {
            if (!destroyed) {
                statusArea.innerHTML = `<div class="alert alert-danger">${escapeHtml(err.message)}</div>`;
            }
        }
    };

    container.querySelector('[data-act="decode"]').onclick = async () => {
        const formatId = fmtSelect.value;
        const active = appState.getActiveArtifact();
        const textOrBlob = active.textualRepresentation?.blob && editor.getValue().includes("Preview truncated")
            ? active.textualRepresentation.blob
            : editor.getValue();
        try {
            statusArea.innerHTML = `<div class="alert alert-info">Decoding &amp; verifying SHA-256...</div>`;
            const job = jobManager.runWorker("/src/workers/codec-worker.js", "decode", {
                formatId,
                text: textOrBlob,
                options: {}
            }, `Decode ${formatId}`);
            const res = await job.promise;
            const updated = await attachReconstructedOutput(active, res.blob, formatId);
            await appState.updateActiveArtifact(updated, `Reconstructed from ${formatId} (match: ${updated.reconstructedOutput.matchesOriginal})`);
        } catch (err) {
            statusArea.innerHTML = `<div class="alert alert-danger">Decode error: ${escapeHtml(err.message)}</div>`;
        }
    };

    container.querySelector('[data-act="export-text"]').onclick = () => {
        const active = appState.getActiveArtifact();
        const tr = active.textualRepresentation;
        if (!tr) return;
        downloadBlob(tr.blob || tr.text || editor.getValue(), `${active.originalBytes.exportFilename}.${tr.extension || "txt"}`, "text/plain");
    };

    container.querySelector('[data-act="export-reconstructed"]').onclick = () => {
        const active = appState.getActiveArtifact();
        if (!active.reconstructedOutput) return;
        downloadBlob(active.reconstructedOutput.blob, `restored_${active.originalBytes.exportFilename}`, active.originalBytes.detectedMime);
    };

    return () => {
        destroyed = true;
        editor.destroy();
    };
}

export function renderBinaryLabPanel(container, artifact) {
    if (!artifact) {
        container.innerHTML = requireActiveBanner();
        return () => {};
    }

    container.innerHTML = `
        <div class="panel-card">
            <div class="controls-row" style="justify-content:space-between">
                <div>
                    <h2 style="margin:0">Binary Lab &amp; Hex Editor</h2>
                    <div class="muted">Inspect raw offsets &amp; ASCII. Byte edits save to Transformed Payload while Original Bytes stay untouched.</div>
                </div>
                <div class="controls-row">
                    <button data-act="undo" ${appState.canUndoActive() ? "" : "disabled"}>Undo</button>
                    <button data-act="export-edited" ${artifact.transformedPayload ? "" : "disabled"}>Export Edited Bytes</button>
                </div>
            </div>
            <div data-role="hex-host"></div>
        </div>
    `;

    container.querySelector('[data-act="undo"]').onclick = () => appState.undoActive();
    container.querySelector('[data-act="export-edited"]').onclick = () => {
        if (artifact.transformedPayload) {
            downloadBlob(artifact.transformedPayload.blob, `edited_${artifact.originalBytes.exportFilename}`);
        }
    };

    const sourceBlob = artifact.transformedPayload?.kind === "hex-edit"
        ? artifact.transformedPayload.blob
        : artifact.originalBytes.blob;

    return renderHexEditor(container.querySelector('[data-role="hex-host"]'), sourceBlob, {
        onCommitEdits: async (editedBytes, count) => {
            const updated = attachTransformedPayload(artifact, {
                kind: "hex-edit",
                algorithm: "manual-byte-patch",
                params: { editedByteCount: count },
                data: editedBytes,
                mime: artifact.originalBytes.detectedMime
            });
            await appState.updateActiveArtifact(updated, `Patched ${count} byte(s) in Binary Lab`);
        }
    });
}

export function renderCompressionPanel(container, artifact) {
    const algs = compressionRegistry.list();
    const tabs = appState.state.tabs;

    container.innerHTML = `
        <div class="panel-card">
            <h2 style="margin:0">Compression Engine</h2>
            <div class="muted">Independent offline compression with level controls, directory-preserving ZIP, savings metrics, and pre-export decompression verification.</div>
            ${artifact ? `
                <div class="controls-row">
                    <label>Algorithm:
                        <select data-role="alg">
                            ${algs.map((a) => `<option value="${a.id}">${escapeHtml(a.name)} (.${a.extension})</option>`).join("")}
                        </select>
                    </label>
                    <label>Level: <input type="number" data-role="level" value="6" min="0" max="22" class="input-xs" /></label>
                    <label class="inline-check"><input type="checkbox" data-role="verify" checked /> Test decompression before export</label>
                    <button class="btn-primary" data-act="compress">Compress Active File</button>
                    <button data-act="decompress">Decompress Active File</button>
                    <button data-act="export-comp" ${artifact.transformedPayload ? "" : "disabled"}>Export Compressed</button>
                </div>
            ` : `<div class="alert alert-info">Import a file to compress individually, or batch-archive open tabs below.</div>`}
            <div data-role="comp-status"></div>
        </div>
        <div class="panel-card">
            <h3 style="margin:0">Batch Multi-File ZIP Archive (${tabs.length} open file(s))</h3>
            <div class="controls-row">
                <label class="inline-check"><input type="checkbox" data-role="keep-dirs" checked /> Preserve Directory Paths</label>
                <label class="inline-check"><input type="checkbox" data-role="zip-meta" checked /> Include MIME Metadata</label>
                <button data-act="batch-zip" ${tabs.length === 0 ? "disabled" : ""}>Create Verified Batch ZIP</button>
            </div>
            <div data-role="batch-status"></div>
        </div>
    `;

    const statusEl = container.querySelector('[data-role="comp-status"]');
    if (artifact?.transformedPayload?.kind === "compression") {
        const tp = artifact.transformedPayload;
        const warn = tp.savingsPercent < 0
            ? `<div class="alert alert-warning">Payload expanded (${tp.savingsPercent}% savings) — input may already be compressed or high-entropy.</div>`
            : "";
        statusEl.innerHTML = `
            ${warn}
            <div class="alert alert-success">
                <strong>${escapeHtml(tp.algorithm.toUpperCase())}</strong>: ${formatByteSize(artifact.originalBytes.size)} → ${formatByteSize(tp.size)}
                | <strong>Savings: ${tp.savingsPercent}%</strong> | Pre-export roundtrip check: ${tp.verifiedRoundtrip ? "PASSED (SHA-256 identical)" : "Skipped"}
            </div>
        `;
    }

    if (artifact) {
        container.querySelector('[data-act="compress"]').onclick = async () => {
            const alg = container.querySelector('[data-role="alg"]').value;
            const level = Number(container.querySelector('[data-role="level"]').value);
            const verifyBeforeExport = container.querySelector('[data-role="verify"]').checked;
            try {
                statusEl.innerHTML = `<div class="alert alert-info">Compressing with ${alg}...</div>`;
                const job = jobManager.runWorker("/src/workers/compression-worker.js", "compress", {
                    algorithm: alg,
                    input: artifact.originalBytes.blob,
                    options: { level, filename: artifact.originalBytes.filename, verifyBeforeExport }
                }, `Compress (${alg})`);
                const res = await job.promise;
                const updated = attachTransformedPayload(artifact, {
                    kind: "compression",
                    algorithm: alg,
                    params: { level },
                    data: res.blob,
                    mime: res.mime,
                    verifiedRoundtrip: res.verifiedRoundtrip,
                    sha256: res.compressedSha256
                });
                await appState.updateActiveArtifact(updated, `Compressed with ${alg} (savings: ${res.savingsPercent}%)`);
            } catch (err) {
                statusEl.innerHTML = `<div class="alert alert-danger">${escapeHtml(err.message)}</div>`;
            }
        };

        container.querySelector('[data-act="decompress"]').onclick = async () => {
            const alg = container.querySelector('[data-role="alg"]').value;
            const srcBlob = artifact.transformedPayload?.kind === "compression"
                ? artifact.transformedPayload.blob
                : artifact.originalBytes.blob;
            try {
                statusEl.innerHTML = `<div class="alert alert-info">Decompressing (${alg})...</div>`;
                const job = jobManager.runWorker("/src/workers/compression-worker.js", "decompress", {
                    algorithm: alg,
                    input: srcBlob,
                    options: {}
                }, `Decompress (${alg})`);
                const res = await job.promise;
                const updated = await attachReconstructedOutput(artifact, res.blob, `decompress:${alg}`);
                await appState.updateActiveArtifact(updated, `Decompressed via ${alg}`);
                downloadBlob(res.blob, `decompressed_${artifact.originalBytes.exportFilename}`);
            } catch (err) {
                statusEl.innerHTML = `<div class="alert alert-danger">${escapeHtml(err.message)}</div>`;
            }
        };

        container.querySelector('[data-act="export-comp"]').onclick = () => {
            const tp = artifact.transformedPayload;
            if (!tp) return;
            const adapter = compressionRegistry.get(tp.algorithm);
            downloadBlob(tp.blob, `${artifact.originalBytes.exportFilename}.${adapter.extension}`, adapter.mime);
        };
    }

    container.querySelector('[data-act="batch-zip"]').onclick = async () => {
        const batchStatus = container.querySelector('[data-role="batch-status"]');
        try {
            const includeDirectories = container.querySelector('[data-role="keep-dirs"]').checked;
            const includeManifest = container.querySelector('[data-role="zip-meta"]').checked;
            const items = tabs.map((t) => ({
                path: t.originalBytes.filename,
                filename: t.originalBytes.filename,
                mime: t.originalBytes.detectedMime,
                data: t.originalBytes.blob
            }));
            const res = await batchCompress(items, "zip", { includeDirectories, includeManifest, verifyBeforeExport: true });
            batchStatus.innerHTML = `<div class="alert alert-success">Created verified ZIP (${res.entryCount} entries, savings ${res.savingsPercent}%).</div>`;
            downloadBlob(res.archiveBytes, "filelab_batch.zip", "application/zip");
        } catch (err) {
            batchStatus.innerHTML = `<div class="alert alert-danger">${escapeHtml(err.message)}</div>`;
        }
    };
}

let sessionRecoveryInput = "";

export async function renderEncryptionPanel(container, artifact) {
    const deviceKeys = await listStoredDeviceKeys();
    const webauthn = await probeWebAuthnSupport();

    container.innerHTML = `
        <div class="panel-card">
            <h2 style="margin:0">Hybrid Key Management &amp; .flab Encryption</h2>
            <div class="muted">AES-256-GCM authenticated encryption with non-extractable Device Keys in IndexedDB, offline Recovery Keys, and per-file DEKs.</div>
            <div class="alert alert-warning">
                <strong>Browser Security Boundary:</strong> Non-extractable Web Crypto keys prevent direct JS export but remain bound to this browser profile (not hardware HSMs).
                WebAuthn available: <strong>${webauthn.available ? "Yes" : "No"}</strong> (Platform UVPA: ${webauthn.userVerifyingPlatformAuthenticator ? "Yes" : "No"}).
            </div>
            <div class="controls-row">
                <button data-act="new-device-key">Generate New Non-Extractable Device Key</button>
                <button data-act="gen-recovery">Generate Offline Recovery Key</button>
                <span class="badge">Stored Device Keys: ${deviceKeys.length}</span>
            </div>
            <div data-role="recovery-box"></div>
        </div>
        ${artifact ? `
        <div class="panel-card">
            <h3 style="margin:0">Active File: ${escapeHtml(artifact.originalBytes.filename)}</h3>
            <div class="controls-row">
                <input type="text" data-role="rec-input" value="${escapeHtml(sessionRecoveryInput)}" placeholder="Optional Recovery Key (FLAB-...)" style="min-width:300px" />
                <button class="btn-primary" data-act="encrypt-flab">Encrypt to .flab Container</button>
                <button data-act="export-flab" ${artifact.encryptedPayload ? "" : "disabled"}>Export .flab</button>
                <button data-act="export-plain-flab">Export Unencrypted .flab</button>
                <button data-act="decrypt-flab">Decrypt .flab (Active / Uploaded)</button>
                <button data-act="rotate-dek" ${artifact.encryptedPayload ? "" : "disabled"}>Rotate Device Key Wrap</button>
                <button data-act="inspect-flab">Inspect Outer .flab Header</button>
            </div>
            <div data-role="crypto-status"></div>
        </div>` : requireActiveBanner()}
    `;

    const recBox = container.querySelector('[data-role="recovery-box"]');
    let generatedRecovery = null;

    container.querySelector('[data-act="new-device-key"]').onclick = async () => {
        const rec = await createDeviceKeyRecord(`Device Key ${new Date().toLocaleTimeString()}`);
        await renderEncryptionPanel(container, appState.getActiveArtifact());
        const freshBox = container.querySelector('[data-role="recovery-box"]');
        if (freshBox) {
            freshBox.innerHTML = `<div class="alert alert-success">Created non-extractable Device Key <span class="mono">${rec.id}</span></div>`;
        }
    };

    container.querySelector('[data-act="gen-recovery"]').onclick = () => {
        generatedRecovery = generateRecoveryKey();
        sessionRecoveryInput = generatedRecovery.recoveryKey;
        const input = container.querySelector('[data-role="rec-input"]');
        if (input) input.value = generatedRecovery.recoveryKey;
        recBox.innerHTML = `
            <div class="alert alert-info">
                <strong>Recovery Key (NOT saved on disk):</strong> <span class="mono">${generatedRecovery.recoveryKey}</span>
                <button data-act="dl-rec" style="margin-left:8px">Download .flabkey Sheet</button>
            </div>
        `;
        recBox.querySelector('[data-act="dl-rec"]').onclick = async () => {
            const dev = await getOrCreateActiveDeviceKey();
            downloadBlob(buildRecoverySheetText(generatedRecovery.recoveryKey, { deviceKeyId: dev.id }), "filelab-recovery.flabkey", "text/plain");
        };
    };

    if (!artifact) return;
    const statusEl = container.querySelector('[data-role="crypto-status"]');
    const recInput = container.querySelector('[data-role="rec-input"]');
    recInput.oninput = () => { sessionRecoveryInput = recInput.value; };

    const persistentStatusBlocks = [];
    if (artifact.encryptedPayload) {
        const ep = artifact.encryptedPayload;
        persistentStatusBlocks.push(
            `<div class="alert alert-success"><strong>Encrypted .flab Ready</strong> (${formatByteSize(ep.size)}) · File ID: <span class="mono">${escapeHtml(ep.fileId)}</span> · Recovery Wrap: <strong>${ep.hasRecoveryWrap ? "Enabled" : "Disabled"}</strong>. Sensitive filename &amp; metadata encrypted.</div>`
        );
    }
    if (artifact.reconstructedOutput?.sourceLabel === "decrypt:.flab") {
        const ro = artifact.reconstructedOutput;
        const scopeLabel = ro.verifiedAgainst === "manifest" ? "Container Manifest" : "Original Artifact";
        persistentStatusBlocks.push(
            `<div class="alert ${ro.matchesOriginal ? "alert-success" : "alert-danger"}"><strong>Decrypted .flab Payload (${escapeHtml(ro.restoredFilename || "restored")})</strong> (${formatByteSize(ro.size)}) · MIME: <span class="mono">${escapeHtml(ro.restoredMime || "application/octet-stream")}</span> · SHA-256: <span class="mono">${escapeHtml(ro.sha256)}</span> · Matches ${scopeLabel}: <strong>${ro.matchesOriginal}</strong></div>`
        );
    }
    statusEl.innerHTML = persistentStatusBlocks.join("");

    container.querySelector('[data-act="encrypt-flab"]').onclick = async () => {
        try {
            statusEl.innerHTML = `<div class="alert alert-info">Generating DEK &amp; encrypting .flab container...</div>`;
            const sourcePayload = artifact.transformedPayload?.kind === "compression"
                ? artifact.transformedPayload.blob
                : artifact.originalBytes.blob;
            const packed = await createEncryptedFlabContainer({
                payloadBytes: sourcePayload,
                originalName: artifact.originalBytes.filename,
                mime: artifact.originalBytes.detectedMime,
                extension: artifact.originalBytes.extension,
                originalSize: artifact.originalBytes.size,
                originalSha256: artifact.originalBytes.sha256,
                compression: artifact.transformedPayload?.kind === "compression" ? artifact.transformedPayload.algorithm : null,
                operations: artifact.operations,
                recoveryKey: recInput.value.trim() || null
            });
            const updated = attachEncryptedPayload(artifact, packed);
            await appState.updateActiveArtifact(updated, `Encrypted to .flab (fileId: ${packed.fileId})`);
        } catch (err) {
            statusEl.innerHTML = `<div class="alert alert-danger">${escapeHtml(err.message)}</div>`;
        }
    };

    container.querySelector('[data-act="export-flab"]').onclick = () => {
        const active = appState.getActiveArtifact();
        if (active?.encryptedPayload) {
            downloadBlob(active.encryptedPayload.blob, `${active.originalBytes.exportFilename}.flab`, "application/x-filelab");
        }
    };

    container.querySelector('[data-act="export-plain-flab"]').onclick = async () => {
        try {
            const active = appState.getActiveArtifact();
            const sourcePayload = active.transformedPayload?.kind === "compression"
                ? active.transformedPayload.blob
                : active.originalBytes.blob;
            const plain = await createPlainFlabContainer({
                payloadBytes: sourcePayload,
                originalName: active.originalBytes.filename,
                mime: active.originalBytes.detectedMime,
                compression: active.transformedPayload?.kind === "compression" ? active.transformedPayload.algorithm : null,
                representation: active.textualRepresentation?.formatId || null,
                originalSha256: active.originalBytes.sha256,
                operations: active.operations
            });
            downloadBlob(plain.containerBlob, `${active.originalBytes.exportFilename}.plain.flab`, "application/x-filelab");
            statusEl.innerHTML = `<div class="alert alert-info">Exported unencrypted portable .flab container (${formatByteSize(plain.containerBlob.size)}).</div>`;
        } catch (err) {
            statusEl.innerHTML = `<div class="alert alert-danger">${escapeHtml(err.message)}</div>`;
        }
    };

    container.querySelector('[data-act="decrypt-flab"]').onclick = async () => {
        try {
            const active = appState.getActiveArtifact();
            const isImportedContainer =
                !active.encryptedPayload &&
                (active.originalBytes.detectedFormat === "FLAB Container" || active.originalBytes.rawExtension === "flab");
            const targetBlob = active.encryptedPayload?.blob || active.originalBytes.blob;
            const opened = await openFlabContainer(targetBlob, { recoveryKey: recInput.value.trim() || null });
            let payloadBlob = opened.payloadBlob;
            if (opened.manifest?.compression && compressionRegistry.has(opened.manifest.compression)) {
                const decompressed = await compressionRegistry.get(opened.manifest.compression).decompress(payloadBlob);
                payloadBlob = new Blob([decompressed], { type: opened.manifest.mime || "application/octet-stream" });
            }

            const finalized = await finalizeDecryptedFlabPayload(opened, payloadBlob, active);
            await appState.updateActiveArtifact(
                finalized.updatedSourceArtifact,
                `Decrypted .flab container (${finalized.filename})`
            );

            // When an existing .flab was imported directly, also open the decrypted output as its own clean tab
            // with restored filename, MIME type, and sniffed format.
            if (isImportedContainer && finalized.restoredArtifact) {
                await appState.openArtifact(finalized.restoredArtifact);
            }

            downloadBlob(finalized.restoredArtifact.originalBytes.blob, finalized.filename, finalized.mime);
        } catch (err) {
            statusEl.innerHTML = `<div class="alert alert-danger"><strong>${escapeHtml(err.code || err.name)}:</strong> ${escapeHtml(err.message)}</div>`;
        }
    };

    container.querySelector('[data-act="rotate-dek"]').onclick = async () => {
        try {
            const active = appState.getActiveArtifact();
            if (!active.encryptedPayload) return;
            const newKey = await createDeviceKeyRecord(`Rotated Key ${new Date().toLocaleTimeString()}`);
            const rotatedBlob = await rotateContainerDeviceKey(active.encryptedPayload.blob, newKey, {
                recoveryKey: recInput.value.trim() || null
            });
            const updated = attachEncryptedPayload(active, {
                containerBytes: rotatedBlob,
                fileId: active.encryptedPayload.fileId,
                deviceKeyId: newKey.id,
                hasRecoveryWrap: active.encryptedPayload.hasRecoveryWrap
            });
            await appState.updateActiveArtifact(updated, `Rotated DEK wrapper to new Device Key ${newKey.id} (payload untouched)`);
        } catch (err) {
            statusEl.innerHTML = `<div class="alert alert-danger">${escapeHtml(err.message)}</div>`;
        }
    };

    container.querySelector('[data-act="inspect-flab"]').onclick = async () => {
        try {
            const active = appState.getActiveArtifact();
            const targetBlob = active.encryptedPayload?.blob || active.originalBytes.blob;
            const info = await inspectFlabContainer(targetBlob);
            statusEl.innerHTML = `<pre class="doc-text-view mono">${escapeHtml(JSON.stringify(info, null, 2))}</pre>`;
        } catch (err) {
            statusEl.innerHTML = `<div class="alert alert-danger">${escapeHtml(err.message)}</div>`;
        }
    };
}

export function renderObfuscationPanel(container, artifact) {
    const adapters = obfuscationRegistry.list();
    container.innerHTML = `
        <div class="panel-card">
            <h2 style="margin:0">Source Code Obfuscation Engine</h2>
            <div class="alert alert-warning">
                Obfuscation is NOT encryption and is not guaranteed reversible. Original source remains preserved separately. Transformations may break reflection, dynamic imports, serialization, or external APIs.
            </div>
            <div class="controls-row">
                <label>Language Plugin:
                    <select data-role="obf-lang">
                        ${adapters.map((a) => `<option value="${a.id}">${escapeHtml(a.name)}</option>`).join("")}
                    </select>
                </label>
                <label>Mode:
                    <select data-role="obf-mode">
                        <option value="combined">Combined</option>
                        <option value="minify">Minify</option>
                        <option value="rename">Identifier Rename</option>
                        <option value="stringProtection">String Protection</option>
                        <option value="controlFlow">Control Flow</option>
                        <option value="deadCode">Dead Code Insertion</option>
                    </select>
                </label>
                <button class="btn-primary" data-act="run-obf">Obfuscate Source</button>
                <button data-act="load-active" ${artifact ? "" : "disabled"}>Load From Active File</button>
                <button data-act="export-obf">Export Obfuscated</button>
                <button data-act="export-map" disabled>Export Source Map</button>
            </div>
            <div data-role="obf-warnings"></div>
        </div>
        <div class="split-grid">
            <div class="panel-card"><h3 style="margin:0">Original Source (Preserved)</h3><div data-role="src-host"></div></div>
            <div class="panel-card"><h3 style="margin:0">Obfuscated Output</h3><div data-role="out-host"></div></div>
        </div>
    `;

    const sampleJs = `function verifyChecksum(dataBuffer, expectedHash) {\n  const label = "FILELAB_OK";\n  if (dataBuffer.length > 0) {\n    return label + ":" + expectedHash;\n  }\n  return "EMPTY";\n}\n`;
    const srcEditor = createCodeViewer(container.querySelector('[data-role="src-host"]'), {
        code: sampleJs,
        language: "javascript",
        darkTheme: appState.state.theme === "dark"
    });
    const outEditor = createCodeViewer(container.querySelector('[data-role="out-host"]'), {
        code: "// Obfuscated output preview",
        language: "javascript",
        readOnly: true,
        darkTheme: appState.state.theme === "dark"
    });

    let lastSourceMap = null;
    const warnHost = container.querySelector('[data-role="obf-warnings"]');
    const mapBtn = container.querySelector('[data-act="export-map"]');

    if (artifact) {
        container.querySelector('[data-act="load-active"]').onclick = async () => {
            const text = await artifact.originalBytes.blob.slice(0, 512 * 1024).text();
            const ext = artifact.originalBytes.rawExtension;
            const select = container.querySelector('[data-role="obf-lang"]');
            if (ext === "py") select.value = "obf-python";
            else if (["c", "cpp", "h", "hpp"].includes(ext)) select.value = "obf-cpp";
            else if (ext === "lua") select.value = "obf-lua";
            else select.value = "obf-javascript";
            srcEditor.setValue(text, ext);
        };
    }

    container.querySelector('[data-act="run-obf"]').onclick = async () => {
        const adapter = obfuscationRegistry.get(container.querySelector('[data-role="obf-lang"]').value);
        const mode = container.querySelector('[data-role="obf-mode"]').value;
        try {
            const res = await adapter.transform(srcEditor.getValue(), { mode, sourceMap: true });
            outEditor.setValue(res.obfuscatedCode, adapter.language);
            lastSourceMap = res.sourceMap;
            mapBtn.disabled = !lastSourceMap;
            warnHost.innerHTML = `
                <div class="alert alert-info">
                    Stats: ${res.stats.originalChars} chars → ${res.stats.outputChars} chars (${res.stats.sizeRatioPercent}%).
                    <ul style="margin:6px 0 0 18px">${res.warnings.map((w) => `<li>${escapeHtml(w)}</li>`).join("")}</ul>
                </div>
            `;
        } catch (err) {
            warnHost.innerHTML = `<div class="alert alert-danger">${escapeHtml(err.message)}</div>`;
        }
    };

    container.querySelector('[data-act="export-obf"]').onclick = () => {
        const adapter = obfuscationRegistry.get(container.querySelector('[data-role="obf-lang"]').value);
        downloadBlob(outEditor.getValue(), `obfuscated.${adapter.extensions[0] || "txt"}`, "text/plain");
    };
    mapBtn.onclick = () => {
        if (lastSourceMap) downloadBlob(lastSourceMap, "obfuscated.map.json", "application/json");
    };

    return () => { srcEditor.destroy(); outEditor.destroy(); };
}

export async function renderPipelinePanel(container, artifact) {
    const presets = await listPipelinePresets();
    let steps = [
        { kind: "compress", id: "zstd", params: { level: 3 } },
        { kind: "encrypt", id: "flab-aes-gcm", params: {} },
        { kind: "represent", id: "base64", params: {} },
        { kind: "represent", id: "python-bytes", params: { mode: "base64" } }
    ];
    let lastRun = null;

    container.innerHTML = `
        <div class="panel-card">
            <h2 style="margin:0">Transformation Pipeline Editor</h2>
            <div class="muted">Chain operations (Compress → Encrypt → Encode → Language Wrapper), save reusable presets (without secret keys), and reverse with SHA-256 verification.</div>
            <div class="controls-row">
                <select data-role="add-kind">
                    <option value="compress:zstd">Compress: Zstandard</option>
                    <option value="compress:gzip">Compress: GZIP</option>
                    <option value="compress:brotli">Compress: Brotli</option>
                    <option value="compress:xz">Compress: XZ</option>
                    <option value="encrypt:flab-aes-gcm">Encrypt: .flab AES-256-GCM</option>
                    <option value="represent:base64">Encode: Base64</option>
                    <option value="represent:hex">Encode: Hex</option>
                    <option value="represent:python-bytes">Language: Python Wrapper</option>
                    <option value="represent:javascript-uint8array">Language: JavaScript Wrapper</option>
                </select>
                <button data-act="add-step">+ Add Step</button>
                <input type="text" data-role="preset-name" placeholder="Preset name..." class="input-sm" />
                <button data-act="save-preset">Save Preset (No Secrets)</button>
                <input type="text" data-role="pipe-rec-key" placeholder="Optional Recovery Key (not saved)" />
                <button class="btn-primary" data-act="run-pipeline" ${artifact ? "" : "disabled"}>Run Pipeline</button>
                <button data-act="reverse-pipeline" disabled>Reverse &amp; Verify SHA-256</button>
            </div>
            <div class="split-grid">
                <div>
                    <h3 style="margin:0 0 8px">Active Pipeline Steps</h3>
                    <div data-role="step-list" style="display:flex;flex-direction:column;gap:6px"></div>
                </div>
                <div>
                    <h3 style="margin:0 0 8px">Saved Presets (${presets.length})</h3>
                    <div data-role="preset-list" style="display:flex;flex-direction:column;gap:6px"></div>
                </div>
            </div>
            <div data-role="pipe-output"></div>
        </div>
    `;

    const stepListEl = container.querySelector('[data-role="step-list"]');
    const presetListEl = container.querySelector('[data-role="preset-list"]');
    const outEl = container.querySelector('[data-role="pipe-output"]');
    const revBtn = container.querySelector('[data-act="reverse-pipeline"]');

    function renderSteps() {
        stepListEl.innerHTML = steps.map((s, idx) => `
            <div class="pipeline-step">
                <span><strong>${idx + 1}.</strong> ${escapeHtml(s.kind.toUpperCase())} → <span class="mono">${escapeHtml(s.id)}</span></span>
                <button data-rm-step="${idx}">Remove</button>
            </div>
        `).join("");
        stepListEl.querySelectorAll("[data-rm-step]").forEach((b) => {
            b.onclick = () => { steps.splice(Number(b.dataset.rmStep), 1); renderSteps(); };
        });
    }

    async function renderPresets() {
        const list = await listPipelinePresets();
        presetListEl.innerHTML = list.length === 0
            ? `<div class="muted">No saved presets yet.</div>`
            : list.map((p) => `
                <div class="pipeline-step">
                    <div>
                        <strong>${escapeHtml(p.name)}</strong>
                        <div class="muted mono">${p.steps.map((s) => s.id).join(" → ")}</div>
                    </div>
                    <div class="controls-row">
                        <button data-load-preset="${p.id}">Load</button>
                        <button data-del-preset="${p.id}">Delete</button>
                    </div>
                </div>
            `).join("");
        presetListEl.querySelectorAll("[data-load-preset]").forEach((b) => {
            b.onclick = () => {
                const found = list.find((x) => x.id === b.dataset.loadPreset);
                if (found) { steps = found.steps.map((s) => ({ ...s })); renderSteps(); }
            };
        });
        presetListEl.querySelectorAll("[data-del-preset]").forEach((b) => {
            b.onclick = async () => { await deletePipelinePreset(b.dataset.delPreset); renderPresets(); };
        });
    }

    renderSteps();
    await renderPresets();

    container.querySelector('[data-act="add-step"]').onclick = () => {
        const [kind, id] = container.querySelector('[data-role="add-kind"]').value.split(":");
        steps.push({ kind, id, params: {} });
        renderSteps();
    };

    container.querySelector('[data-act="save-preset"]').onclick = async () => {
        const name = container.querySelector('[data-role="preset-name"]').value.trim() || `Preset ${new Date().toLocaleTimeString()}`;
        await savePipelinePreset({ name, steps });
        await renderPresets();
    };

    container.querySelector('[data-act="run-pipeline"]').onclick = async () => {
        if (!artifact) return;
        try {
            outEl.innerHTML = `<div class="alert alert-info">Running pipeline...</div>`;
            const recKey = container.querySelector('[data-role="pipe-rec-key"]').value.trim() || null;
            lastRun = await executePipeline(artifact.originalBytes.blob, steps, {
                filename: artifact.originalBytes.filename,
                mime: artifact.originalBytes.detectedMime,
                extension: artifact.originalBytes.extension,
                originalSize: artifact.originalBytes.size,
                recoveryKey: recKey
            });
            revBtn.disabled = false;
            const previewText = lastRun.outputKind === "text"
                ? lastRun.output.slice(0, 2000)
                : `Binary Blob (${formatByteSize(lastRun.output.size)})`;
            outEl.innerHTML = `
                <div class="alert alert-success">Pipeline completed (${lastRun.trace.length} steps). Trace: ${lastRun.trace.map((t) => `${t.id} (${t.outputSize} B)`).join(" → ")}</div>
                <pre class="doc-text-view mono">${escapeHtml(previewText)}</pre>
            `;
        } catch (err) {
            outEl.innerHTML = `<div class="alert alert-danger">${escapeHtml(err.message)}</div>`;
        }
    };

    revBtn.onclick = async () => {
        if (!lastRun) return;
        try {
            const recKey = container.querySelector('[data-role="pipe-rec-key"]').value.trim() || null;
            const rev = await reversePipeline(lastRun.output, lastRun.reverseRecipe, {
                expectedSha256: lastRun.originalSha256,
                recoveryKey: recKey
            });
            outEl.innerHTML = rev.matchesOriginal
                ? `<div class="alert alert-success"><strong>Reverse Pipeline Verified!</strong> Reconstructed SHA-256 matches original: <span class="mono">${rev.reconstructedSha256}</span></div>`
                : `<div class="alert alert-danger">Reverse SHA-256 mismatch!</div>`;
        } catch (err) {
            outEl.innerHTML = `<div class="alert alert-danger">${escapeHtml(err.message)}</div>`;
        }
    };
}

export async function renderViewerPanel(container, artifact) {
    if (!artifact) {
        container.innerHTML = requireActiveBanner();
        return () => {};
    }

    const orig = artifact.originalBytes;
    const blob = orig.blob;
    const cat = orig.category;
    const defaultMode = cat === "image" ? "image"
        : cat === "video" ? "video"
        : cat === "audio" ? "audio"
        : cat === "document" ? "document"
        : cat === "code" ? "code"
        : "hex";

    container.innerHTML = `
        <div class="panel-card">
            <div class="controls-row" style="justify-content:space-between">
                <h2 style="margin:0">Integrated Viewer: ${escapeHtml(orig.filename)}</h2>
                <div class="controls-row">
                    <button data-vmode="auto">Auto (${escapeHtml(defaultMode)})</button>
                    <button data-vmode="hex">Hex View</button>
                    <button data-vmode="document">Text / Document</button>
                    <button data-vmode="code">Code Editor</button>
                </div>
            </div>
            <div data-role="viewer-host"></div>
        </div>
    `;

    const host = container.querySelector('[data-role="viewer-host"]');
    let activeCleanup = null;

    async function mountMode(mode) {
        if (activeCleanup) {
            try { activeCleanup(); } catch {}
            activeCleanup = null;
        }
        if (mode === "image") activeCleanup = renderImageViewer(host, blob, artifact);
        else if (mode === "video") activeCleanup = renderVideoViewer(host, blob, artifact);
        else if (mode === "audio") activeCleanup = renderAudioViewer(host, blob, artifact);
        else if (mode === "document") activeCleanup = await renderDocumentViewer(host, blob, artifact);
        else if (mode === "code") {
            const text = await blob.slice(0, 512 * 1024).text();
            const ed = createCodeViewer(host, {
                code: text,
                language: orig.rawExtension || "text",
                readOnly: true,
                darkTheme: appState.state.theme === "dark"
            });
            activeCleanup = () => ed.destroy();
        } else {
            activeCleanup = renderHexEditor(host, blob);
        }
    }

    container.querySelectorAll("[data-vmode]").forEach((btn) => {
        btn.onclick = () => mountMode(btn.dataset.vmode === "auto" ? defaultMode : btn.dataset.vmode);
    });

    await mountMode(defaultMode);
    return () => { if (activeCleanup) activeCleanup(); };
}

export async function renderSettingsPanel(container, { installPromptEvent, triggerPwaInstall }) {
    const stats = await getStorageStats();
    const swStatus = navigator.serviceWorker?.controller ? "Active & Controlling" : "Registered / Loading";
    let cachedCount = 0;
    let precacheSummary = "Checking...";
    if (typeof caches !== "undefined") {
        try {
            const names = (await caches.keys()).filter((k) => k.startsWith("filelab-offline-"));
            for (const n of names) {
                const cache = await caches.open(n);
                cachedCount += (await cache.keys()).length;
            }
            const statusResp = await caches.match("/__filelab_precache_status__");
            if (statusResp) {
                const st = await statusResp.json();
                precacheSummary = st.complete
                    ? `Complete (${st.requiredCached}/${st.requiredTotal} core, ${st.optionalCached}/${st.optionalTotal} optional)`
                    : `Incomplete (${st.requiredCached}/${st.requiredTotal} core)`;
            } else {
                precacheSummary = `${cachedCount} cached asset(s)`;
            }
        } catch {
            precacheSummary = `${cachedCount} cached asset(s)`;
        }
    }

    container.innerHTML = `
        <div class="panel-card">
            <h2 style="margin:0">Storage, Privacy &amp; Offline Settings</h2>
            <div class="controls-row">
                <label>Workspace Mode:
                    <select data-role="ws-mode">
                        <option value="temporary" ${appState.state.workspaceMode === "temporary" ? "selected" : ""}>Temporary (Do not retain files across reload)</option>
                        <option value="persistent" ${appState.state.workspaceMode === "persistent" ? "selected" : ""}>Persistent Project Mode (Save in IndexedDB)</option>
                    </select>
                </label>
                <button data-act="toggle-theme">Theme: ${appState.state.theme === "dark" ? "Dark" : "Light"}</button>
                <button data-act="install-pwa" ${installPromptEvent ? "" : "disabled"}>${installPromptEvent ? "Install FILELAB PWA" : "PWA Ready (Use Browser Install Icon)"}</button>
            </div>
            ${stats.quotaWarning ? `<div class="alert alert-warning">Storage usage exceeded 80% (${stats.percentUsed}%). Consider clearing temporary workspace files.</div>` : ""}
            <table class="inspector-table">
                <tbody>
                    <tr><th>Estimated Storage</th><td>${formatByteSize(stats.usageBytes)} / ${formatByteSize(stats.quotaBytes)} (${stats.percentUsed}%)</td></tr>
                    <tr><th>OPFS Support</th><td>${stats.opfsSupported ? "Supported (Active)" : "Fallback to IndexedDB"}</td></tr>
                    <tr><th>Service Worker</th><td>${swStatus} — ${escapeHtml(precacheSummary)}</td></tr>
                    <tr><th>Stored Keys / Projects</th><td>${stats.storedKeyCount} key(s) · ${stats.savedProjectCount} saved project(s) · ${stats.savedPipelineCount} preset(s)</td></tr>
                </tbody>
            </table>
            <div class="controls-row">
                <button class="btn-danger" data-act="clear-ws">Clear Workspace Files</button>
                <button class="btn-danger" data-act="delete-keys">Delete Stored Device Keys</button>
                <a href="/tests/index.html" target="_blank"><button>Open Automated Test Suite</button></a>
            </div>
            <div data-role="settings-msg"></div>
        </div>
    `;

    const msgEl = container.querySelector('[data-role="settings-msg"]');
    container.querySelector('[data-role="ws-mode"]').onchange = async (e) => {
        const mode = await setWorkspaceMode(e.target.value);
        appState.state.workspaceMode = mode;
        msgEl.innerHTML = `<div class="alert alert-success">Workspace mode set to <strong>${mode}</strong>.</div>`;
    };
    container.querySelector('[data-act="toggle-theme"]').onclick = () => {
        appState.setTheme(appState.state.theme === "dark" ? "light" : "dark");
    };
    container.querySelector('[data-act="install-pwa"]').onclick = () => triggerPwaInstall?.();
    container.querySelector('[data-act="clear-ws"]').onclick = async () => {
        await clearWorkspaceData();
        appState.clearTabs();
        msgEl.innerHTML = `<div class="alert alert-success">Cleared all workspace projects and OPFS/IDB files.</div>`;
    };
    container.querySelector('[data-act="delete-keys"]').onclick = async () => {
        await deleteStoredKeys();
        msgEl.innerHTML = `<div class="alert alert-warning">Deleted all stored device keys from IndexedDB. Recovery Keys are required for previously encrypted .flab containers.</div>`;
    };
}
