/** Static fonts. Pure TypeScript plus the native core, with no Node built-ins. */
import type { FontProject } from "@ductus/shared";
import { compileCffOutlines } from "./glyphs/cff.js";
import { compileTrueTypeOutlines } from "./glyphs/glyf.js";
import { compileResult, curveTolerance, type CompileOptions, type CompileOTFOptions, type CompileResult } from "./options.js";
import { assembleSfnt, SFNT_VERSION } from "./sfnt.js";
import { buildStaticFont } from "./static-font.js";

/** Compiles a project's default master into a TrueType font (.ttf). */
export function compileTTF(project: FontProject, options: CompileOptions = {}): CompileResult {
  const { tables, report } = buildStaticFont(project, options, (p, warnings, hinting, unhinted) =>
    compileTrueTypeOutlines(p, curveTolerance(options, warnings), warnings, undefined, hinting, unhinted, null, options.removeOverlaps ?? false)
  );
  return compileResult(assembleSfnt(tables), report, options.validate);
}

/**
 * Compiles a project's default master into an OpenType font with CFF
 * (PostScript) outlines (.otf). Components are drawn out, cubic curves are
 * kept as they are, and coordinates are rounded to integers.
 */
export function compileOTF(project: FontProject, options: CompileOTFOptions = {}): CompileResult {
  const { tables, report } = buildStaticFont(project, options, (p, warnings, hinting, unhinted) =>
    compileCffOutlines(p, warnings, hinting, unhinted, options.subroutinize ?? true, options.removeOverlaps ?? false)
  );
  return compileResult(assembleSfnt(tables, SFNT_VERSION.cff), report, options.validate);
}
