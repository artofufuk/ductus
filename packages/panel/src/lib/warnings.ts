/** The findings about a font that the bar at the top counts. */
import { addExtremesWithSplits, checkCompatibility, contourArea, correctDirection, defaultMasterId, glyphNameForChar, masterLayer, outlineOf, roundContours, withLayer } from "@ductus/font-engine";
import type { FontProject, GlyphContour, GlyphData, QADiagnostic } from "@ductus/shared";
import type { StudioAction } from "../state/project-store";
import { isEqual } from "./is-equal";
import { writeChangesBack } from "./write-back";

const FIXABLE = new Set(["WRONG_WINDING", "MISSING_EXTREMA", "NEGATIVE_ADVANCE"]);

export function canFix(issue: QADiagnostic): issue is QADiagnostic & { glyphName: string } {
  return Boolean(issue.glyphName) && FIXABLE.has(issue.code);
}

/** The character, or the name where there is none to see or where it belongs to another letter. */
export function warningLetter(project: FontProject, { glyphName }: QADiagnostic): string {
  if (!glyphName) return "";
  const character = project.glyphs[glyphName]?.character?.trim();
  return character && (glyphNameForChar(project, character) ?? glyphName) === glyphName ? character : glyphName;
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

const isAlike = (all: readonly unknown[]) => all.every((own) => isEqual(own, all[0]));
const directionsOf = (contours: readonly GlyphContour[]) => contours.map((contour) => (contour.closed ? Math.sign(contourArea(contour)) : 0));

/**
 * `glyph` with as much put right as its masters allow: all of it, or without new
 * points, or only its widths. Equal node counts alone do not tell whether the
 * same segments were split or run the same way. A master that has no drawing yet
 * has no say, and one that did not fit before does not have to fit now.
 */
function repairedGlyph(project: FontProject, glyph: GlyphData): { glyph: GlyphData; isWhole: boolean } {
  const base = defaultMasterId(project);
  const drawings = [base, ...Object.keys(glyph.layers ?? {}).filter((id) => id !== base)].map((id) => {
    const layer = masterLayer(project, glyph.name, id)!;
    const before = outlineOf(layer);
    const turned = correctDirection(before);
    const { contours, splits } = addExtremesWithSplits(turned);
    return { id, layer, before, turned: roundContours(turned), whole: roundContours(contours), splits };
  });
  const drawn = drawings.filter(({ before }) => before.length > 0);
  const runAlike = isAlike(drawn.filter(({ turned }) => turned.length === drawn[0].turned.length).map(({ turned }) => directionsOf(turned)));
  const errorsIn = (own: GlyphData) => checkCompatibility({ ...project, glyphs: { [glyph.name]: own } }, glyph.name).filter(({ severity }) => severity === "error").length;
  const withOutlines = (key: "whole" | "turned" | "before") => {
    let next = glyph;
    for (const { id, layer, before, [key]: contours } of drawings) {
      const advanceWidth = Math.max(0, layer.advanceWidth);
      if (advanceWidth !== layer.advanceWidth || !isEqual(before, contours)) next = withLayer(project, next, id, { ...layer, advanceWidth, contours });
    }
    return next === glyph || errorsIn(next) <= errorsIn(glyph) ? next : null;
  };
  const whole = runAlike && isAlike(drawn.map(({ splits }) => splits)) ? withOutlines("whole") : null;
  if (whole) return { glyph: whole, isWhole: true };
  return { glyph: (runAlike && withOutlines("turned")) || withOutlines("before") || glyph, isWhole: false };
}

/** Tries each letter by itself. One that cannot be changed never reaches the project or its undo history. */
export function withoutWarnings(project: FontProject, warnings: readonly QADiagnostic[]) {
  const names = new Set(warnings.filter(canFix).map(({ glyphName }) => glyphName));
  const glyphs = { ...project.glyphs };
  let count = 0;
  let skipped = 0;
  for (const name of names) {
    if (!glyphs[name]) continue;
    const { glyph, isWhole } = repairedGlyph(project, glyphs[name]);
    if (glyph !== glyphs[name]) {
      glyphs[name] = glyph;
      count++;
    } else if (!isWhole) skipped++;
  }
  return { project: count ? { ...project, glyphs } : project, count, skipped };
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
