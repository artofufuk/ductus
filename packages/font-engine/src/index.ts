import { preloadNativeCore } from "@ductus/native-core";

export * from "./outline/index.js";
export * from "./intersections.js";
export * from "./components.js";
export * from "./metrics/index.js";
export * from "./kerning.js";
export * from "./interpolation/index.js";
export * from "./features/index.js";
export * from "./audit.js";
export * from "./ufo/index.js";
export * from "./convert.js";
export * from "./glyph-names.js";

// Start loading the C++ kernels (wasm) early; geometry checks use them once ready.
preloadNativeCore();
export * from "./sync.js";
export * from "./stems.js";
