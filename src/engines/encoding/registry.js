/**
 * FILELAB Representation Adapter Registry
 * Combines pure byte encodings and programming language adapters under one validated contract.
 */
import { validateAdapterContract, ValidationError } from "../../core/validation.js";
import { hexAdapter } from "./hex.js";
import { binaryAdapter } from "./binary.js";
import { decimalAdapter } from "./decimal.js";
import { asciiAdapter } from "./ascii.js";
import { base64Adapter } from "./base64.js";
import { base32Adapter } from "./base32.js";
import { base85Adapter } from "./base85.js";

class RepresentationRegistry {
    constructor() {
        this._adapters = new Map();
    }

    register(adapter, group = "encoding") {
        validateAdapterContract(adapter);
        this._adapters.set(adapter.id, { ...adapter, group });
    }

    get(id) {
        const adapter = this._adapters.get(id);
        if (!adapter) {
            throw new ValidationError(`Unknown representation adapter "${id}"`);
        }
        return adapter;
    }

    has(id) {
        return this._adapters.has(id);
    }

    list(group = null) {
        const all = Array.from(this._adapters.values());
        return group ? all.filter((a) => a.group === group) : all;
    }
}

export const representationRegistry = new RepresentationRegistry();

for (const adapter of [
    hexAdapter,
    binaryAdapter,
    decimalAdapter,
    asciiAdapter,
    base64Adapter,
    base32Adapter,
    base85Adapter
]) {
    representationRegistry.register(adapter, "encoding");
}
