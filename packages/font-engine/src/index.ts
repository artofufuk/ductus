import { preloadNativeCore } from "@ductus/native-core";

export * from "./outline/index.js";
export * from "./intersections.js";
export * from "./components.js";
export * from "./transform.js";
export { isPart } from "./part-names.js";
export * from "./postscript-name.js";
export * from "./metrics/index.js";
export * from "./kerning.js";
export * from "./interpolation/index.js";
export * from "./features/index.js";
export * from "./features/edit.js";
export { parseFeatureCode } from "./features/parse.js";
export * from "./audit.js";
export * from "./ufo/index.js";
export * from "./convert.js";
export { openBinaryFont, openBinaryFontInSteps } from "./import/binary.js";
export { listFonts } from "@ductus/compiler";
export type { FontFaceSummary } from "@ductus/compiler";
export { serializeGlyphs, serializeGlyphsWithNotes } from "./glyphs-app/write.js";
export { parseGlyphs, parseGlyphsPackage } from "./glyphs-app/read.js";
export { FONT_EXTENSIONS, openFont, openFontInSteps } from "./import/open.js";
export type { FontFiles, OpenFontOptions } from "./import/open.js";
export { drained, type OpenedFont } from "./import/opened.js";
export { filesOfSource } from "./import/source-files.js";
export * from "./glyph-names.js";

// Start loading the C++ kernels (wasm) early; geometry checks use them once ready.
preloadNativeCore();
export * from "./sync.js";
export * from "./storage.js";
export { isProjectFile, PROJECT_EXTENSION, PROJECT_FORMAT, projectFileLines, ProjectFileError, readProjectFile } from "./project-file.js";
export { hasOutline, hasSameOutline, isColorFont, isPacked, outlineOf, putAway, withOutline } from "./packed-glyph.js";
export * from "./hinting.js";
export * from "./stems.js";
export * from "./svg-path.js";
export { contoursOverlap, removeOverlaps, rightToLeftGlyphs } from "@ductus/compiler";
