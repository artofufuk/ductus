import { preloadNativeCore } from "@ductus/native-core";

export { compileOTF, compileTTF } from "./compile.js";
export type { CompileOptions, CompileOTFOptions, CompileReport, CompileResult } from "./options.js";
export { validateFont } from "./validate/index.js";
export type { Issue, ValidationReport } from "./validate/index.js";
export { cubicToQuadratic } from "./glyphs/quadratic.js";
export { contoursOverlap, removeOverlaps } from "./glyphs/remove-overlaps.js";
export { sameNodes, smartAxes, smartLayer, withSmartParts } from "./glyphs/smart.js";
export { subsetProject } from "./subset.js";
export type { SubsetOptions, SubsetReport, SubsetResult } from "./subset.js";
export { buildGsubFromFea, compileFeaLayout, feaNameLanguage, glyphRange, parseFeaTables } from "./fea/index.js";
export type { FeaDiagnostic, FeaLayout, FeaLayoutOptions, FeaTableOverrides, GsubBuildResult } from "./fea/index.js";
export { encodeBaseTable } from "./tables/base.js";
export { standardPlace, verticalFields, verticalPlace, type VerticalPlace } from "./tables/vertical.js";
export { colorLayers } from "./color.js";
export { moveGradient, paintKey, plainColor } from "./gradient.js";
export { automaticHinting, resolveHinting, type Hinting } from "./hinting/zones.js";
export { hintPreview, type HintedLetter } from "./hinting/preview.js";
export { privateHints } from "./hinting/postscript.js";
export { CLASS_GLYPH_CATEGORY, declaredGlyphCategories, GLYPH_CATEGORY_CLASS, glyphCategoryOf, isMarkCharacter, isMarkGlyph, kerningParts, markGlyphs, type KerningPart } from "./positioning/kerning-parts.js";
export { pairDirection, rightToLeftGlyphs } from "./positioning/direction.js";
export { readSfntTables } from "./sfnt.js";
export { listFonts, readFont, readFontInSteps } from "./read/index.js";
export type { FontDecoders, FontFaceSummary, ReadFontOptions, ReadFontResult } from "./read/index.js";
export { encodeWoff2 } from "./woff2/index.js";
export type { BrotliCompress, Woff2Options } from "./woff2/index.js";
export { compileVariableOTF, compileVariableTTF } from "./variable/index.js";
export type { VariableCompileOptions, VariableCompileReport } from "./variable/index.js";
export { masterKerning, resolvedKerning } from "./variable/kerning.js";
export { iupKeep } from "./variable/iup.js";
export { IncompatibleMastersError } from "./variable/masters.js";
export { mapValue, normalizeValue, VariationModel } from "./variable/model.js";

// Start loading the C++ kernels (wasm) early; the compilers use them once ready.
preloadNativeCore();
export { styleFlags, type StyleFlags } from "./tables/style.js";
export { decodeMacName, tagForWindowsLanguage, windowsLanguageForTag } from "./tables/name-languages.js";
export { isDrawnElsewhereOnly } from "./undrawn.js";
