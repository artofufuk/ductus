/**
 * TrueType instructions for the height of letters, as ttfautohint and the light
 * modes of other tools give them: the ends of letters and their level strokes
 * are set on whole pixels, and nothing moves sideways. That is what screens of
 * today use of a hint.
 */
import type { HintNudge } from "@ductus/shared";
import type { TTPoint } from "../glyphs/quadratic.js";
import { findEdges, findStems, type Edge } from "./edges.js";
import { isFootZone as isFoot, shortestEdge, widestStem, type Hinting } from "./zones.js";

const OP = {
  SVTCA_Y: 0x00, SRP0: 0x10, SRP1: 0x11, SRP2: 0x12, ELSE: 0x1b, WCVTP: 0x44, RCVT: 0x45, MPPEM: 0x4b,
  LT: 0x50, GT: 0x52, IF: 0x58, EIF: 0x59, ADD: 0x60, SUB: 0x61, ABS: 0x64, ROUND: 0x68, IUP_Y: 0x30, IP: 0x39,
  ALIGNRP: 0x3c, SHPIX: 0x38, EQ: 0x54, MDAP_ROUND: 0x2f, MIAP_ROUND: 0x3f, SCANCTRL: 0x85, GETINFO: 0x88, SCANTYPE: 0x8d, INSTCTRL: 0x8e,
} as const;
/** MDRP and MIRP that keep a stroke at least a pixel thick and round it. */
const MDRP_STEM = 0xc0 | 0x08 | 0x04 | 0x01;
const MIRP_STEM = 0xe0 | 0x08 | 0x04 | 0x01;
/** MDRP that rounds the space to the last point. */
const MDRP_SPACE = 0xc0 | 0x04;

/** Above this size, in pixels per em, letters have pixels enough. */
const LARGEST_SIZE = 200;
/** The height of small letters is rounded up more often below this size. */
const SMALL_SIZE = 15;
/** The most values that a program has on the stack. */
export const STACK_DEPTH = 16;

class Program {
  readonly bytes: number[] = [];

  push(...values: number[]): this {
    const asWords = values.some((value) => value < 0 || value > 255);
    const count = values.length;
    if (count > 8) throw new Error("Too many values for one instruction");
    this.bytes.push((asWords ? 0xb8 : 0xb0) + count - 1);
    for (const value of values) this.bytes.push(...(asWords ? [(value >> 8) & 0xff, value & 0xff] : [value]));
    return this;
  }

  op(...codes: number[]): this {
    this.bytes.push(...codes);
    return this;
  }
}

export interface TrueTypeHinter {
  /** The cvt table: two heights for each zone, then the usual stroke. */
  cvt: number[];
  prep: Uint8Array;
  /**
   * The program of a glyph, or null when there is nothing to set. In a variable
   * font it has to hold for the other masters, too, whose points are `others`.
   * `onLine` hears of the heights that are set, by one of their points.
   */
  instruct(
    rings: readonly TTPoint[][],
    others?: readonly (readonly TTPoint[][])[] | (() => readonly (readonly TTPoint[][])[]),
    nudges?: readonly HintNudge[],
    onLine?: (at: number, ring: number, point: number) => void
  ): Uint8Array | null;
}

/** The cvt table for zones and stems, as the programs refer to it. */
export function controlValues({ zones, horizontalStems }: Hinting): number[] {
  return [...zones.flatMap(({ position, overshoot }) => [position, position + overshoot]), ...horizontalStems.slice(0, 1)];
}

