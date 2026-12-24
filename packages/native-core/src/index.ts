/**
 * @ductus/native-core: the C++20 geometry and TrueType kernels in cpp/,
 * compiled to a freestanding wasm32 module and embedded in this package.
 *
 * The module runs wherever WebAssembly does (Illustrator's CEP panel, Node,
 * browsers) and needs no file access. Every entry point returns `null` when
 * the module is unavailable or a call fails, and callers then use their
 * TypeScript implementation, which produces identical results.
 *
 * Browser-safe: no Node built-ins.
 */
export { NATIVE_ABI_VERSION } from "./exports.js";
export { initNativeCore, nativeCoreAvailable, nativeCoreStatus, preloadNativeCore, setNativeCoreEnabled } from "./loader.js";
export type { NativeCoreState } from "./loader.js";
export * from "./geometry.js";
export * from "./glyphs.js";
export { SOURCE_SHA256, WASM_BYTE_LENGTH, WASM_SHA256 } from "./wasm-binary.generated.js";
