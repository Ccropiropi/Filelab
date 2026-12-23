/**
 * FILELAB Minimal Zero-Dependency Browser Test Runner
 */

export class TestSuite {
    constructor() {
        this.tests = [];
    }

    test(suiteName, name, fn) {
        this.tests.push({ suiteName, name, fn });
    }

    async runAll(onCaseComplete = null) {
        const results = [];
        let passed = 0;
        let failed = 0;
        const startAll = performance.now();

        for (const t of this.tests) {
            const start = performance.now();
            try {
                await t.fn();
                const ms = Number((performance.now() - start).toFixed(2));
                passed++;
                const rec = { suite: t.suiteName, name: t.name, status: "PASS", ms };
                results.push(rec);
                onCaseComplete?.(rec);
            } catch (err) {
                const ms = Number((performance.now() - start).toFixed(2));
                failed++;
                const rec = {
                    suite: t.suiteName,
                    name: t.name,
                    status: "FAIL",
                    ms,
                    error: err?.stack || err?.message || String(err)
                };
                results.push(rec);
                onCaseComplete?.(rec);
            }
        }

        return {
            total: this.tests.length,
            passed,
            failed,
            durationMs: Number((performance.now() - startAll).toFixed(2)),
            results
        };
    }
}

export function assert(cond, msg = "Assertion failed") {
    if (!cond) throw new Error(msg);
}

export function assertEquals(actual, expected, msg = "") {
    if (actual !== expected) {
        throw new Error(`${msg ? msg + ": " : ""}expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
    }
}

export function assertBytesEqual(actual, expected, msg = "Byte mismatch") {
    if (actual.length !== expected.length) {
        throw new Error(`${msg}: length ${actual.length} !== ${expected.length}`);
    }
    for (let i = 0; i < actual.length; i++) {
        if (actual[i] !== expected[i]) {
            throw new Error(`${msg}: first difference at offset ${i} (${actual[i]} !== ${expected[i]})`);
        }
    }
}

export async function assertRejects(promiseOrFn, expectedErrorName = null, msg = "Expected rejection") {
    let threw = false;
    try {
        await (typeof promiseOrFn === "function" ? promiseOrFn() : promiseOrFn);
    } catch (err) {
        threw = true;
        if (expectedErrorName && err?.name !== expectedErrorName && err?.code !== expectedErrorName) {
            throw new Error(`${msg}: expected error ${expectedErrorName}, got ${err?.name} (${err?.message})`);
        }
    }
    if (!threw) {
        throw new Error(`${msg}: promise resolved instead of rejecting`);
    }
}
