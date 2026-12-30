/**
 * Structural checks for a compiled sfnt (TrueType or CFF OpenType), in the
 * spirit of OTS and fontTools: table directory, checksums, and the tables the
 * built-in compiler writes. Never throws; work is bounded on hostile data.
 */
import { checkCff } from "./cff.js";
import { checkCmap } from "./cmap.js";
import { checkColr, checkCpal } from "./color.js";
import { OutOfBounds, Validation, WorkLimit, type ValidationReport } from "./context.js";
import { checkGlyf } from "./glyf.js";
import { checkGdef, checkLayout } from "./layout.js";
import { checkHead, checkHhea, checkMaxp, checkName, checkOS2, checkPost } from "./metadata.js";
import { checkContainer } from "./sfnt.js";
import { checkAvar, checkFvar, checkHvar, checkMvar, checkStat } from "./variations.js";

export type { Issue, ValidationReport } from "./context.js";

/** Checks by the table their problems are in; maxp comes first, since others need its glyph count. */
const CHECKS: readonly [table: string, check: (v: Validation) => void][] = [
  ["maxp", checkMaxp],
  ["head", checkHead],
  ["hhea", checkHhea],
  ["loca", checkGlyf],
  ["CFF ", checkCff],
  ["cmap", checkCmap],
  ["name", checkName],
  ["OS/2", checkOS2],
  ["post", checkPost],
  ["GDEF", checkGdef],
  ["GSUB", (v) => checkLayout(v, "GSUB")],
  ["GPOS", (v) => checkLayout(v, "GPOS")],
  ["CPAL", checkCpal],
  ["COLR", checkColr],
  ["fvar", checkFvar],
  ["avar", checkAvar],
  ["HVAR", checkHvar],
  ["MVAR", checkMvar],
  ["STAT", checkStat],
];

function runChecks(v: Validation): void {
  for (const [table, check] of CHECKS) {
    try {
      check(v);
    } catch (error) {
      if (error instanceof WorkLimit) {
        v.warn(table, "validation stopped early: work limit reached");
        return;
      }
      v.error(table, error instanceof OutOfBounds ? "data runs past the end of the table" : `could not be read (${String(error)})`);
    }
  }
}

/** Checks the structure of a compiled font (TTF or OTF) and returns every problem found. */
export function validateFont(bytes: Uint8Array): ValidationReport {
  const v = new Validation();
  try {
    if (checkContainer(v, bytes)) runChecks(v);
  } catch (error) {
    v.error("sfnt", `could not be read (${String(error)})`);
  }
  return { ok: v.errors.length === 0, errors: v.errors, warnings: v.warnings };
}
