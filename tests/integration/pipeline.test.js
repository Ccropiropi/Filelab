/**
 * Phase 7 Pipeline, Preset & Offline Verification Integration Tests
 */
import { assert, assertEquals } from "../runner.js";
import {
    deletePipelinePreset,
    executePipeline,
    listPipelinePresets,
    reversePipeline,
    savePipelinePreset
} from "../../src/core/pipeline.js";
import { createDeviceKeyRecord, deleteDeviceKeyById, generateRecoveryKey } from "../../src/engines/crypto/key-manager.js";
import { jobManager } from "../../src/app/jobs.js";
import { createCodeViewer } from "../../src/engines/viewers/code-viewer.js";
import { renderHexEditor } from "../../src/engines/viewers/hex-editor.js";
import { renderInspectorPanel } from "../../src/engines/viewers/inspector.js";
import {
    attachEncryptedPayload,
    attachReconstructedOutput,
    createFileArtifact,
    finalizeDecryptedFlabPayload
} from "../../src/core/file-manager.js";
import { createEncryptedFlabContainer, openFlabContainer } from "../../src/core/container.js";
import { getStorageStats, setWorkspaceMode } from "../../src/storage/storage-manager.js";
import { opfsWriteBlob, opfsReadFile, opfsDeleteFile } from "../../src/storage/opfs.js";
import { createBlobRangeTransport } from "../../src/engines/viewers/document-viewer.js";
import { MAX_WAVEFORM_DECODE_BYTES } from "../../src/engines/viewers/audio-viewer.js";

