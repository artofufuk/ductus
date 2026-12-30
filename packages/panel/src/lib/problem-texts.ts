/** What a problem of a letter means, and what can be done about it, in words of somebody who draws letters. */
import type { QADiagnostic } from "@ductus/shared";
import { diagnosticErrorCode } from "./diagnostic-codes";

/** What is wrong, and what to look at. Nothing here is done by itself. */
const TEXTS: Record<QADiagnostic["code"], readonly [what: string, advice: string]> = {
  OPEN_CONTOUR: ["The path is open", "A font has only closed paths. Join the two loose ends, after a look at where they are."],
  WRONG_WINDING: ["The path runs the wrong way", "The direction decides what is filled and what is a hole. Auto-Fix turns it around."],
  MISSING_EXTREMA: ["A curve has no node at its outermost point", "A node there gives sharper letters on screens. Auto-Fix adds it without changing the shape."],
  ZERO_LENGTH_SEGMENT: ["Two nodes lie on each other", "Take one of them out, after a look at the handles of both."],
  NEGATIVE_ADVANCE: ["The advance width is below zero", "The next letter would begin behind this one. Give it another width in Metrics."],
  MASTER_CONTOUR_MISMATCH: ["The masters have different numbers of paths", "Nothing can lie between them. Compare how many paths there are, and their order."],
  MASTER_NODE_MISMATCH: ["The masters have different numbers of nodes", "Compare the same path in all masters, and add the nodes that are missing."],
  MASTER_SEGMENT_MISMATCH: ["The masters have a line where another has a curve", "Compare the segments, and the node that the path starts with."],
  MASTER_ANCHOR_MISMATCH: ["The masters have different anchors", "Compare their names, and add those that are missing."],
  MISSING_COMPONENT_BASE: ["A letter that this one is made of is not in the font", "Bring that letter back, or draw this one by itself."],
  SELF_INTERSECTION: ["The outline crosses itself", "Look closely whether that is meant. Unite in the Outline panel makes one outline of it."],
  OFF_GRID: ["A node lies between whole units", "The font rounds it when it is exported. Look at the shape before you round it yourself."],
  EMPTY_GLYPH: ["The letter has no drawing", "A space may be empty. Other letters need a drawing."],
  KINK: ["A smooth node has a small corner", "Bring its two handles into one line where the curve should be smooth."],
  LONG_HANDLE: ["A handle is too long", "The curve can bulge there. Look at it, and make the handle shorter."],
  MASTER_KINK: ["A corner comes up between two masters", "Look at the styles between them, and bring the handles of both masters into the same direction."],
  SMART_MISMATCH: ["The extremes of a smart part do not fit together", "They need the same nodes. Compare them with the part itself."],
  DUPLICATE_UNICODE: ["Two letters have the same character", "Only one of them can be typed. Decide which one, and give the other one another character or none."]
};

/** Problems of one kind in one letter, which are one row. The first stands for all of them. */
export interface Problem extends QADiagnostic {
  places: QADiagnostic[];
}

export const isSameProblem = (a: QADiagnostic, b: QADiagnostic) => a.glyphName === b.glyphName && a.code === b.code;

export function groupedProblems(findings: readonly QADiagnostic[]): Problem[] {
  const byKind = new Map<string, Problem>();
  for (const finding of findings) {
    const key = `${finding.glyphName ?? ""} ${finding.code}`;
    const known = byKind.get(key);
    if (known) known.places.push(finding);
    else byKind.set(key, { ...finding, places: [finding] });
  }
  return [...byKind.values()];
}

const LEVELS = { error: "Error", warning: "Warning", info: "Note" } as const;
const MOST_PLACES = 6;

/** Contours and nodes are counted from 1, as everybody does who looks at a drawing. */
const placeOf = ({ contourIndex, nodeIndex }: QADiagnostic) =>
  [contourIndex != null && contourIndex >= 0 ? `path ${contourIndex + 1}` : "", nodeIndex != null && nodeIndex >= 0 ? `node ${nodeIndex + 1}` : ""].filter(Boolean).join(", ");

/** One line for the list. */
export const problemText = ({ code, message, places }: QADiagnostic & { places?: readonly QADiagnostic[] }): string =>
  `${TEXTS[code]?.[0] ?? message}${places && places.length > 1 ? ` in ${places.length} places` : ""}`;

/** The window that a click on the line opens. */
export function explainProblem(problem: QADiagnostic, places: readonly QADiagnostic[], letter: string): { title: string; text: string } {
  const [what, advice] = TEXTS[problem.code] ?? [problem.message, ""];
  const where = [...new Set(places.map(placeOf).filter(Boolean))];
  const more = where.length - MOST_PLACES;
  return {
    title: `${LEVELS[problem.severity]}${letter ? ` in ${letter}` : ""}`,
    text: [
      `${what}.`,
      advice,
      where.length > 0 ? `Where: ${where.slice(0, MOST_PLACES).join("; ")}${more > 0 ? `; and ${more} more` : ""}.` : "",
      `Details: ${diagnosticErrorCode(problem.code, problem.severity)}. ${problem.message}`
    ].filter(Boolean).join("\n\n")
  };
}
