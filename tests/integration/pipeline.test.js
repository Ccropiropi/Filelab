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
    createFileArtifact
} from "../../src/core/file-manager.js";
import { createEncryptedFlabContainer, openFlabContainer } from "../../src/core/container.js";
import { getStorageStats, setWorkspaceMode } from "../../src/storage/storage-manager.js";
import { opfsWriteBlob, opfsReadFile, opfsDeleteFile } from "../../src/storage/opfs.js";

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
        const list = await resp.json();
        assert(list.length > 100, "Precache manifest should include app & vendor assets");
        for (const item of list) {
            assert(item.startsWith("/") && !item.includes("://"), `External URL disallowed in precache: ${item}`);
        }
        const externals = Array.from(document.querySelectorAll("script[src], link[href]"))
            .map((el) => el.getAttribute("src") || el.getAttribute("href"))
            .filter((u) => /^https?:\/\//i.test(u));
        assertEquals(externals.length, 0, "Zero external script/link CDN references allowed");
    });

    suite.test("Phase 7 / Artifact Crypto Integration", "Artifact -> createEncryptedFlabContainer -> attachEncryptedPayload -> openFlabContainer -> attachReconstructedOutput", async () => {
        const sample = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
        const art = await createFileArtifact(sample, { name: "ui_flow.png", mime: "image/png" });
        const devKey = await createDeviceKeyRecord("Artifact Flow Test Key");
        const packed = await createEncryptedFlabContainer({
            payloadBytes: art.originalBytes.blob,
            originalName: art.originalBytes.filename,
            mime: art.originalBytes.detectedMime,
            extension: art.originalBytes.extension,
            originalSize: art.originalBytes.size,
            originalSha256: art.originalBytes.sha256,
            deviceKeyRecord: devKey
        });
        const encryptedArt = attachEncryptedPayload(art, packed);
        assert(encryptedArt.encryptedPayload.size > 0, "Encrypted payload blob must attach cleanly");
        const opened = await openFlabContainer(encryptedArt.encryptedPayload.blob);
        const restoredArt = await attachReconstructedOutput(encryptedArt, opened.payloadBlob, "decrypt:.flab");
        assertEquals(restoredArt.reconstructedOutput.matchesOriginal, true);
        await deleteDeviceKeyById(devKey.id);
    });
}
