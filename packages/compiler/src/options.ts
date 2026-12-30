/** Options and reports of the compilers. */
import type { SubsetOptions, SubsetReport } from "./subset.js";
import { validateFont, type ValidationReport } from "./validate/index.js";

export interface CompileOTFOptions {
  includeKerning?: boolean;
  includeMarks?: boolean;
  /** GPOS mkmk (mark-to-mark) from anchors on mark glyphs; defaults to includeMarks. */
  includeMarkToMark?: boolean;
  /** Cursive attachment from the anchors `entry` and `exit`. By default with includeMarks, unless `features` has a `curs` of its own. */
  includeCursive?: boolean;
  /** Vertical kerning. By default the same as includeKerning. */
  includeVerticalKerning?: boolean;
  /**
   * OpenType feature source (FEA), for example from @ductus/font-engine
   * generateFeatures(). Its substitutions are compiled into GSUB and its pair
   * positioning into GPOS; see CompileReport.unsupportedFeatures for
   * statements the built-in compiler skipped. Positioning in kern, mark and
   * mkmk is taken from the project's kerning and anchors instead whenever
   * includeKerning, includeMarks and includeMarkToMark build those features.
   */
  features?: string;
  /**
   * Compile only these characters and glyphs, with the glyphs they need
   * (components, GSUB outputs while features are kept); see subsetProject().
   */
  subset?: SubsetOptions | undefined;
  /** Write the fills of contours as layers of a color font (COLR and CPAL). Default true. */
  includeColor?: boolean;
  /** Hint the letters: stem hints in CFF outlines, instructions for the height of
   * letters in TrueType ones. Default false. In a variable font the hints follow
   * its masters.
   */
  autohint?: boolean;
  /** Share repeated charstring sequences through CFF / CFF2 global subroutines. Default true. */
  subroutinize?: boolean;
  /** Remove overlapping contours with exact cubic-Bezier nonzero-winding union on static fonts. Default false. */
  removeOverlaps?: boolean;
  /** Check the compiled font with validateFont(); see CompileReport.validation. Default true. */
  validate?: boolean;
  /** Leave `line N:` prefixes out of feature diagnostics when compiled features differ from the editor. */
  omitFeatureLineNumbers?: boolean;
}

export interface CompileOptions extends CompileOTFOptions {
  format?: "ttf";
  /** How far, in font units, quadratic curves may stray from the cubic ones drawn. Default 1. */
  quadraticTolerance?: number;
}

const DEFAULT_TOLERANCE = 1;
const technicalWarnings = new WeakMap<string[], Set<string>>();

/** Records a technical compiler warning that stays in `report.warnings` but is omitted from `report.exportNotes`. */
export function addTechnicalWarning(warnings: string[], message: string): void {
  warnings.push(message);
  let set = technicalWarnings.get(warnings);
  if (!set) {
    set = new Set<string>();
    technicalWarnings.set(warnings, set);
  }
  set.add(message);
}

/** Actionable compiler warnings from `warnings`, excluding entries marked as technical. */
export function exportNotesOf(warnings: readonly string[]): string[] {
  const set = technicalWarnings.get(warnings as string[]);
  return set ? warnings.filter((w) => !set.has(w)) : [...warnings];
}

/** `quadraticTolerance`, or the default with a warning when it is not a positive number. */
export function curveTolerance({ quadraticTolerance = DEFAULT_TOLERANCE }: CompileOptions, warnings: string[]): number {
  if (Number.isFinite(quadraticTolerance) && quadraticTolerance > 0) return quadraticTolerance;
  addTechnicalWarning(warnings, `Invalid quadraticTolerance ${String(quadraticTolerance)}; using ${DEFAULT_TOLERANCE} font unit instead`);
  return DEFAULT_TOLERANCE;
}

export interface CompileReport {
  glyphCount: number;
  kerningPairs: number;
  warnings: string[];
  /** Author-actionable warnings suitable for showing after export. */
  exportNotes?: string[];
  /** Number of GSUB lookups compiled from `features`. */
  substitutionLookups: number;
  /** Number of GPOS lookups compiled from `features` (data lookups not counted). */
  positioningLookups: number;
  /** FEA statements that were not compiled (empty when everything was). */
  unsupportedFeatures: string[];
  /** What a `subset` kept and left out; absent without one. */
  subset?: SubsetReport;
  /** validateFont() on the compiled bytes; absent with `validate: false`. */
  validation?: ValidationReport;
}

export interface CompileResult<R extends CompileReport = CompileReport> {
  bytes: Uint8Array;
  report: R;
}

/** The compiled font, checked with validateFont() unless `validate` is false. */
export function compileResult<R extends CompileReport>(bytes: Uint8Array, report: R, validate = true): CompileResult<R> {
  return { bytes, report: validate ? { ...report, validation: validateFont(bytes) } : report };
}
