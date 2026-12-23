/**
 * FILELAB Code Obfuscation Engine Registry
 * Distinct from encryption — obfuscation transforms source code lexically/AST-wise
 * and is never guaranteed reversible. Original source is always preserved separately.
 */
import { ValidationError } from "../../core/validation.js";

export const OBFUSCATION_GLOBAL_WARNING =
    "Obfuscation is NOT encryption. Transformations can break reflection, dynamic imports, serialization, or external API contracts, and are not guaranteed reversible.";

class ObfuscationRegistry {
    constructor() {
        this._adapters = new Map();
    }

    register(adapter) {
        if (!adapter?.id || typeof adapter.transform !== "function") {
            throw new ValidationError("Invalid obfuscation adapter");
        }
        this._adapters.set(adapter.id, adapter);
    }

    get(id) {
        const adapter = this._adapters.get(id);
        if (!adapter) throw new ValidationError(`Unknown obfuscation adapter "${id}"`);
        return adapter;
    }

    list() {
        return Array.from(this._adapters.values());
    }
}

export const obfuscationRegistry = new ObfuscationRegistry();

export function computeDiffSummary(originalText, transformedText) {
    const origLines = originalText.split(/\r?\n/);
    const outLines = transformedText.split(/\r?\n/);
    return {
        originalChars: originalText.length,
        outputChars: transformedText.length,
        originalLines: origLines.length,
        outputLines: outLines.length,
        sizeRatioPercent: originalText.length > 0
            ? Number(((transformedText.length / originalText.length) * 100).toFixed(1))
            : 100
    };
}
