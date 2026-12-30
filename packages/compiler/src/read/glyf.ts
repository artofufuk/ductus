/** TrueType outlines, at any place of the design space. */
import type { GlyphComponent, GlyphContour, GlyphNode } from "@ductus/shared";
import { OutOfBounds, type View } from "../validate/context.js";
import { at as itemAt } from "./present.js";
import { scalarAt, type Place, type Region } from "./variations.js";

export interface Outline {
  contours: GlyphContour[];
  components: GlyphComponent[];
  /** What the variations add to the advance width; null when they do not say. */
  advanceDelta: number | null;
}

/** Reads the outline of a glyph at `place`, [] for the default. */
export type OutlineReader = (gid: number, place: Place) => Outline;

interface Point {
  x: number;
  y: number;
  onCurve: boolean;
}

const FLAG = { onCurve: 0x01, xShort: 0x02, yShort: 0x04, repeat: 0x08, xSame: 0x10, ySame: 0x20 } as const;

const between = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, onCurve: true });

/** Two directions that make one straight line through a point. */
function isSmooth(inX: number, inY: number, outX: number, outY: number): boolean {
  const lengths = Math.hypot(inX, inY) * Math.hypot(outX, outY);
  return lengths > 0 && inX * outX + inY * outY > 0 && Math.abs(inX * outY - inY * outX) < 0.035 * lengths;
}

/** A closed TrueType contour as cubic curves, turned to run the way PostScript outlines do. */
export function cubicContour(source: Point[]): GlyphContour | null {
  if (source.length < 2) return null;
  const points = [...source].reverse().flatMap((point, i, all) => {
    const next = itemAt(all, (i + 1) % all.length);
    return point.onCurve || next.onCurve ? [point] : [point, between(point, next)];
  });
  const first = points.findIndex(({ onCurve }) => onCurve);
  const ordered = [...points.slice(first), ...points.slice(0, first)];
  const nodes: GlyphNode[] = [];
  ordered.forEach((point, i) => {
    if (!point.onCurve) return;
    const { x, y } = point;
    const control = itemAt(ordered, (i + 1) % ordered.length);
    const before = itemAt(ordered, (i - 1 + ordered.length) % ordered.length);
    // The control point of a quadratic curve is two thirds of the way to those of the same cubic
    const towards = (c: Point): [number, number] => (c.onCurve ? [x, y] : [x + (2 / 3) * (c.x - x), y + (2 / 3) * (c.y - y)]);
    const [inX, inY] = towards(before);
    const [outX, outY] = towards(control);
    const smooth = (!before.onCurve || !control.onCurve) && isSmooth(x - before.x, y - before.y, control.x - x, control.y - y);
    nodes.push({ x, y, inX, inY, outX, outY, degree: control.onCurve ? 1 : 3, ...(smooth && { smooth }) });
  });
  return nodes.length > 1 ? { closed: true, nodes } : null;
}

/** The variations of a glyph as gvar has them. */
class GlyphVariations {
  private readonly axisCount: number;
  private readonly shared: number[][];
  private readonly longOffsets: boolean;
  private readonly glyphCount: number;

  constructor(private readonly t: View) {
    this.axisCount = t.u16(4);
    const sharedCount = t.u16(6);
    const sharedAt = t.u32(8);
    if (this.axisCount === 0 || sharedCount === 0) {
      this.shared = [];
    } else {
      t.checkCount(sharedAt, sharedCount, this.axisCount * 2);
      this.shared = Array.from({ length: sharedCount }, (_, i) => this.tuple(sharedAt + i * this.axisCount * 2));
    }
    this.glyphCount = t.u16(12);
    this.longOffsets = (t.u16(14) & 1) !== 0;
    t.checkCount(20, this.glyphCount + 1, this.longOffsets ? 4 : 2);
  }

  private tuple(at: number): number[] {
    return Array.from({ length: this.axisCount }, (_, a) => this.t.i16(at + a * 2) / 16384);
  }

  /** The delta sets of a glyph: where each counts, and where its data is. */
  private *sets(gid: number): Generator<{ region: Region; own: boolean; at: number; shared: number }> {
    if (gid >= this.glyphCount) return;
    const { t } = this;
    const offset = (i: number) => (this.longOffsets ? t.u32(20 + i * 4) : t.u16(20 + i * 2) * 2);
    if (offset(gid) === offset(gid + 1)) return;
    const start = t.u32(16) + offset(gid);
    const count = t.u16(start);
    const data = start + t.u16(start + 2);
    let header = start + 4;
    let at = data;
    if (count & 0x8000) at = this.skipPoints(at);
    for (let i = 0; i < (count & 0x0fff); i++) {
      const size = t.u16(header);
      const index = t.u16(header + 2);
      header += 4;
      let peak = this.shared[index & 0x0fff];
      if (index & 0x8000) {
        peak = this.tuple(header);
        header += this.axisCount * 2;
      }
      let region: Region = (peak ?? []).map((p) => [Math.min(p, 0), p, Math.max(p, 0)] as const);
      if (index & 0x4000) {
        const [from, to] = [this.tuple(header), this.tuple(header + this.axisCount * 2)];
        header += this.axisCount * 4;
        region = region.map(([, p], a) => [itemAt(from, a), p, itemAt(to, a)] as const);
      }
      yield { region, own: (index & 0x2000) !== 0, at, shared: count & 0x8000 ? data : -1 };
      at += size;
    }
  }