export function trueTypeHinter(hinting: Hinting, { unitsPerEm, xHeight }: { unitsPerEm: number; xHeight: number }, otherZones: readonly Hinting["zones"][] = []): TrueTypeHinter {
  const { zones, horizontalStems, largestSize = LARGEST_SIZE, roundUpBelow = SMALL_SIZE } = hinting;
  const cvt = controlValues(hinting);
  /** How far a letter of another master may miss a zone that it belongs to. */
  const slack = 0.008 * unitsPerEm;
  const stroke = horizontalStems[0];
  const strokeIndex = stroke === undefined ? null : cvt.length - 1;

  const prep = new Program();
  // Thin parts do not break up
  prep.push(511).op(OP.SCANCTRL).push(4).op(OP.SCANTYPE);
  // No hints for large letters, nor for those that are turned or stretched
  prep.op(OP.MPPEM).push(largestSize).op(OP.GT, OP.IF).push(1, 1).op(OP.INSTCTRL, OP.EIF);
  prep.push(6).op(OP.GETINFO, OP.IF).push(1, 1).op(OP.INSTCTRL, OP.EIF);
  zones.forEach((zone, i) => {
    const [flat, round] = [i * 2, i * 2 + 1];
    const isSmallLetters = !isFoot(zone) && Math.abs(zone.position - xHeight) < 0.02 * unitsPerEm;
    const rounded = (index: number) => {
      prep.push(index).op(OP.RCVT);
      if (isSmallLetters) prep.op(OP.MPPEM).push(roundUpBelow).op(OP.LT, OP.IF).push(8).op(OP.ADD, OP.EIF);
      prep.op(OP.ROUND);
    };
    // An overshoot of less than half a pixel is none
    prep.push(round).push(round).op(OP.RCVT).push(flat).op(OP.RCVT, OP.SUB, OP.ABS).push(32).op(OP.LT, OP.IF);
    rounded(flat);
    prep.op(OP.WCVTP, OP.ELSE);
    rounded(round);
    prep.op(OP.WCVTP, OP.EIF);
    prep.push(flat);
    rounded(flat);
    prep.op(OP.WCVTP);
  });

  const zoneIndex = (edge: Edge): number | null => {
    const i = zones.findIndex((zone) => isFoot(zone) === edge.isLower && edge.at >= Math.min(zone.position, zone.position + zone.overshoot) - 1 && edge.at <= Math.max(zone.position, zone.position + zone.overshoot) + 1);
    if (i < 0) return null;
    const { position, overshoot } = zones[i];
    return Math.abs(edge.at - position) <= Math.abs(edge.at - position - overshoot) ? i * 2 : i * 2 + 1;
  };

  return {
    cvt,
    prep: Uint8Array.from(prep.bytes),
    instruct(rings, othersInput = [], nudges = [], onLine) {
      const offsets: number[] = [];
      let count = 0;
      for (const ring of rings) {
        offsets.push(count);
        count += ring.length;
      }
      // TrueType outlines have the ink on their right
      const edges = findEdges(rings, 0, false, shortestEdge(unitsPerEm));
      if (edges.length === 0) return null;
      const others = typeof othersInput === "function" ? othersInput() : othersInput;
      /** The point that an edge is set by: in a variable font the one that stands out most in all masters. */
      const pointFor = ({ points, isLower }: Edge): [number, number] => {
        if (others.length === 0) return points.find(([r, p]) => rings[r][p].onCurve) ?? points[0];
        const reach = ([r, p]: [number, number]) => others.reduce((sum, own) => sum + own[r][p].y, rings[r][p].y) * (isLower ? -1 : 1) + (rings[r][p].onCurve ? 0.5 : 0);
        return points.reduce((best, own) => (reach(own) > reach(best) ? own : best));
      };
      /** Whether two points are as good as level in the other masters. */
      const isLevelElsewhere = ([r, p]: [number, number], [s, q]: [number, number]) => others.every((own) => Math.abs(own[r][p].y - own[s][q].y) <= 2);
      const isInZoneElsewhere = ([r, p]: [number, number], index: number | null) =>
        index === null ||
        others.every((own, m) => {
          const { position, overshoot } = otherZones[m]?.[index >> 1] ?? zones[index >> 1];
          const { y } = own[r][p];
          return y >= Math.min(position, position + overshoot) - slack && y <= Math.max(position, position + overshoot) + slack;
        });
      const stems = findStems(edges, widestStem(unitsPerEm));

      /** Edges at one height are one line, set together. */
      interface Line {
        id: number;
        at: number;
        isLower: boolean;
        points: number[];
        zone: number | null;
        first: [number, number];
      }
      const lines: Line[] = [];
      const lineOf = new Map<Edge, Line>();
      const sortedEdges = [...edges].sort((a, b) => a.at - b.at);
      for (const edge of sortedEdges) {
        const [ring, point] = pointFor(edge);
        const index = offsets[ring] + point;
        const found = zoneIndex(edge);
        const zone = isInZoneElsewhere([ring, point], found) ? found : null;
        let known: Line | undefined;
        for (let i = lines.length - 1; i >= 0; i--) {
          const line = lines[i];
          if (edge.at - line.at > 1) break;
          if (line.isLower === edge.isLower && line.zone === zone && Math.abs(line.at - edge.at) <= 1 && isLevelElsewhere(line.first, [ring, point])) {
            known = line;
            break;
          }
        }
        if (known) known.points.push(index);
        else {
          known = { id: lines.length, at: edge.at, isLower: edge.isLower, points: [index], zone, first: [ring, point] };
          lines.push(known);
        }
        lineOf.set(edge, known);
      }

      const program = new Program().op(OP.SVTCA_Y);
      const placed = new Set<Line>();
      const placedSorted: Line[] = [];
      const place = (line: Line, set: (point: number) => void) => {
        const [first, ...rest] = line.points;
        set(first);
        placed.add(line);
        let lo = 0;
        let hi = placedSorted.length;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          if (placedSorted[mid].at <= line.at) lo = mid + 1;
          else hi = mid;
        }
        placedSorted.splice(lo, 0, line);
        if (rest.length === 0) return;
        program.push(first).op(OP.SRP0);
        for (const other of rest) program.push(other).op(OP.ALIGNRP);
      };
      const nearestBelow = (at: number): Line | undefined => {
        let lo = 0;
        let hi = placedSorted.length;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          if (placedSorted[mid].at < at) lo = mid + 1;
          else hi = mid;
        }
        return lo > 0 ? placedSorted[lo - 1] : undefined;
      };
      const nearestAbove = (at: number): Line | undefined => {
        let lo = 0;
        let hi = placedSorted.length;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          if (placedSorted[mid].at <= at) lo = mid + 1;
          else hi = mid;
        }
        return lo < placedSorted.length ? placedSorted[lo] : undefined;
      };
      const nearestWithin = (at: number, maxDist: number, match?: (line: Line) => boolean): Line | undefined => {
        let lo = 0;
        let hi = placedSorted.length;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          if (placedSorted[mid].at < at) lo = mid + 1;
          else hi = mid;
        }
        let best: Line | undefined;
        let bestDist = maxDist + 1;
        for (let i = lo - 1; i >= 0; i--) {
          const line = placedSorted[i];
          const dist = at - line.at;
          if (dist > maxDist) break;
          if (dist <= bestDist && (!match || match(line))) {
            best = line;
            bestDist = dist;
          }
        }
        for (let i = lo; i < placedSorted.length; i++) {
          const line = placedSorted[i];
          const dist = line.at - at;
          if (dist > maxDist) break;
          if (dist < bestDist && (!match || match(line))) {
            best = line;
            bestDist = dist;
          }
        }
        return best;
      };
      const setStroke = (from: Line, to: Line) => {
        const width = Math.abs(to.at - from.at);
        const isUsual = strokeIndex !== null && Math.abs(width - stroke) <= Math.max(2, 0.3 * stroke);
        place(to, (point) => {
          program.push(from.points[0]).op(OP.SRP0);
          if (isUsual) program.push(point, strokeIndex!).op(MIRP_STEM);
          else program.push(point).op(MDRP_STEM);
        });
      };

      for (const line of lines) if (line.zone !== null) place(line, (point) => program.push(point, line.zone!).op(OP.MIAP_ROUND));
      const strokes = new Map<number, [Line, Line]>();
      for (const { lower, upper } of stems) {
        const a = lineOf.get(lower)!;
        const b = lineOf.get(upper)!;
        strokes.set(a.id * lines.length + b.id, [a, b]);
      }
      const ordered = [...strokes.values()].sort((a, b) => a[0].at - b[0].at);
      for (const [lower, upper] of ordered) {
        if (placed.has(lower) && !placed.has(upper)) setStroke(lower, upper);
        else if (placed.has(upper) && !placed.has(lower)) setStroke(upper, lower);
      }
      for (const [lower, upper] of ordered) {
        if (placed.has(lower) || placed.has(upper)) {
          if (placed.has(lower) && !placed.has(upper)) setStroke(lower, upper);
          else if (placed.has(upper) && !placed.has(lower)) setStroke(upper, lower);
          continue;
        }
        const below = nearestBelow(lower.at);
        const above = nearestAbove(upper.at);
        if (below && above) {
          // Where it is between them, on the nearest line of pixels
          place(lower, (point) => program.push(below.points[0]).op(OP.SRP1).push(above.points[0]).op(OP.SRP2).push(point).op(OP.IP).push(point).op(OP.MDAP_ROUND));
          setStroke(lower, upper);
        } else if (below) {
          place(lower, (point) => program.push(below.points[0]).op(OP.SRP0).push(point).op(MDRP_SPACE));
          setStroke(lower, upper);
        } else if (above) {
          place(upper, (point) => program.push(above.points[0]).op(OP.SRP0).push(point).op(MDRP_SPACE));
          setStroke(upper, lower);
        } else {
          place(lower, (point) => program.push(point).op(OP.MDAP_ROUND));
          setStroke(lower, upper);
        }
      }
      if (placed.size === 0) return null;
      // Where parts of a letter meet, like a leg and the bar above it, both edges go together
      for (const line of lines) {
        if (placed.has(line)) continue;
        const other = nearestWithin(line.at, 2, (candidate) => isLevelElsewhere(candidate.first, line.first));
        if (other) place(line, (point) => program.push(other.points[0]).op(OP.SRP0).push(point).op(OP.ALIGNRP));
      }
      for (const { size, at, by } of nudges) {
        const line = nearestWithin(at, 3);
        const amount = Math.max(-512, Math.min(512, Math.round(by * 64)));
        if (!line || amount === 0) continue;
        program.op(OP.MPPEM).push(size).op(OP.EQ, OP.IF);
        for (const point of line.points) program.push(point, amount).op(OP.SHPIX);
        program.op(OP.EIF);
      }
      if (onLine) for (const { at, first } of placedSorted) onLine(at, ...first);
      // The ends of contours that are no edge, like the counters of an 8 where they meet, keep their share of the height
      const ringHasLine = new Array<boolean>(rings.length).fill(false);
      const ringLineAts: number[][] = Array.from({ length: rings.length }, () => []);
      for (const line of placedSorted) {
        for (const point of line.points) {
          let r = 0;
          let hi = rings.length;
          while (r + 1 < hi) {
            const mid = (r + hi) >> 1;
            if (offsets[mid] <= point) r = mid;
            else hi = mid;
          }
          if (!ringHasLine[r]) ringHasLine[r] = true;
          ringLineAts[r].push(line.at);
        }
      }
      rings.forEach((ring, r) => {
        if (!ringHasLine[r]) return;
        const ats = ringLineAts[r];
        for (const top of [true, false]) {
          let end = 0;
          ring.forEach((point, i) => {
            if (point.onCurve && (!ring[end].onCurve || (top ? point.y > ring[end].y : point.y < ring[end].y))) end = i;
          });
          const { y } = ring[end];
          if (ats.some((at) => Math.abs(at - y) <= 2)) continue;
          const below = nearestBelow(y);
          const above = nearestAbove(y);
          if (below && above) program.push(below.points[0]).op(OP.SRP1).push(above.points[0]).op(OP.SRP2).push(offsets[r] + end).op(OP.IP);
        }
      });
      return Uint8Array.from(program.op(OP.IUP_Y).bytes);
    },
  };
}
