import type { ZstdModule } from './wasm-module';
export declare let Module: ZstdModule;
export declare const initialize: (loadBinary: () => Promise<ArrayBuffer | Uint8Array>) => Promise<void>;
