/**
 * Phase 4 Release-Blocking Cryptography & .flab Container Security Tests
 */
import { assert, assertBytesEqual, assertEquals, assertRejects } from "../runner.js";
import {
    createDeviceKeyRecord,
    DEFAULT_PBKDF2_ITERATIONS,
    deleteDeviceKeyById,
    generateRecoveryKey,
    probeWebAuthnSupport,
    validatePbkdf2Iterations
} from "../../src/engines/crypto/key-manager.js";
import {
    createEncryptedFlabContainer,
    FLAB_FLAGS,
    inspectFlabContainer,
    openFlabContainer,
    rotateContainerDeviceKey
} from "../../src/core/container.js";
import { MIN_CHUNK_SIZE } from "../../src/engines/crypto/aes-gcm.js";
import { sha256Hex } from "../../src/engines/integrity/sha256.js";

export function registerCryptoTests(suite) {
    suite.test("Phase 4 / Security", "Encrypt -> Decrypt .flab container preserves identical original bytes & hides sensitive filename", async () => {
        const secretBytes = new TextEncoder().encode("Top-secret binary payload \x00\xff\x89PNG");
        const origHash = await sha256Hex(secretBytes);
        const devKey = await createDeviceKeyRecord("Test Key 1");
        const { recoveryKey } = generateRecoveryKey();

        const packed = await createEncryptedFlabContainer({
            payloadBytes: secretBytes,
            originalName: "confidential_salary_report.png",
            mime: "image/png",
            extension: "PNG",
            originalSize: secretBytes.byteLength,
            originalSha256: origHash,
            recoveryKey,
            deviceKeyRecord: devKey,
            pbkdf2Iterations: 50000 // Speed up automated suite while testing full PBKDF2 flow
        });

        // Verify outer header hides sensitive filename & metadata
        const containerBytes = new Uint8Array(await packed.containerBlob.arrayBuffer());
        const headerAscii = new TextDecoder("latin1").decode(containerBytes.subarray(0, 600));
        assert(!headerAscii.includes("confidential_salary_report"), "Sensitive filename leaked in outer container");
        assert(!headerAscii.includes("image/png"), "Sensitive MIME leaked in outer container");

        const inspected = await inspectFlabContainer(containerBytes);
        assertEquals(inspected.encrypted, true);
        assertEquals(inspected.hasEncryptedMetadata, true);
        assertEquals(inspected.hasRecoveryWrap, true);

        const opened = await openFlabContainer(containerBytes);
        const outBytes = new Uint8Array(await opened.payloadBlob.arrayBuffer());
        assertBytesEqual(outBytes, secretBytes, "Decrypted bytes mismatch");
        assertEquals(opened.manifest.original_name, "confidential_salary_report.png");
        assertEquals(opened.manifest.original_sha256, origHash);

        await deleteDeviceKeyById(devKey.id);
    });

    suite.test("Phase 4 / Security", "Wrong recovery key is rejected & modified ciphertext fails GCM authentication", async () => {
        const payload = new Uint8Array([10, 20, 30, 40, 50, 60, 70, 80]);
        const devKey = await createDeviceKeyRecord("Test Key 2");
        const { recoveryKey } = generateRecoveryKey();
        const wrongRecovery = generateRecoveryKey().recoveryKey;

        const packed = await createEncryptedFlabContainer({
            payloadBytes: payload,
            originalName: "secret.bin",
            originalSha256: await sha256Hex(payload),
            recoveryKey,
            deviceKeyRecord: devKey,
            pbkdf2Iterations: 20000
        });
        const containerBytes = new Uint8Array(await packed.containerBlob.arrayBuffer());

        await assertRejects(
            () => openFlabContainer(containerBytes, { recoveryKey: wrongRecovery }),
            "AUTHENTICATION_FAILED",
            "Wrong recovery key must fail"
        );

        // Tamper 1 bit in the last byte (GCM authentication tag)
        const tampered = containerBytes.slice();
        tampered[tampered.length - 1] ^= 0x01;
        await assertRejects(
            () => openFlabContainer(tampered),
            "AUTHENTICATION_FAILED",
            "Tampered payload must fail AES-GCM authentication"
        );

        await deleteDeviceKeyById(devKey.id);
    });

    suite.test("Phase 4 / Security", "Missing device key fails explicitly without silent key generation & unlocks via Recovery Key", async () => {
        const payload = new TextEncoder().encode("Recoverable via offline recovery key");
        const devKey = await createDeviceKeyRecord("Ephemeral Device Key");
        const { recoveryKey } = generateRecoveryKey();

        const packed = await createEncryptedFlabContainer({
            payloadBytes: payload,
            originalName: "recover.txt",
            originalSha256: await sha256Hex(payload),
            recoveryKey,
            deviceKeyRecord: devKey,
            pbkdf2Iterations: 20000
        });

        // Simulate device key loss
        await deleteDeviceKeyById(devKey.id);

        await assertRejects(
            () => openFlabContainer(packed.containerBlob),
            "MISSING_DEVICE_KEY",
            "Missing device key must fail explicitly"
        );

        // Must succeed with Recovery Key
        const recovered = await openFlabContainer(packed.containerBlob, { recoveryKey });
        const outBytes = new Uint8Array(await recovered.payloadBlob.arrayBuffer());
        assertBytesEqual(outBytes, payload, "Recovery key decryption mismatch");
    });

    suite.test("Phase 4 / Security", "Device Key rotation re-wraps DEK without modifying encrypted payload bytes", async () => {
        const payload = crypto.getRandomValues(new Uint8Array(256));
        const keyA = await createDeviceKeyRecord("Device Key A");
        const keyB = await createDeviceKeyRecord("Device Key B");

        const packed = await createEncryptedFlabContainer({
            payloadBytes: payload,
            originalName: "rotate.bin",
            originalSha256: await sha256Hex(payload),
            deviceKeyRecord: keyA
        });

        const origInfo = await inspectFlabContainer(packed.containerBlob);
        const origRaw = new Uint8Array(await packed.containerBlob.arrayBuffer());
        const origTail = origRaw.subarray(origRaw.length - origInfo.payloadByteLength);

        const rotatedBlob = await rotateContainerDeviceKey(packed.containerBlob, keyB);
        const rotInfo = await inspectFlabContainer(rotatedBlob);
        const rotRaw = new Uint8Array(await rotatedBlob.arrayBuffer());
        const rotTail = rotRaw.subarray(rotRaw.length - rotInfo.payloadByteLength);

        // Encrypted payload bytes remain byte-for-byte identical
        assertBytesEqual(rotTail, origTail, "DEK wrap rotation should not re-encrypt payload");
        assertEquals(rotInfo.outerHeader.wrappedDekDevice.deviceKeyId, keyB.id);

        await deleteDeviceKeyById(keyA.id);
        const opened = await openFlabContainer(rotatedBlob);
        assertBytesEqual(new Uint8Array(await opened.payloadBlob.arrayBuffer()), payload);

        await deleteDeviceKeyById(keyB.id);
    });

    suite.test("Phase 4 / Security", "Device key is non-extractable & WebAuthn probe returns honest status", async () => {
        const devKey = await createDeviceKeyRecord("Non-Extractable Check");
        assertEquals(devKey.key.extractable, false);
        await assertRejects(() => crypto.subtle.exportKey("raw", devKey.key));
        await deleteDeviceKeyById(devKey.id);

        const probe = await probeWebAuthnSupport();
        assertEquals(typeof probe.available, "boolean");
    });

    suite.test("Phase 4 / Security", "PBKDF2 iteration bounds reject extreme/invalid values & default 600k iterations works", async () => {
        await assertRejects(() => Promise.resolve().then(() => validatePbkdf2Iterations(9999)), "VALIDATION_ERROR");
        await assertRejects(() => Promise.resolve().then(() => validatePbkdf2Iterations(2_000_001)), "VALIDATION_ERROR");
        await assertRejects(() => Promise.resolve().then(() => validatePbkdf2Iterations(NaN)), "VALIDATION_ERROR");
        await assertRejects(() => Promise.resolve().then(() => validatePbkdf2Iterations(10000.5)), "VALIDATION_ERROR");

        // Full default PBKDF2-SHA-256 (600,000 iterations) roundtrip verification
        const payload = new TextEncoder().encode("Default 600k PBKDF2 check");
        const devKey = await createDeviceKeyRecord("Default PBKDF2 Key");
        const { recoveryKey } = generateRecoveryKey();
        const packed = await createEncryptedFlabContainer({
            payloadBytes: payload,
            originalName: "pbkdf2_default.txt",
            originalSha256: await sha256Hex(payload),
            recoveryKey,
            deviceKeyRecord: devKey
        });
        const info = await inspectFlabContainer(packed.containerBlob);
        assertEquals(info.outerHeader.wrappedDekRecovery.iterations, DEFAULT_PBKDF2_ITERATIONS);
        await deleteDeviceKeyById(devKey.id);

        const opened = await openFlabContainer(packed.containerBlob, { recoveryKey });
        assertBytesEqual(new Uint8Array(await opened.payloadBlob.arrayBuffer()), payload);
    });

    suite.test("Phase 4 / Security", "Adversarial .flab parsing rejects unknown flags, fake chunkCount, truncated/reordered frames, and KDF tampering", async () => {
        // Multi-chunk streaming payload (160 KiB across 3 frames using 64 KiB chunks)
        const multiSize = 160 * 1024 + 17;
        const multi = new Uint8Array(multiSize);
        for (let i = 0; i < multi.length; i++) multi[i] = (i * 41 + 3) & 0xff;
        const multiHash = await sha256Hex(multi);

        const devKey = await createDeviceKeyRecord("Adversarial Key");
        const { recoveryKey } = generateRecoveryKey();
        const packed = await createEncryptedFlabContainer({
            payloadBytes: multi,
            originalName: "multi.bin",
            originalSha256: multiHash,
            recoveryKey,
            deviceKeyRecord: devKey,
            pbkdf2Iterations: 15000,
            chunkSize: MIN_CHUNK_SIZE
        });

        const openedMulti = await openFlabContainer(packed.containerBlob);
        assertEquals(openedMulti.outerHeader.chunkCount, 3);
        assertEquals(await sha256Hex(openedMulti.payloadBlob), multiHash, "Multi-chunk OPFS stream roundtrip mismatch");

        const raw = new Uint8Array(await packed.containerBlob.arrayBuffer());
        const dv = new DataView(raw.buffer);
        const outerLen = dv.getUint32(7, false);
        const outerObj = JSON.parse(new TextDecoder().decode(raw.subarray(11, 11 + outerLen)));
        const metaLen = dv.getUint32(11 + outerLen, false);
        const payloadOffset = 11 + outerLen + 4 + metaLen;

        // 1. Unknown flag bits rejected before decryption
        const badFlags = raw.slice();
        badFlags[6] |= 0x80;
        await assertRejects(() => openFlabContainer(badFlags), "FORMAT_MISMATCH", "Unknown flags must reject");

        // 2. Truncated frame rejected
        const truncated = raw.slice(0, raw.length - 10);
        await assertRejects(() => openFlabContainer(truncated), "AUTHENTICATION_FAILED", "Truncated frame must fail");

        // 3. Tampered outer chunkSize rejected (authenticated via metaAad)
        const alteredChunk = outerObj;
        const badHeaderObj = { ...alteredChunk, chunkSize: MIN_CHUNK_SIZE * 2 };
        const badHeaderBytes = new TextEncoder().encode(JSON.stringify(badHeaderObj));
        const forgedHdr = new Uint8Array(11 + badHeaderBytes.length + 4 + metaLen + (raw.length - payloadOffset));
        forgedHdr.set(raw.subarray(0, 11), 0);
        new DataView(forgedHdr.buffer).setUint32(7, badHeaderBytes.length, false);
        forgedHdr.set(badHeaderBytes, 11);
        forgedHdr.set(raw.subarray(11 + outerLen), 11 + badHeaderBytes.length);
        await assertRejects(() => openFlabContainer(forgedHdr), "AUTHENTICATION_FAILED", "Altered outer chunkSize must fail meta AAD");

        // 4. Impossible declared chunkCount (memory DoS protection) rejected cleanly
        const hugeChunkHeader = new TextEncoder().encode(JSON.stringify({ ...outerObj, chunkCount: 99_999 }));
        const forgedCount = new Uint8Array(11 + hugeChunkHeader.length + 4 + metaLen + (raw.length - payloadOffset));
        forgedCount.set(raw.subarray(0, 11), 0);
        new DataView(forgedCount.buffer).setUint32(7, hugeChunkHeader.length, false);
        forgedCount.set(hugeChunkHeader, 11);
        forgedCount.set(raw.subarray(11 + outerLen), 11 + hugeChunkHeader.length);
        await assertRejects(() => openFlabContainer(forgedCount), "FORMAT_MISMATCH", "Impossible chunkCount must reject");

        // 5. Reordered frames (swap frame 0 and frame 1) must fail GCM chunk index AAD check
        const f0Len = new DataView(raw.buffer, payloadOffset + 12, 4).getUint32(0, false);
        const f0End = payloadOffset + 16 + f0Len;
        const f1Len = new DataView(raw.buffer, f0End + 12, 4).getUint32(0, false);
        const f1End = f0End + 16 + f1Len;
        const reordered = raw.slice();
        const frame0 = raw.subarray(payloadOffset, f0End);
        const frame1 = raw.subarray(f0End, f1End);
        reordered.set(frame1, payloadOffset);
        reordered.set(frame0, payloadOffset + frame1.length);
        await assertRejects(() => openFlabContainer(reordered), "AUTHENTICATION_FAILED", "Reordered frames must fail");

        // 6. Tampered PBKDF2 iteration count in outer header must fail recovery wrap AAD
        const badIterObj = {
            ...outerObj,
            wrappedDekRecovery: { ...outerObj.wrappedDekRecovery, iterations: 20_000 }
        };
        const badIterBytes = new TextEncoder().encode(JSON.stringify(badIterObj));
        const forgedIter = new Uint8Array(11 + badIterBytes.length + 4 + metaLen + (raw.length - payloadOffset));
        forgedIter.set(raw.subarray(0, 11), 0);
        new DataView(forgedIter.buffer).setUint32(7, badIterBytes.length, false);
        forgedIter.set(badIterBytes, 11);
        forgedIter.set(raw.subarray(11 + outerLen), 11 + badIterBytes.length);
        await assertRejects(
            () => openFlabContainer(forgedIter, { recoveryKey }),
            "AUTHENTICATION_FAILED",
            "Tampered PBKDF2 iterations must fail recovery wrap AAD"
        );

        await deleteDeviceKeyById(devKey.id);
    });
}
