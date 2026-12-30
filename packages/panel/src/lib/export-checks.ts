/** What there is to know about a font before it is exported: what goes wrong in other programs, and what somebody may want to look at. */
import type { FontProject, QADiagnostic } from "@ductus/shared";
import { isDrawn } from "../state/project-store";
import { groupedProblems, problemText } from "./problem-texts";
import { warningLetter } from "./warnings";

export interface ExportCheck {
  /** "critical": the font may not work. "suggestion": it works, and may be meant so. */
  level: "critical" | "suggestion";
  text: string;
  /** The letter that it is about, and how that is shown. */
  glyphName?: string;
  letter?: string;
}

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function exportChecks(project: FontProject, findings: readonly QADiagnostic[]): ExportCheck[] {
  const checks: ExportCheck[] = [];
  const isLeftOut = (name?: string) => name !== undefined && project.glyphs[name]?.export === false;
  for (const problem of groupedProblems(findings)) {
    // Notes are for the Problems panel, and a letter that is not in the font spoils nothing
    if (problem.severity === "info" || isLeftOut(problem.glyphName)) continue;
    checks.push({
      level: problem.severity === "error" ? "critical" : "suggestion",
      text: problemText(problem),
      ...(problem.glyphName && { glyphName: problem.glyphName, letter: warningLetter(project, problem) })
    });
  }
  if (!project.familyName.trim()) checks.push({ level: "critical", text: "The family has no name" });
  let [empty, leftOut] = [0, 0];
  for (const glyph of Object.values(project.glyphs)) {
    if (glyph.export === false) leftOut++;
    else if (typeof glyph.unicode === "number" && glyph.unicode >= 0 && glyph.unicode <= 0x10ffff && !/[\p{Z}\p{C}\p{Default_Ignorable_Code_Point}]/u.test(String.fromCodePoint(glyph.unicode)) && !isDrawn(project, glyph)) empty++;
  }
  if (empty > 0) checks.push({ level: "suggestion", text: `${count(empty, "letter")} without a drawing` });
  if (leftOut > 0) checks.push({ level: "suggestion", text: `${count(leftOut, "letter")} left out of the font, as you have set` });
  const unsaid = [["designer", "designer"], ["copyright", "copyright"], ["license", "license"]].filter(([key]) => !String(project[key as "designer"] ?? "").trim()).map(([, name]) => name);
  if (unsaid.length > 0) checks.push({ level: "suggestion", text: `The metadata names no ${unsaid.join(", no ")}` });
  return checks.sort((a, b) => Number(a.level === "suggestion") - Number(b.level === "suggestion"));
}
