/**
 * Phase 4 Release-Blocking Cryptography & .flab Container Security Tests
 */
import { assert, assertBytesEqual, assertEquals, assertRejects } from "../runner.js";
import {
    createDeviceKeyRecord,
    deleteDeviceKeyById,
    generateRecoveryKey,
    probeWebAuthnSupport
} from "../../src/engines/crypto/key-manager.js";
import {
    createEncryptedFlabContainer,
    inspectFlabContainer,
    openFlabContainer,
    rotateContainerDeviceKey
} from "../../src/core/container.js";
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
}
