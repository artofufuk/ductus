/** The findings about a font that the bar at the top counts. */
import { addExtremes, correctDirection, roundContours } from "@ductus/font-engine";
import type { FontProject, QADiagnostic } from "@ductus/shared";
import { updateActiveGlyphLayers } from "../state/project-store";

const FIXABLE = new Set(["WRONG_WINDING", "MISSING_EXTREMA", "NEGATIVE_ADVANCE"]);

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

/** Corrects the letters with warnings that need no decision, and says how many there were. */
export function withoutWarnings(project: FontProject, warnings: readonly QADiagnostic[]): { project: FontProject; count: number } {
  const names = new Set(warnings.flatMap(({ glyphName, code }) => (glyphName && FIXABLE.has(code) ? [glyphName] : [])));
  const fixed = updateActiveGlyphLayers(project, names, (layer) => ({
    ...layer,
    advanceWidth: Math.max(0, layer.advanceWidth),
    contours: roundContours(correctDirection(addExtremes(layer.contours)))
  }));
  return { project: fixed, count: names.size };
}
