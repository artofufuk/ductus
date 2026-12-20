import { preloadNativeCore } from "@ductus/native-core";

export { compileTTF } from "./compile.js";
export type { CompileOptions, CompileReport } from "./compile.js";
export { cubicToQuadratic } from "./quadratic.js";
export { buildGsubFromFea } from "./gsub.js";
export type { GsubBuildResult } from "./gsub.js";

// Start loading the C++ kernels (wasm) early; compileTTF uses them once ready.
preloadNativeCore();
