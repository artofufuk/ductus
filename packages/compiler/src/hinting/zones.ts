/** Alignment zones and usual stem widths of a font: those of the master, or what its letters say. */
import type { AlignmentZone, FontProject, GlyphContour, MasterHinting } from "@ductus/shared";
import { decomposedContours } from "../glyphs/components.js";
import { findEdges, findStems, type RingPoint } from "./edges.js";

export interface Hinting extends Pick<MasterHinting, "largestSize" | "roundUpBelow" | "blueScale" | "blueShift" | "blueFuzz"> {
  /** By position; those with a negative overshoot catch the feet of letters, the others their heads. */
  zones: AlignmentZone[];
  /** The usual thickness of level strokes first, then others that are frequent. */
  horizontalStems: number[];
  verticalStems: number[];
}

/** Whether a zone catches the feet of letters. */
export const isFootZone = ({ position, overshoot }: AlignmentZone) => overshoot < 0 || (overshoot === 0 && position <= 0);

/** As a part of the em. */
const SHORTEST_EDGE = 0.018;
const WIDEST_STEM = 0.26;
const FARTHEST_OVERSHOOT = 0.034;
/** Adobe's limits: seven zones for heads and the baseline, five for other feet. */
const MOST_HEADS = 6;
const MOST_FEET = 5;
const MOST_STEMS = 6;

/** The outline with its control points, in whole units as it is written. */
export function controlRing({ nodes }: GlyphContour): RingPoint[] {
  return nodes.flatMap((node, i) => {
    const next = nodes[(i + 1) % nodes.length];
    const points: RingPoint[] = [{ x: Math.round(node.x), y: Math.round(node.y) }];
    if (node.degree === 3) points.push({ x: Math.round(node.outX), y: Math.round(node.outY) }, { x: Math.round(next.inX), y: Math.round(next.inY) });
    if (node.degree === 2) points.push({ x: Math.round(node.outX), y: Math.round(node.outY) });
    return points;
  });
}

export const shortestEdge = (unitsPerEm: number) => SHORTEST_EDGE * unitsPerEm;
export const widestStem = (unitsPerEm: number) => WIDEST_STEM * unitsPerEm;

/** The most frequent of `values`, where those within `reach` count as one; more of them if they are frequent, too. */
function usual(values: number[], reach: number, most: number): number[] {
  const sorted = [...values].sort((a, b) => a - b);
  const groups: number[][] = [];
  for (const value of sorted) {
    const last = groups[groups.length - 1];
    if (last && value - last[0] <= reach) last.push(value);
    else groups.push([value]);
  }
  const atLeast = Math.max(2, values.length * 0.06);
  const ranked = groups.sort((a, b) => b.length - a.length).filter((group, i) => i === 0 || group.length >= atLeast);
  return ranked.slice(0, most).map((group) => Math.round(group[Math.floor(group.length / 2)]));
}

