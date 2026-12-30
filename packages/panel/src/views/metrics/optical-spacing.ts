/** Room on both sides of letters by their kind: straight, round or diagonal. */
import { applyMetricsKeys, hasOutline, partUsers, placeGlyph } from "@ductus/font-engine";
import type { FontProject } from "@ductus/shared";
import type { MenuOption } from "../../components/MenuSelect";
import { sideBounds } from "../../lib/outlines";
import { activeDrawing } from "../../state/project-store";

export type Scope = "all" | "upper" | "lower" | "figures" | "chosen" | "selected";

export const SCOPES: MenuOption[] = [
  { value: "all", label: "All Drawn Glyphs" },
  { value: "upper", label: "Uppercase (A–Z)" },
  { value: "lower", label: "Lowercase (a–z)" },
  { value: "figures", label: "Figures (0–9)" },
  { value: "selected", label: "Selected Glyph" }
];

const CHARACTERS: Partial<Record<Scope, RegExp>> = { upper: /^[A-ZÇĞİÖŞÜ]$/, lower: /^[a-zçğıöşü]$/, figures: /^[0-9]$/ };

/** In units, but for `round`, `diagonal` and `bias`, which are percent. */
export interface OpticalSpacing {
  /** Beside a straight stem. */
  base: number;
  /** Of `base`, beside a round side. */
  round: number;
  /** Of `base`, beside a diagonal or open side. */
  diagonal: number;
  /** For every side. */
  delta: number;
  /** No side has less. */
  floor: number;
  /** More on the left, and as much less on the right. */
  bias: number;
}

export const STANDARD_SPACING: OpticalSpacing = { base: 60, round: 68, diagonal: 38, delta: 0, floor: 10, bias: 0 };

const LEAST_WIDTH = 20;

const ROUND_LEFT = new Set("OCGQSocedqgas0689");
const ROUND_RIGHT = new Set("ODPBRQSobpes03689");
const DIAGONAL_LEFT = new Set("AVWYXTZvwyxz47");
const DIAGONAL_RIGHT = new Set("AVWYXKTLZvwyxkz7");

/** With the letters that are chosen in the sheet, where there are several. */
export const scopesWith = (chosen: readonly string[]): MenuOption[] =>
  chosen.length < 2 ? SCOPES : [...SCOPES.slice(0, -1), { value: "chosen", label: `Chosen Letters (${new Set(chosen).size})` }, ...SCOPES.slice(-1)];

/** Names of the drawn letters that `scope` means. */
export function lettersIn(project: FontProject, scope: Scope, selected: string, chosen: readonly string[] = []): string[] {
  const isChosen = new Set(chosen);
  const characters = CHARACTERS[scope];
  return Object.values(project.glyphs)
    .filter((glyph) => glyph.name !== ".notdef" && glyph.name !== "space")
    .filter(({ name, character }) => (scope === "selected" ? name === selected : scope === "chosen" ? isChosen.has(name) : !characters || characters.test(character ?? "")))
    .filter((glyph) => hasOutline(activeDrawing(project, glyph)))
    .map(({ name }) => name);
}

interface Place {
  shift: number;
  advanceWidth: number;
}

/** The letters with an outline of their own where `placeOf` puts them, from their box and width. */
function placed(project: FontProject, names: readonly string[], placeOf: (sides: { minX: number; maxX: number }, letter: string, advanceWidth: number) => Place): FontProject {
  const masterId = project.activeMasterId;
  const users = partUsers(project, masterId);
  return names.reduce((font, name) => {
    const glyph = font.glyphs[name];
    const { contours, advanceWidth } = activeDrawing(font, glyph);
    const sides = sideBounds(font, contours);
    return sides ? placeGlyph(font, name, placeOf(sides, glyph.character ?? name, advanceWidth), masterId, users) : font;
  }, project);
}

/** The font with these letters spaced, and those whose metrics keys follow them. Values are multiples of `grid`. */
export function spacedOptically(project: FontProject, names: readonly string[], { base, round, diagonal, delta, floor, bias }: OpticalSpacing, grid: number): { project: FontProject; changed: number } {
  const snap = (value: number) => Math.round(value / grid) * grid;
  const next = placed(project, names, ({ minX, maxX }, letter) => {
    const side = (isRound: boolean, isDiagonal: boolean, share: number) => Math.max(floor, snap(base * (isRound ? round / 100 : isDiagonal ? diagonal / 100 : 1) * share + delta));
    const left = side(ROUND_LEFT.has(letter), DIAGONAL_LEFT.has(letter), 1 + bias / 100);
    const right = side(ROUND_RIGHT.has(letter), DIAGONAL_RIGHT.has(letter), 1 - bias / 100);
    return { shift: Math.round(left - minX), advanceWidth: Math.max(LEAST_WIDTH, snap(Math.round(maxX - minX) + left + right)) };
  });
  const followed = applyMetricsKeys(next, undefined, project.activeMasterId);
  return { project: followed.project, changed: new Set([...names, ...followed.changed]).size };
}

/** The font with each of these letters in the middle of its width. */
export const centered = (project: FontProject, names: readonly string[]): FontProject =>
  placed(project, names, ({ minX, maxX }, _letter, advanceWidth) => ({ shift: Math.round(Math.round(Math.max(0, advanceWidth - (maxX - minX)) / 2) - minX), advanceWidth }));
