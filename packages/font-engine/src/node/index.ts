/** What needs Node built-ins: files on disk, Brotli, and external compilers. */
export { compileStaticFont, compileVariableFont, woff2Brotli } from "./compile.js";
export type { StaticFontOptions } from "./compile.js";
export { compileAllFormats } from "./export.js";
export type { CompileAllFormatsOptions, ExportFormat, MultiFormatExportResult } from "./export.js";
export { listFontFile, openFontFile } from "./open.js";
export { compileWithFontc } from "./external.js";
export type { CompileResult } from "./external.js";
export { exportProjectToUfo, readDesignspace, readUfoDirectory, writeUfoSources } from "./ufo.js";