/** Zones and stems as they are measured. */
export function automaticHinting(project: FontProject): Hinting {
  const { unitsPerEm, xHeight, capHeight } = project.metrics;
  const em = unitsPerEm || 1000;
  const reach = FARTHEST_OVERSHOOT * em;
  const byName = new Map(Object.entries(project.glyphs));
  const heads: { at: number; isFlat: boolean; char: string }[] = [];
  const feet: typeof heads = [];
  const stems = { horizontal: [] as number[], vertical: [] as number[] };
  // Capitals and small letters set the lines; signs of other kinds have heights of their own
  const isCased = (glyph: { unicode: number | null }) => glyph.unicode !== null && /[\p{Lu}\p{Ll}\p{Nd}]/u.test(String.fromCodePoint(glyph.unicode));
  const usesCase = [...byName.values()].filter(isCased).length >= 12;
  for (const glyph of byName.values()) {
    if (usesCase && !isCased(glyph)) continue;
    const char = glyph.unicode === null ? "" : String.fromCodePoint(glyph.unicode);
    if (glyph.export === false || !/[\p{L}\p{Nd}]/u.test(char) || glyph.components.length > 0) continue;
    const contours = decomposedContours(glyph, byName, []).filter(({ closed, nodes }) => closed && nodes.length >= 2);
    const rings = contours.map(controlRing);
    if (rings.length === 0) continue;
    const level = findEdges(rings, 0, true, shortestEdge(em));
    const upright = findEdges(rings, 1, true, shortestEdge(em) * 2);
    for (const { width } of findStems(level, widestStem(em))) stems.horizontal.push(width);
    for (const { width } of findStems(upright, widestStem(em))) stems.vertical.push(width);
    const isFlat = ({ points: [[r, first], ...others] }: (typeof level)[number]) => {
      const last = others[others.length - 1]?.[1] ?? first;
      // A curve turns at its end points: its handles are level, and the next points leave at once
      return others.length === 1 && rings[r][first].y === rings[r][last].y;
    };
    const top = level.filter((edge) => !edge.isLower).sort((a, b) => b.at - a.at)[0];
    const bottom = level.filter((edge) => edge.isLower).sort((a, b) => a.at - b.at)[0];
    if (top) heads.push({ at: top.at, isFlat: isFlat(top), char });
    if (bottom) feet.push({ at: bottom.at, isFlat: isFlat(bottom), char });
  }

  /** Flat ends make a zone, and what rounds letters go beyond is its overshoot. */
  const zonesOf = (ends: typeof heads, sign: 1 | -1, wanted: number[]): AlignmentZone[] => {
    const flats = usual(ends.filter(({ isFlat }) => isFlat).map(({ at }) => at), Math.max(2, 0.004 * em), 8);
    const zones: AlignmentZone[] = [];
    for (const position of [...wanted, ...flats]) {
      if (zones.some((zone) => position * sign >= zone.position * sign - reach / 2 && position * sign <= (zone.position + zone.overshoot) * sign + reach / 2)) continue;
      const beyond = ends.filter(({ at }) => (at - position) * sign >= 0 && (at - position) * sign <= reach).map(({ at }) => at);
      if (beyond.length < Math.max(1, wanted.includes(position) ? 1 : ends.length * 0.05)) continue;
      // What most round letters do, whatever a few go beyond
      const rounds = beyond.map((at) => (at - position) * sign).filter((by) => by > 1).sort((a, b) => a - b);
      const farthest = rounds.length === 0 ? 0 : rounds[Math.floor((rounds.length - 1) * 0.8)];
      zones.push({ position: Math.round(position), overshoot: sign * Math.round(farthest) + 0 });
    }
    return zones;
  };
  const nonZero = (height: number) => (Number.isFinite(height) && height > 0 ? [height] : []);
  const top = zonesOf(heads, 1, [...nonZero(xHeight), ...nonZero(capHeight)]).slice(0, MOST_HEADS);
  const bottom = zonesOf(feet, -1, [0]).slice(0, MOST_FEET + 1);
  const near = Math.max(2, 0.006 * em);
  return {
    zones: apart([...top, ...bottom]),
    horizontalStems: usual(stems.horizontal, near, MOST_STEMS),
    verticalStems: usual(stems.vertical, near, MOST_STEMS),
  };
}

const range = ({ position, overshoot }: AlignmentZone): [number, number] => [Math.min(position, position + overshoot), Math.max(position, position + overshoot)];

/** Zones in order that do not touch, as every rasterizer expects them. */
function apart(zones: readonly AlignmentZone[]): AlignmentZone[] {
  const kept: AlignmentZone[] = [];
  for (const zone of [...zones].sort((a, b) => range(a)[0] - range(b)[0])) {
    const last = kept[kept.length - 1];
    if (!last || range(zone)[0] > range(last)[1] + 1) kept.push(zone);
  }
  return kept;
}

/** What a font is hinted with. `own` are the values that somebody has set, which count before what is measured. */
export function resolveHinting(project: FontProject, own: MasterHinting | undefined = defaultHinting(project)): Hinting {
  const measured = own?.zones && own.horizontalStems && own.verticalStems ? null : automaticHinting(project);
  const numbers = (values: number[] | undefined, other: number[] | undefined) => (values ?? other ?? []).filter((value) => Number.isFinite(value) && value > 0).map(Math.round);
  const { largestSize, roundUpBelow, blueScale, blueShift, blueFuzz } = own ?? {};
  const given = Object.fromEntries(Object.entries({ largestSize, roundUpBelow, blueScale, blueShift, blueFuzz }).filter(([, value]) => typeof value === "number" && Number.isFinite(value) && value >= 0));
  return {
    ...given,
    zones: apart((own?.zones ?? measured?.zones ?? []).filter(({ position, overshoot }) => Number.isFinite(position) && Number.isFinite(overshoot))),
    horizontalStems: numbers(own?.horizontalStems, measured?.horizontalStems),
    verticalStems: numbers(own?.verticalStems, measured?.verticalStems),
  };
}

/** The settings of the master that the font is compiled from. */
function defaultHinting({ masters = [], axes = [] }: FontProject): MasterHinting | undefined {
  const atDefault = masters.find(({ location }) => axes.every((axis) => (location[axis.tag] ?? axis.default) === axis.default));
  return (atDefault ?? masters[0])?.hinting;
}
