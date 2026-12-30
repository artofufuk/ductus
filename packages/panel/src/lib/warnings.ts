/** The findings about a font that the bar at the top counts. */
import { addExtremesWithSplits, checkCompatibility, contourArea, correctDirection, defaultMasterId, masterLayer, outlineOf, roundContours, withLayer } from "@ductus/font-engine";
import type { FontProject, GlyphData, QADiagnostic } from "@ductus/shared";
import type { StudioAction } from "../state/project-store";
import { isEqual } from "./is-equal";
import { writeChangesBack } from "./write-back";

const FIXABLE = new Set(["WRONG_WINDING", "MISSING_EXTREMA", "NEGATIVE_ADVANCE"]);

export function canFix(issue: QADiagnostic): issue is QADiagnostic & { glyphName: string } {
  return Boolean(issue.glyphName) && FIXABLE.has(issue.code);
}

/** Spaces, unencoded letters and missing glyphs are identified by name. */
export function warningLetter(project: FontProject, { glyphName }: QADiagnostic): string {
  return glyphName ? project.glyphs[glyphName]?.character?.trim() || glyphName : "";
}

/** Errors and warnings, of which each contour has one of a kind however many of its points are concerned. */
export function warningsOf(findings: readonly QADiagnostic[]): QADiagnostic[] {
  const seen = new Set<string>();
  return findings.filter(({ severity, glyphName, code, contourIndex }) => {
    if (severity !== "error" && severity !== "warning") return false;
    const key = `${glyphName ?? ""}|${code}|${contourIndex ?? ""}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Equal node counts alone do not tell whether the same segments were split or run the same way. */
function repairedGlyph(project: FontProject, glyph: GlyphData): GlyphData | null {
  const base = defaultMasterId(project);
  const ids = [base, ...Object.keys(glyph.layers ?? {}).filter((id) => id !== base)];
  let reference: { splits: number[][]; directions: number[] } | undefined;
  let next = glyph;
  for (const id of ids) {
    const layer = masterLayer(project, glyph.name, id)!;
    const before = outlineOf(layer);
    const { contours: withExtremes, splits } = addExtremesWithSplits(correctDirection(before));
    const contours = roundContours(withExtremes);
    if (ids.length > 1) {
      const directions = contours.map((contour) => contour.closed ? Math.sign(contourArea(contour)) : 0);
      if (reference && (!isEqual(reference.splits, splits) || !isEqual(reference.directions, directions))) return null;
      reference = { splits, directions };
    }
    const advanceWidth = Math.max(0, layer.advanceWidth);
    if (advanceWidth !== layer.advanceWidth || !isEqual(before, contours)) {
      next = withLayer(project, next, id, { ...layer, advanceWidth, contours });
    }
  }
  return next;
}

/** Try each letter as a whole. A rejected edit never reaches the project or its undo history. */
export function withoutWarnings(project: FontProject, warnings: readonly QADiagnostic[]) {
  const names = new Set(warnings.filter(canFix).map(({ glyphName }) => glyphName));
  const trial = { ...project, glyphs: { ...project.glyphs } };
  let count = 0;
  let skipped = 0;
  for (const name of names) {
    const glyph = project.glyphs[name];
    if (!glyph) continue;
    const next = repairedGlyph(project, glyph);
    if (next === glyph) continue;
    if (next) trial.glyphs[name] = next;
    if (!next || checkCompatibility(trial, name).some(({ severity }) => severity === "error")) {
      trial.glyphs[name] = glyph;
      skipped++;
    } else {
      count++;
    }
  }
  return { project: count ? trial : project, count, skipped };
}

export function fixWarnings(project: FontProject, warnings: readonly QADiagnostic[], dispatch: (action: StudioAction) => void) {
  const { project: next, count, skipped } = withoutWarnings(project, warnings);
  const fixed = count ? `Fixed ${count} ${count === 1 ? "letter" : "letters"}` : "No letters changed";
  const message = skipped ? `${fixed}. Left ${skipped} unchanged to keep masters compatible` : fixed;
  if (!count) {
    dispatch({ type: "SET_STATUS", message });
    return;
  }
  writeChangesBack(project, next);
  dispatch({ type: "COMMIT_PROJECT", project: next, message });
}