  peaks(gid: number): number[][] {
    return [...this.sets(gid)].map(({ region }) => region.map(([, peak]) => peak));
  }

  /** Point numbers from `at` on, null for all; and where they end. */
  private points(at: number): { numbers: number[] | null; end: number } {
    const { t } = this;
    let count = t.u8(at++);
    if (count === 0) return { numbers: null, end: at };
    if (count & 0x80) count = ((count & 0x7f) << 8) | t.u8(at++);
    const numbers: number[] = [];
    for (let last = 0; numbers.length < count; ) {
      const control = t.u8(at++);
      for (let i = 0; i <= (control & 0x7f) && numbers.length < count; i++) {
        last += control & 0x80 ? t.u16(at) : t.u8(at);
        at += control & 0x80 ? 2 : 1;
        numbers.push(last);
      }
    }
    return { numbers, end: at };
  }

  private skipPoints(at: number): number {
    return this.points(at).end;
  }

  private deltas(at: number, count: number): { values: number[]; end: number } {
    const { t } = this;
    const values: number[] = [];
    while (values.length < count) {
      const control = t.u8(at++);
      for (let i = 0; i <= (control & 0x3f) && values.length < count; i++) {
        if (control & 0x80) values.push(0);
        else if (control & 0x40) (values.push(t.i16(at)), (at += 2));
        else values.push((t.u8(at++) << 24) >> 24);
      }
    }
    return { values, end: at };
  }

  /** Moves `points`, the last four of them the phantom points, to where they are at `place`. */
  move(gid: number, place: Place, points: Point[], ends: number[]): void {
    const original = points.map(({ x, y }) => ({ x, y }));
    for (const { region, own, at, shared } of this.sets(gid)) {
      const scalar = scalarAt(region, place);
      if (scalar === 0) continue;
      const { numbers, end } = own ? this.points(at) : { numbers: shared < 0 ? null : this.points(shared).numbers, end: at };
      const count = numbers?.length ?? points.length;
      const xs = this.deltas(end, count);
      const ys = this.deltas(xs.end, count);
      const forAll = (values: number[], axis: "x" | "y") => (numbers ? inferred(numbers, values, original.map((p) => p[axis]), ends) : values);
      const [dx, dy] = [forAll(xs.values, "x"), forAll(ys.values, "y")];
      points.forEach((point, i) => {
        point.x += scalar * itemAt(dx, i);
        point.y += scalar * itemAt(dy, i);
      });
    }
  }
}

/** Deltas for all points from those of some: the others follow their neighbors on the contour (IUP). */
function inferred(numbers: number[], values: number[], coordinates: number[], ends: number[]): number[] {
  const all = new Array<number>(coordinates.length).fill(0);
  const touched = new Array<boolean>(coordinates.length).fill(false);
  numbers.forEach((point, i) => {
    if (point >= all.length) return;
    all[point] = itemAt(values, i);
    touched[point] = true;
  });
  let start = 0;
  for (const end of ends) {
    const own: number[] = [];
    for (let i = start; i <= end; i++) if (touched[i]) own.push(i);
    own.forEach((from, k) => {
      const to = itemAt(own, (k + 1) % own.length);
      // The neighbor with the lower coordinate, and the one with the higher
      const isRising = itemAt(coordinates, from) <= itemAt(coordinates, to);
      const [low, high] = isRising ? [from, to] : [to, from];
      const [a, b] = [itemAt(coordinates, low), itemAt(coordinates, high)];
      const [first, last] = [itemAt(all, low), itemAt(all, high)];
      for (let i = from === end ? start : from + 1; i !== to; i = i === end ? start : i + 1) {
        const c = itemAt(coordinates, i);
        if (a === b) all[i] = first === last ? first : 0;
        else if (c <= a) all[i] = first;
        else if (c >= b) all[i] = last;
        else all[i] = first + ((c - a) / (b - a)) * (last - first);
      }
    });
    start = end + 1;
  }
  return all;
}

export interface TrueTypeOutlines {
  read: OutlineReader;
  /** Where a glyph has variations of its own. */
  peaks(gid: number): number[][];
}

