/**
 * TrueType instructions for the height of letters, as ttfautohint and the light
 * modes of other tools give them: the ends of letters and their level strokes
 * are set on whole pixels, and nothing moves sideways. That is what screens of
 * today use of a hint.
 */
import type { TTPoint } from "../glyphs/quadratic.js";
import { findEdges, findStems, type Edge } from "./edges.js";
import { shortestEdge, widestStem, type Hinting } from "./zones.js";

const OP = {
  SVTCA_Y: 0x00, SRP0: 0x10, SRP1: 0x11, SRP2: 0x12, ELSE: 0x1b, WCVTP: 0x44, RCVT: 0x45, MPPEM: 0x4b,
  LT: 0x50, GT: 0x52, IF: 0x58, EIF: 0x59, ADD: 0x60, SUB: 0x61, ABS: 0x64, ROUND: 0x68, IUP_Y: 0x30, IP: 0x39,
  ALIGNRP: 0x3c, MDAP_ROUND: 0x2f, MIAP_ROUND: 0x3f, SCANCTRL: 0x85, GETINFO: 0x88, SCANTYPE: 0x8d, INSTCTRL: 0x8e,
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
  /** The program of a glyph, or null when there is nothing to set. */
  instruct(rings: readonly TTPoint[][]): Uint8Array | null;
}

export function trueTypeHinter({ zones, horizontalStems }: Hinting, { unitsPerEm, xHeight }: { unitsPerEm: number; xHeight: number }): TrueTypeHinter {
  const isFoot = ({ position, overshoot }: Hinting["zones"][number]) => overshoot < 0 || (overshoot === 0 && position <= 0);
  const cvt = zones.flatMap(({ position, overshoot }) => [position, position + overshoot]);
  const stroke = horizontalStems[0];
  const strokeIndex = stroke === undefined ? null : cvt.push(stroke) - 1;

  const prep = new Program();
  // Thin parts do not break up
  prep.push(511).op(OP.SCANCTRL).push(4).op(OP.SCANTYPE);
  // No hints for large letters, nor for those that are turned or stretched
  prep.op(OP.MPPEM).push(LARGEST_SIZE).op(OP.GT, OP.IF).push(1, 1).op(OP.INSTCTRL, OP.EIF);
  prep.push(6).op(OP.GETINFO, OP.IF).push(1, 1).op(OP.INSTCTRL, OP.EIF);
  zones.forEach((zone, i) => {
    const [flat, round] = [i * 2, i * 2 + 1];
    const isSmallLetters = !isFoot(zone) && Math.abs(zone.position - xHeight) < 0.02 * unitsPerEm;
    const rounded = (index: number) => {
      prep.push(index).op(OP.RCVT);
      if (isSmallLetters) prep.op(OP.MPPEM).push(SMALL_SIZE).op(OP.LT, OP.IF).push(8).op(OP.ADD, OP.EIF);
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
    instruct(rings) {
      const offsets: number[] = [];
      let count = 0;
      for (const ring of rings) {
        offsets.push(count);
        count += ring.length;
      }
      // TrueType outlines have the ink on their right
      const edges = findEdges(rings, 0, false, shortestEdge(unitsPerEm));
      if (edges.length === 0) return null;
      const stems = findStems(edges, widestStem(unitsPerEm));

      /** Edges at one height are one line, set together. */
      interface Line {
        at: number;
        isLower: boolean;
        points: number[];
        zone: number | null;
      }
      const lines: Line[] = [];
      const lineOf = new Map<Edge, Line>();
      for (const edge of [...edges].sort((a, b) => a.at - b.at)) {
        const [ring, point] = edge.points.find(([r, p]) => rings[r][p].onCurve) ?? edge.points[0];
        const index = offsets[ring] + point;
        const zone = zoneIndex(edge);
        const known = lines.find((line) => line.isLower === edge.isLower && line.zone === zone && Math.abs(line.at - edge.at) <= 1);
        if (known) known.points.push(index);
        else lines.push({ at: edge.at, isLower: edge.isLower, points: [index], zone });
        lineOf.set(edge, known ?? lines[lines.length - 1]);
      }

      const program = new Program().op(OP.SVTCA_Y);
      const placed = new Set<Line>();
      const place = (line: Line, set: (point: number) => void) => {
        const [first, ...others] = line.points;
        set(first);
        placed.add(line);
        if (others.length === 0) return;
        program.push(first).op(OP.SRP0);
        for (const other of others) program.push(other).op(OP.ALIGNRP);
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
      const strokes = new Map<string, [Line, Line]>();
      for (const { lower, upper } of stems) {
        const pair: [Line, Line] = [lineOf.get(lower)!, lineOf.get(upper)!];
        strokes.set(pair.map((line) => lines.indexOf(line)).join(" "), pair);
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
        const below = [...placed].filter((line) => line.at < lower.at).sort((a, b) => b.at - a.at)[0];
        const above = [...placed].filter((line) => line.at > upper.at).sort((a, b) => a.at - b.at)[0];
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
        const other = [...placed].filter(({ at }) => Math.abs(at - line.at) <= 2).sort((x, y) => Math.abs(x.at - line.at) - Math.abs(y.at - line.at))[0];
        if (other) place(line, (point) => program.push(other.points[0]).op(OP.SRP0).push(point).op(OP.ALIGNRP));
      }
      // The ends of contours that are no edge, like the counters of an 8 where they meet, keep their share of the height
      const heights = [...placed].sort((x, y) => x.at - y.at);
      rings.forEach((ring, r) => {
        const touched = heights.filter(({ points }) => points.some((point) => point >= offsets[r] && point < offsets[r] + ring.length));
        for (const top of [true, false]) {
          let end = 0;
          ring.forEach((point, i) => {
            if (point.onCurve && (!ring[end].onCurve || (top ? point.y > ring[end].y : point.y < ring[end].y))) end = i;
          });
          const { y } = ring[end];
          if (touched.length === 0 || touched.some(({ at }) => Math.abs(at - y) <= 2)) continue;
          const below = heights.filter(({ at }) => at < y).pop();
          const above = heights.find(({ at }) => at > y);
          if (below && above) program.push(below.points[0]).op(OP.SRP1).push(above.points[0]).op(OP.SRP2).push(offsets[r] + end).op(OP.IP);
        }
      });
      return Uint8Array.from(program.op(OP.IUP_Y).bytes);
    },
  };
}
