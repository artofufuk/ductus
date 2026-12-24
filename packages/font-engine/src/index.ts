import { preloadNativeCore } from "@ductus/native-core";

export * from "./outline.js";
export * from "./intersections.js";
export * from "./components.js";
export * from "./metrics.js";
export * from "./kerning.js";
export * from "./interpolation.js";
export * from "./features.js";
export * from "./audit.js";
export * from "./ufo/index.js";
export * from "./convert.js";
export * from "./glyphnames.js";

// Start loading the C++ kernels (wasm) early; geometry checks use them once ready.
preloadNativeCore();