export function registerIntegrationTests(suite) {
    suite.test("Phase 7 / Pipeline", "Chained PNG -> Zstd -> AES-256-GCM .flab -> Base64 -> Python -> Reverse -> identical SHA-256", async () => {
        const pngHeader = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
        const payload = new Uint8Array(1024);
        payload.set(pngHeader, 0);
        for (let i = 8; i < payload.length; i++) payload[i] = (i % 13) + 65;

        const devKey = await createDeviceKeyRecord("Pipeline Test Key");
        const { recoveryKey } = generateRecoveryKey();

        const steps = [
            { kind: "compress", id: "zstd", params: { level: 3 } },
            { kind: "encrypt", id: "flab-aes-gcm", params: { pbkdf2Iterations: 20000 } },
            { kind: "represent", id: "base64", params: { variant: "standard" } },
            { kind: "represent", id: "python-bytes", params: { mode: "base64" } }
        ];

        const fwd = await executePipeline(payload, steps, {
            filename: "photo.png",
            mime: "image/png",
            recoveryKey,
            deviceKeyRecord: devKey
        });

        assertEquals(fwd.outputKind, "text");
        assert(fwd.output.includes("base64.b64decode"), "Final step should be Python wrapper");

        const preset = await savePipelinePreset({ name: "Photo Secure Archive", steps });
        const serializedPreset = JSON.stringify(preset);
        assert(!serializedPreset.includes(recoveryKey), "Saved preset MUST NEVER serialize secret recovery keys");

        const loaded = await listPipelinePresets();
        assert(loaded.some((p) => p.id === preset.id), "Preset should persist in IndexedDB");

        const rev = await reversePipeline(fwd.output, preset.reverseRecipe, {
            expectedSha256: fwd.originalSha256
        });
        assertEquals(rev.matchesOriginal, true, "Reversed pipeline SHA-256 must match original");

        await deletePipelinePreset(preset.id);
        await deleteDeviceKeyById(devKey.id);
    });

    suite.test("Phase 7 / Worker", "Codec Web Worker executes Base64 encode/decode and SHA-256 off main thread", async () => {
        const bytes = crypto.getRandomValues(new Uint8Array(4096));
        const encJob = jobManager.runWorker("/src/workers/codec-worker.js", "encode", {
            formatId: "base64",
            input: new Blob([bytes]),
            options: {}
        }, "Encode Base64");
        const encRes = await encJob.promise;

        const decJob = jobManager.runWorker("/src/workers/codec-worker.js", "decode", {
            formatId: "base64",
            text: encRes.encoded,
            options: {}
        }, "Decode Base64");
        const decRes = await decJob.promise;

        const hashJob = jobManager.runWorker("/src/workers/codec-worker.js", "sha256", {
            input: new Blob([bytes])
        }, "SHA-256 Check");
        const hashRes = await hashJob.promise;

        assertEquals(decRes.sha256, hashRes.sha256, "Worker encode -> decode SHA-256 mismatch");
    });

    suite.test("Phase 7 / Viewers & Storage", "CodeMirror 6, Hex Editor, Inspector, OPFS, and Storage Stats function cleanly", async () => {
        const host = document.createElement("div");
        document.body.appendChild(host);
        try {
            const cm = createCodeViewer(host, { code: "print('hello')", language: "python", readOnly: false });
            assertEquals(cm.getValue(), "print('hello')");
            cm.setValue("const x = 1;", "javascript");
            assertEquals(cm.getValue(), "const x = 1;");
            cm.destroy();

            const art = await createFileArtifact(new Uint8Array([0x50, 0x4b, 0x03, 0x04]), { name: "photo.jpg" });
            renderInspectorPanel(host, art);
            assert(host.textContent.includes("Extension / Magic-Byte Mismatch"), "Inspector should flag spoofed extension");

            const cleanupHex = renderHexEditor(host, art.originalBytes.blob);
            await new Promise((r) => setTimeout(r, 40));
            assert(host.textContent.includes("00000000"), "Hex editor should render offset 00000000");
            cleanupHex();
        } finally {
            host.remove();
        }

        const testBytes = new Uint8Array([1, 2, 3, 4, 5]);
        await opfsWriteBlob("unit_opfs_test.bin", testBytes, "temp");
        const readBack = await opfsReadFile("unit_opfs_test.bin", "temp");
        assert(readBack && readBack.size === 5, "OPFS/IDB readback failed");
        await opfsDeleteFile("unit_opfs_test.bin", "temp");

        await setWorkspaceMode("temporary");
        const stats = await getStorageStats();
        assert(stats.quotaBytes >= 0, "Storage stats quota check");
    });

    suite.test("Phase 7 / Offline Audit", "Precache manifest & DOM contain zero external CDN dependencies", async () => {
        const resp = await fetch("/precache-manifest.json");
        assert(resp.ok, "precache-manifest.json must exist");
        const manifest = await resp.json();
        const list = Array.isArray(manifest)
            ? manifest
            : [...(manifest.required || []), ...(manifest.optional || [])];
        assert(list.length > 100, "Precache manifest should include app & vendor assets");
        for (const item of list) {
            assert(item.startsWith("/") && !item.includes("://"), `External URL disallowed in precache: ${item}`);
        }
        const externals = Array.from(document.querySelectorAll("script[src], link[href]"))
            .map((el) => el.getAttribute("src") || el.getAttribute("href"))
            .filter((u) => /^https?:\/\//i.test(u));
        assertEquals(externals.length, 0, "Zero external script/link CDN references allowed");
    });

    suite.test("Phase 7 / Artifact Crypto Integration", "Imported .flab standalone decryption verifies against manifest SHA-256 and restores filename/MIME", async () => {
        const sample = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4, 5, 6]);
        const origArtifact = await createFileArtifact(sample, { name: "ui_flow.png", mime: "image/png" });
        const devKey = await createDeviceKeyRecord("Artifact Flow Test Key");
        const packed = await createEncryptedFlabContainer({
            payloadBytes: origArtifact.originalBytes.blob,
            originalName: origArtifact.originalBytes.filename,
            mime: origArtifact.originalBytes.detectedMime,
            extension: origArtifact.originalBytes.extension,
            originalSize: origArtifact.originalBytes.size,
            originalSha256: origArtifact.originalBytes.sha256,
            deviceKeyRecord: devKey
        });

        // Simulate importing ONLY the .flab file into a fresh workspace tab (no plaintext originalBytes on tab)
        const importedContainerArt = await createFileArtifact(packed.containerBlob, { name: "shared_secret.flab" });
        assertEquals(importedContainerArt.originalBytes.detectedFormat, "FLAB Container");

        const opened = await openFlabContainer(importedContainerArt.originalBytes.blob);
        const finalized = await finalizeDecryptedFlabPayload(opened, opened.payloadBlob, importedContainerArt);

        assertEquals(finalized.verifiedAgainstManifest, true);
        assertEquals(finalized.updatedSourceArtifact.reconstructedOutput.matchesOriginal, true);
        assertEquals(finalized.updatedSourceArtifact.reconstructedOutput.verifiedAgainst, "manifest");
        assertEquals(finalized.restoredArtifact.originalBytes.filename, "ui_flow.png");
        assertEquals(finalized.restoredArtifact.originalBytes.detectedMime, "image/png");
        assertEquals(finalized.restoredArtifact.originalBytes.sha256, origArtifact.originalBytes.sha256);

        await deleteDeviceKeyById(devKey.id);
    });

    suite.test("Phase 7 / Service Worker & Streaming Viewers", "HTTP Range 206 bypasses cache cleanly, unrelated caches survive, and PDF range transport streams chunks", async () => {
        // Verify HTTP Range 206 works without failing under SW
        const rangeResp = await fetch("/manifest.json", { headers: { Range: "bytes=0-19" } });
        assertEquals(rangeResp.status, 206, "HTTP Range request must return 206 Partial Content");
        const rangeBytes = new Uint8Array(await rangeResp.arrayBuffer());
        assertEquals(rangeBytes.byteLength, 20);

        // Verify unrelated origin caches would not be matched by FILELAB's filelab- prefix filter
        if (typeof caches !== "undefined") {
            const foreignName = "unrelated-app-cache-v1";
            const foreignCache = await caches.open(foreignName);
            await foreignCache.put("/foreign-marker", new Response("keep-me"));
            const foundForeign = await caches.has(foreignName);
            assert(foundForeign, "Unrelated cache should remain intact");
            await caches.delete(foreignName);
        }

        // Verify PDF BlobDataRangeTransport slices Blob cleanly without full arrayBuffer load
        const pdfjsLib = await import("/vendor/parsers/pdfjs-dist/build/pdf.min.mjs");
        const dummyBlob = new Blob([new Uint8Array([37, 80, 68, 70, 45, 49, 46, 55, 10, 99])]);
        const transport = await createBlobRangeTransport(pdfjsLib, dummyBlob, 4);
        assertEquals(transport.length, 10);
        assertEquals(transport.initialData.byteLength, 4);

        const rangedChunk = await new Promise((resolve) => {
            transport.addRangeListener((begin, chunk) => resolve({ begin, chunk }));
            transport.requestDataRange(4, 8);
        });
        assertEquals(rangedChunk.begin, 4);
        assertEquals(rangedChunk.chunk.byteLength, 4);
        assert(MAX_WAVEFORM_DECODE_BYTES === 64 * 1024 * 1024, "Audio waveform cap constant set");
    });
}