export function trueTypeOutlines(glyf: View, loca: View, longOffsets: boolean, gvar: View | undefined, nameOf: (gid: number) => string): TrueTypeOutlines {
  const variations = gvar && new GlyphVariations(gvar);
  const offset = (i: number) => (longOffsets ? loca.u32(i * 4) : loca.u16(i * 2) * 2);

  const simple = (t: View, contourCount: number): { points: Point[]; ends: number[] } => {
    t.checkCount(10, contourCount, 2);
    const ends = Array.from({ length: contourCount }, (_, i) => t.u16(10 + i * 2));
    for (let i = 1; i < ends.length; i++) {
      if (itemAt(ends, i) < itemAt(ends, i - 1)) throw new OutOfBounds();
    }
    const count = contourCount > 0 ? itemAt(ends, contourCount - 1) + 1 : 0;
    if (count > 65536) throw new OutOfBounds();
    let at = 10 + contourCount * 2;
    at += 2 + t.u16(at);
    const flags: number[] = [];
    while (flags.length < count) {
      const flag = t.u8(at++);
      const run = flag & FLAG.repeat ? t.u8(at++) : 0;
      for (let i = 0; i <= run && flags.length < count; i++) flags.push(flag);
    }
    const axis = (short: number, same: number) => {
      let value = 0;
      return flags.slice(0, count).map((flag) => {
        if (flag & short) value += flag & same ? t.u8(at++) : -t.u8(at++);
        else if (!(flag & same)) {
          value += t.i16(at);
          at += 2;
        }
        return value;
      });
    };
    const xs = axis(FLAG.xShort, FLAG.xSame);
    const ys = axis(FLAG.yShort, FLAG.ySame);
    return { ends, points: xs.map((x, i) => ({ x, y: itemAt(ys, i), onCurve: (itemAt(flags, i) & FLAG.onCurve) !== 0 })) };
  };

  const composite = (t: View): GlyphComponent[] => {
    const components: GlyphComponent[] = [];
    for (let at = 10, more = true; more; ) {
      if (components.length >= 4096) throw new OutOfBounds();
      const flags = t.u16(at);
      const baseGlyph = nameOf(t.u16(at + 2));
      at += 4;
      const isWords = (flags & 0x01) !== 0;
      // Without the flag the numbers are points to put on each other, which hardly any font uses
      const isOffset = (flags & 0x02) !== 0;
      const signed = (o: number) => (isWords ? t.i16(at + o * 2) : (t.u8(at + o) << 24) >> 24);
      const [xOffset, yOffset] = isOffset ? [signed(0), signed(1)] : [0, 0];
      at += isWords ? 4 : 2;
      const scale = (i: number) => t.i16(at + i * 2) / 16384;
      let matrix: Partial<GlyphComponent> = {};
      if (flags & 0x08) (matrix = { xScale: scale(0), yScale: scale(0) }), (at += 2);
      else if (flags & 0x40) (matrix = { xScale: scale(0), yScale: scale(1) }), (at += 4);
      else if (flags & 0x80) (matrix = { xScale: scale(0), xyScale: scale(1), yxScale: scale(2), yScale: scale(3) }), (at += 8);
      components.push({ baseGlyph, xOffset, yOffset, ...matrix });
      more = (flags & 0x20) !== 0;
    }
    return components;
  };

  return {
    peaks: (gid) => variations?.peaks(gid) ?? [],
    read(gid, place) {
      const start = offset(gid);
      const length = offset(gid + 1) - start;
      const t = length > 0 ? glyf.part(start, length) : null;
      const contourCount = t ? t.i16(0) : 0;
      const components = t && contourCount < 0 ? composite(t) : [];
      const { points, ends } = t && contourCount > 0 ? simple(t, contourCount) : { points: [], ends: [] };
      let advanceDelta: number | null = null;
      if (variations && place.some((v) => v !== 0)) {
        // Origin, advance, top and bottom follow the points; of a composite, its offsets are the points
        const moved: Point[] = contourCount < 0 ? components.map((c) => ({ x: c.xOffset, y: c.yOffset, onCurve: true })) : points;
        const corner = (): Point => ({ x: 0, y: 0, onCurve: true });
        const [origin, advance] = [corner(), corner()];
        const all = [...moved, origin, advance, corner(), corner()];
        const single = moved.map((_, i) => i);
        variations.move(gid, place, all, contourCount < 0 ? single : ends);
        advanceDelta = advance.x - origin.x;
        components.forEach((component, i) => {
          const { x, y } = itemAt(all, i);
          component.xOffset = x;
          component.yOffset = y;
        });
      }
      const contours = ends.flatMap((end, i) => cubicContour(points.slice(i === 0 ? 0 : itemAt(ends, i - 1) + 1, end + 1)) ?? []);
      return { contours, components, advanceDelta };
    },
  };
}
