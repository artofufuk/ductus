/** Export of a project to font files and sources on disk. */
import { serializeGlyphs } from "../glyphs-app/write.js";
import { fileSegment } from "../ufo/names.js";
import fs from "node:fs/promises";
import path from "node:path";
import { encodeWoff2, type CompileResult as CompiledFont, type SubsetOptions } from "@ductus/compiler";
import type { FontProject } from "@ductus/shared";
import { defaultMasterId } from "../interpolation/index.js";
import { compileStaticFont, compileVariableFont, woff2Brotli } from "./compile.js";
import { compileWithFontc, compileWithFontTools } from "./external.js";
import { writeUfoSources } from "./ufo.js";

type CompiledFormat = "ttf" | "otf" | "woff2" | "variable-ttf" | "variable-otf" | "variable-woff2";
export type ExportFormat = CompiledFormat | "ufo" | "glyphs";

export interface MultiFormatExportResult {
  format: ExportFormat;
  ok: boolean;
  outputPath: string;
  /** "ductus" is the built-in compiler (TypeScript + C++ native core). */
  compiler: "ductus" | "fontc" | "fonttools" | "ufo" | "glyphs";
  error?: string;
  /** Compiler warnings, and the reason when an external compiler was used. */
  warnings?: string[];
}

export interface CompileAllFormatsOptions {
  /**
   * Allow fontc or Python fontTools, when installed, to take over an export
   * that the built-in compiler cannot do fully: feature statements it skips,
   * or masters it cannot merge into a variable font. Default false: every
   * format comes from the built-in compiler, statements it skips are listed
   * in the result's warnings, and masters it cannot merge give an error that
   * says why.
   */
  externalForUnsupportedFeatures?: boolean;
  /**
   * Export only these characters and glyphs, with the glyphs they need, in
   * every compiled format (the UFO sources stay complete). External
   * compilers are never used for a subset, since they would build the whole
   * font.
   */
  subset?: SubsetOptions;
  /** Hint the letters for small sizes. Default false. */
  autohint?: boolean;
  /** Remove overlapping contours on static fonts; ignored for variable fonts. Default false. */
  removeOverlaps?: boolean;
}

type VariableFormat = "variable-ttf" | "variable-otf" | "variable-woff2";

function isVariable(format: CompiledFormat): format is VariableFormat {
  return format.startsWith("variable-");
}

function outputName(project: FontProject, format: CompiledFormat): string {
  const safe = (name: string) => name.replace(/[^A-Za-z0-9_-]/g, "_") || "Font";
  if (isVariable(format)) return `${fileSegment(project.familyName)}-VF.${format.slice("variable-".length)}`;
  return `${safe(project.postscriptName)}.${format}`;
}

function compile(project: FontProject, format: CompiledFormat, subset: SubsetOptions | undefined, autohint: boolean, removeOverlaps: boolean): CompiledFont {
  if (!isVariable(format)) return compileStaticFont(project, format, { subset, autohint, removeOverlaps });
  const font = compileVariableFont(project, { subset, autohint }, format === "variable-otf" ? "otf" : "ttf");
  return format !== "variable-woff2" ? font : { ...font, bytes: encodeWoff2(font.bytes, woff2Brotli) };
}

interface Sources {
  designspacePath: string;
  defaultUfoPath: string;
}

/** Compiles with fontc, for TrueType, and then with fontTools until one of them succeeds. */
async function compileExternally(
  { designspacePath, defaultUfoPath }: Sources,
  format: CompiledFormat,
  outputPath: string
): Promise<Pick<MultiFormatExportResult, "ok" | "compiler" | "error">> {
  const variable = isVariable(format);
  // A variable WOFF2 wraps the TrueType font that the external compilers write.
  const wrap = format === "variable-woff2";
  const fontPath = wrap ? outputPath.replace(/\.woff2$/, ".tmp.ttf") : outputPath;
  const run = async (): Promise<Pick<MultiFormatExportResult, "ok" | "compiler" | "error">> => {
    if (variable || format === "ttf") {
      const fontc = await compileWithFontc(variable ? designspacePath : defaultUfoPath, fontPath);
      if (fontc.ok) return { ok: true, compiler: "fontc" };
    }
    const job = { designspacePath, defaultUfoPath, format: variable ? "variable-ttf" : format, outputPath: fontPath } as const;
    return { compiler: "fonttools", ...(await compileWithFontTools(job)) };
  };
  try {
    const result = await run();
    if (result.ok && wrap) {
      await fs.writeFile(outputPath, encodeWoff2(new Uint8Array(await fs.readFile(fontPath)), woff2Brotli));
    }
    return result;
  } finally {
    if (wrap) await fs.rm(fontPath, { force: true }).catch(() => {});
  }
}

