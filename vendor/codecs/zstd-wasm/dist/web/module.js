import createZstdModule from './zstd.js';
export let Module;
let initialization;
export const initialize = (loadBinary) => {
    initialization !== null && initialization !== void 0 ? initialization : (initialization = loadBinary()
        .then((wasmBinary) => createZstdModule({ wasmBinary }))
        .then((module) => {
        Module = module;
    })
        .catch((error) => {
        initialization = undefined;
        throw error;
    }));
    return initialization;
};
//# sourceMappingURL=module.js.map