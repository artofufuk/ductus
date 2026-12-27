/**
 * The states of a font that undo or redo goes back to. Only the newest one is
 * there as a whole; of each before it there is what the next one changed. As
 * whole fonts, a hundred steps of a large one would be lists of a hundred times
 * all its glyphs.
 */
import type { FontProject, GlyphData } from "@ductus/shared";
import { isPacked, putAway } from "@ductus/font-engine";

/** What leads from one state to the one before it. */
interface Step {
  /** The older state without its glyphs. */
  font: FontProject;
  /** The glyphs that were others, or that the newer state does not have. */
  glyphs: ReadonlyMap<string, GlyphData>;
  /** The names in order, where they are not those of the newer state. */
  names: readonly string[] | null;
  /** About how much memory `glyphs` take once their outlines are text. */
  bytes: number;
}

export interface History {
  newest: FontProject | null;
  steps: readonly Step[];
}

export const NO_HISTORY: History = { newest: null, steps: [] };

const MOST_STEPS = 100;
/** Steps that stay however large they are. */
const LEAST_STEPS = 3;
/** Scaling all letters of a Latin font is a megabyte, and of a Chinese one a hundred. */
const MOST_BYTES = 64_000_000;
const GLYPH_BYTES = 1100;
const POINT_BYTES = 8;

const NO_GLYPHS: FontProject["glyphs"] = {};

const bytesOf = (glyph: GlyphData): number =>
  [glyph, ...Object.values(glyph.layers ?? {})].reduce((sum, drawing) => (isPacked(drawing) ? sum : drawing.contours.reduce((bytes, { nodes }) => bytes + nodes.length * POINT_BYTES, sum)), GLYPH_BYTES);

function stepBack(newer: FontProject, older: FontProject): Step {
  const names = Object.keys(older.glyphs);
  const newerNames = Object.keys(newer.glyphs);
  const glyphs = new Map<string, GlyphData>();
  let bytes = 0;
  for (const name of names) {
    const glyph = older.glyphs[name];
    if (glyph === newer.glyphs[name]) continue;
    glyphs.set(name, glyph);
    bytes += bytesOf(glyph);
  }
  const hasSameNames = names.length === newerNames.length && names.every((name, i) => name === newerNames[i]);
  return { font: { ...older, glyphs: NO_GLYPHS }, glyphs, names: hasSameNames ? null : names, bytes };
}

function olderState(newer: FontProject, { font, glyphs: changed, names }: Step): FontProject {
  const glyphs: FontProject["glyphs"] = {};
  for (const name of names ?? Object.keys(newer.glyphs)) glyphs[name] = changed.get(name) ?? newer.glyphs[name];
  return { ...font, glyphs };
}

function shortened(steps: readonly Step[]): readonly Step[] {
  let [first, bytes] = [steps.length, 0];
  // The newest state is one of them
  while (first > 0 && steps.length - first < MOST_STEPS - 1) {
    bytes += steps[first - 1].bytes;
    if (bytes > MOST_BYTES && steps.length - first >= LEAST_STEPS) break;
    first--;
  }
  return first === 0 ? steps : steps.slice(first);
}

/** The outlines of earlier states become text while nothing else is to be done. False when the time was up before the end. */
export function putAwayOutlines({ steps }: History, hasTime: () => boolean): boolean {
  for (let i = steps.length - 1; i >= 0; i--) {
    if (areAway.has(steps[i])) continue;
    for (const glyph of steps[i].glyphs.values()) {
      if (!hasTime()) return false;
      for (const drawing of [glyph, ...Object.values(glyph.layers ?? {})]) if (!isPacked(drawing)) putAway(drawing);
    }
    areAway.add(steps[i]);
  }
  return true;
}

const areAway = new WeakSet<Step>();

export function remember(history: History, project: FontProject): History {
  const { newest, steps } = history;
  return { newest: project, steps: newest ? shortened([...steps, stepBack(project, newest)]) : [] };
}

/** The history without its newest state, which the caller has taken. */
export function withoutNewest({ newest, steps }: History): History {
  if (!newest || steps.length === 0) return NO_HISTORY;
  return { newest: olderState(newest, steps[steps.length - 1]), steps: steps.slice(0, -1) };
}
