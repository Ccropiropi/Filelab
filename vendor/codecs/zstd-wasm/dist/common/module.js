"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.initialize = exports.Module = void 0;
const zstd_1 = __importDefault(require("./zstd"));
let initialization;
const initialize = (loadBinary) => {
    initialization !== null && initialization !== void 0 ? initialization : (initialization = loadBinary()
        .then((wasmBinary) => (0, zstd_1.default)({ wasmBinary }))
        .then((module) => {
        exports.Module = module;
    })
        .catch((error) => {
        initialization = undefined;
        throw error;
    }));
    return initialization;
};
exports.initialize = initialize;
//# sourceMappingURL=module.js.map