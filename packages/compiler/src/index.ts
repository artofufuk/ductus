import { preloadNativeCore } from "@ductus/native-core";

export { compileOTF, compileTTF } from "./compile.js";
export type { CompileOptions, CompileOTFOptions, CompileReport } from "./compile.js";
export { validateFont } from "./validate.js";
export type { Issue, ValidationReport } from "./validate.js";
export { cubicToQuadratic } from "./quadratic.js";
export { subsetProject } from "./subset.js";
export type { SubsetOptions, SubsetReport, SubsetResult } from "./subset.js";
export { buildGsubFromFea, compileFeaLayout, glyphRange } from "./fea/index.js";
export type { FeaLayout, FeaLayoutOptions, GsubBuildResult } from "./fea/index.js";
export { encodeWoff2, readSfntTables } from "./woff2.js";
export type { BrotliCompress, Woff2Options } from "./woff2.js";

// Start loading the C++ kernels (wasm) early; compileTTF uses them once ready.
preloadNativeCore();
export { compileVariableTTF, IncompatibleMastersError, VariationModel } from "./variable.js";
export type { VariableCompileOptions, VariableCompileReport } from "./variable.js";
export { iupKeep } from "./variable.js";
