/** All accented letters that the font has the parts for, and what is said about the others. */
import { buildAllComposites, DIACRITIC_RECIPES, type BuiltComposites } from "@ductus/font-engine";
import type { FontProject } from "@ductus/shared";
import type { StudioAction } from "../state/project-store";
import { showAlert } from "./alert";

const MOST_LISTED = 12;
const CHARACTERS = new Map(DIACRITIC_RECIPES.map(({ name, unicode }) => [name, String.fromCodePoint(unicode)]));
const letters = (count: number) => `${count} ${count === 1 ? "letter" : "letters"}`;

/** Which part keeps which letters from being built, the one that keeps most of them first. */
export function missingByPart({ incomplete }: Pick<BuiltComposites, "incomplete">): string[] {
  const byPart = new Map<string, string[]>();
  for (const { name, needs } of incomplete) for (const part of needs) byPart.set(part, [...(byPart.get(part) ?? []), CHARACTERS.get(name) ?? name]);
  return [...byPart]
    .sort(([, a], [, b]) => b.length - a.length)
    .map(([part, needed]) => `${part}: ${needed.slice(0, MOST_LISTED).join(" ")}${needed.length > MOST_LISTED ? ` and ${needed.length - MOST_LISTED} more` : ""}`);
}

export function buildAccents(project: FontProject, dispatch: (action: StudioAction) => void): void {
  const result = buildAllComposites(project);
  const { built, drawn, incomplete } = result;
  const message = [
    built.length > 0 ? `Built ${letters(built.length)}` : "No letter was built",
    ...(drawn.length > 0 ? [`${letters(drawn.length)} had a drawing and ${drawn.length === 1 ? "was" : "were"} left as ${drawn.length === 1 ? "it was" : "they were"}`] : []),
    ...(incomplete.length > 0 ? [`${letters(incomplete.length)} ${incomplete.length === 1 ? "lacks" : "lack"} a part`] : [])
  ].join(". ");
  if (built.length > 0) dispatch({ type: "COMMIT_PROJECT", project: result.project, message });
  else dispatch({ type: "SET_STATUS", message });
  if (incomplete.length > 0) void showAlert("Some Letters Were Not Built", `${message}.\n\nThese parts are missing, with the letters that need them:\n${missingByPart(result).slice(0, MOST_LISTED).join("\n")}`, false);
}
