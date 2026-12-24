/** Static fonts. Pure TypeScript plus the native core, with no Node built-ins. */
import type { FontProject } from "@ductus/shared";
import { compileCffOutlines } from "./glyphs/cff.js";
import { compileTrueTypeOutlines } from "./glyphs/glyf.js";
import { compileResult, type CompileOptions, type CompileOTFOptions, type CompileResult } from "./options.js";
import { assembleSfnt, SFNT_VERSION } from "./sfnt.js";
import { buildStaticFont } from "./static-font.js";

const DEFAULT_TOLERANCE = 1;

/** `quadraticTolerance`, or the default with a warning when it is not a positive number. */
export function curveTolerance({ quadraticTolerance = DEFAULT_TOLERANCE }: CompileOptions, warnings: string[]): number {
  if (Number.isFinite(quadraticTolerance) && quadraticTolerance > 0) return quadraticTolerance;
  warnings.push(`Invalid quadraticTolerance ${String(quadraticTolerance)}; using ${DEFAULT_TOLERANCE} font unit instead`);
  return DEFAULT_TOLERANCE;
}

/** Compiles a project's default master into a TrueType font (.ttf). */
export function compileTTF(project: FontProject, options: CompileOptions = {}): CompileResult {
  const { tables, report } = buildStaticFont(project, options, (p, warnings) =>
    compileTrueTypeOutlines(p, curveTolerance(options, warnings), warnings)
  );
  return compileResult(assembleSfnt(tables), report, options.validate);
}

/**
 * Compiles a project's default master into an OpenType font with CFF
 * (PostScript) outlines (.otf). Components are drawn out, cubic curves are
 * kept as they are, and coordinates are rounded to integers.
 */
export function compileOTF(project: FontProject, options: CompileOTFOptions = {}): CompileResult {
  const { tables, report } = buildStaticFont(project, options, compileCffOutlines);
  return compileResult(assembleSfnt(tables, SFNT_VERSION.cff), report, options.validate);
}