const firstLines = (message: string) => message.split("\n").slice(0, 3).join("; ");

async function exportFormat(
  project: FontProject,
  format: CompiledFormat,
  sources: Sources,
  outputPath: string,
  subset: SubsetOptions | undefined,
  allowExternal: boolean,
  autohint: boolean,
  removeOverlaps: boolean
): Promise<MultiFormatExportResult> {
  const result = { format, outputPath };
  const variable = isVariable(format);
  let built: CompiledFont | null = null;
  let reason = "";
  try {
    built = compile(project, format, subset, autohint, removeOverlaps);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const why = variable ? firstLines(message) : message;
    if (!variable || !allowExternal || format === "variable-otf") return { ...result, ok: false, compiler: "ductus", error: why };
    reason = `Built-in variable font compiler could not merge the masters (${why}); used an external compiler instead`;
  }

  const skipped = built?.report.unsupportedFeatures ?? [];
  if (skipped.length > 0) {
    const examples = skipped.length > 1 ? `${skipped[0]}, ...` : skipped[0];
    reason = `Built-in compiler skipped ${skipped.length} feature statement(s) (${examples}); used an external compiler instead`;
  }
  // Outside compilers make variable fonts with TrueType outlines only
  if (allowExternal && reason !== "" && format !== "variable-otf") {
    const external = await compileExternally(sources, format, outputPath);
    if (external.ok || !built || variable) return { ...result, ...external, warnings: [reason] };
  }

  const { bytes, report } = built!;
  await fs.writeFile(outputPath, bytes);
  const warnings = [...report.warnings];
  if (skipped.length > 0) {
    warnings.push(`Built-in compiler skipped feature statements: ${skipped.join("; ")}${allowExternal ? " (no external compiler available)" : ""}`);
  }
  return { ...result, ok: true, compiler: "ductus", ...(warnings.length > 0 && { warnings }) };
}

/**
 * Multi-format font exporter. Writes UFO v3 and .designspace sources first.
 * TTF, OTF, WOFF2 and variable fonts come from the built-in compiler, which
 * needs no Python or Rust tools. Only with `externalForUnsupportedFeatures`,
 * when the features need FEA syntax it skips or the masters cannot be merged
 * into a variable font, are fontc and then the bundled Python fontTools
 * compiler used if installed.
 */
export async function compileAllFormats(
  project: FontProject,
  outputDir: string,
  formats: ExportFormat[],
  { externalForUnsupportedFeatures = false, subset, autohint = false, removeOverlaps = false }: CompileAllFormatsOptions = {}
): Promise<MultiFormatExportResult[]> {
  const allowExternal = externalForUnsupportedFeatures && subset === undefined;
  const needsUfo = formats.includes("ufo") || allowExternal;
  const ufo = needsUfo ? await writeUfoSources(project, outputDir) : null;
  const designspacePath = ufo?.designspacePath ?? "";
  const defaultIndex = project.masters.findIndex(({ id }) => id === defaultMasterId(project));
  const sources: Sources = { designspacePath, defaultUfoPath: ufo?.ufoDirs[Math.max(defaultIndex, 0)] ?? "" };
  const results: MultiFormatExportResult[] = [];
  for (const format of formats) {
    if (format === "ufo") {
      results.push({ format, ok: true, outputPath: designspacePath, compiler: "ufo" });
      continue;
    }
    if (format === "glyphs") {
      const outputPath = path.join(outputDir, `${fileSegment(project.familyName)}.glyphs`);
      await fs.writeFile(outputPath, serializeGlyphs(project), "utf8");
      results.push({ format, ok: true, outputPath, compiler: "glyphs" });
      continue;
    }
    const outputPath = path.join(outputDir, outputName(project, format));
    results.push(await exportFormat(project, format, sources, outputPath, subset, allowExternal, autohint, removeOverlaps));
  }
  return results;
}
