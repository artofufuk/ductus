/** Hints of a variable font: they are chosen in the default master, and their values follow the others. */
import type { AlignmentZone, GlyphContour } from "@ductus/shared";
import type { CharstringHints, StemEdges, StemHint } from "./postscript.js";
import { controlRing, isFootZone, type Hinting } from "./zones.js";

/** How far a zone may be from that of another master, as a part of the em. */
const FARTHEST = 0.15;

/** The zones and stems of `other` in the order and number of `base`, whose own stand in for what is not there. */
export function matchedHinting(base: Hinting, other: Hinting, unitsPerEm: number): Hinting {
  let last = -Infinity;
  const zones = base.zones.map((zone): AlignmentZone => {
    const near = other.zones
      .filter((own) => isFootZone(own) === isFootZone(zone) && own.position > last && Math.abs(own.position - zone.position) <= FARTHEST * unitsPerEm)
      .sort((a, b) => Math.abs(a.position - zone.position) - Math.abs(b.position - zone.position))[0];
    const found = near ?? zone;
    last = found.position;
    return found;
  });
  const stems = (own: number[], theirs: number[]) => own.map((value, i) => theirs[i] ?? theirs[0] ?? value);
  return { ...base, zones, horizontalStems: stems(base.horizontalStems, other.horizontalStems), verticalStems: stems(base.verticalStems, other.verticalStems) };
}

export interface MasterStem {
  /** By master, in the order that the contours were given. */
  at: number[];
  width: number[];
}

export interface VariableHints {
  horizontal: MasterStem[];
  vertical: MasterStem[];
  masks: CharstringHints["masks"];
}

/**
 * The stems of a glyph where each master has them. Null when some master has
 * them in another order or over each other, so that they cannot hold for all.
 * They were made from the master `origin`.
 */
export function hintsInMasters(hints: CharstringHints, masters: readonly (readonly GlyphContour[])[], origin: number): VariableHints | null {
  const rings = masters.map((contours) => contours.map(controlRing));
  const valueOf = (m: number, [ring, point]: [number, number], axis: "x" | "y") => rings[m][ring][point][axis];
  const follow = (stems: readonly StemHint[], edges: readonly StemEdges[], axis: "x" | "y"): MasterStem[] =>
    stems.map(({ at, width }, i) => {
      const { lower, upper } = edges[i];
      const moves = masters.map((_, m) => [valueOf(m, lower, axis) - valueOf(origin, lower, axis), valueOf(m, upper, axis) - valueOf(origin, upper, axis)]);
      return { at: moves.map(([low]) => at + low), width: moves.map(([low, high]) => (width < 0 ? width : width + high - low)) };
    });
  const horizontal = follow(hints.horizontal, hints.edges.horizontal, "y");
  const vertical = follow(hints.vertical, hints.edges.vertical, "x");
  const all = [...horizontal, ...vertical];
  const low = ({ at, width }: MasterStem, m: number) => (width[m] === -21 ? at[m] - 21 : at[m]);
  const high = (stem: MasterStem, m: number) => low(stem, m) + Math.max(0, stem.width[m]);
  const together = (i: number, k: number) => hints.masks === null || [...hints.masks.values()].some((mask) => mask.has(i) && mask.has(k));
  const fits = masters.every((_, m) =>
    all.every((stem, i) => {
      if (stem.width[m] === 0 || (stem.width[m] < 0 && stem.width[m] !== hintWidth(hints, i))) return false;
      return all.every((other, k) => {
        if (k <= i || i < horizontal.length !== k < horizontal.length) return true;
        if (low(other, m) < low(stem, m)) return false;
        return !together(i, k) || low(other, m) > high(stem, m);
      });
    })
  );
  return fits ? { horizontal, vertical, masks: hints.masks } : null;
}

const hintWidth = ({ horizontal, vertical }: CharstringHints, i: number) => [...horizontal, ...vertical][i].width;
