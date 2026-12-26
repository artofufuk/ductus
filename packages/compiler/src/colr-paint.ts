/** COLR version 1: gradients as paints of layers, and layers that mix with those behind them. */
import type { BlendMode, Gradient } from "@ductus/shared";
import { BinaryWriter } from "./binary.js";

export interface PaintedLayer {
  gid: number;
  /** Index into the palette, 0xffff for the color of the text. */
  color: number;
  gradient?: Gradient | undefined;
  blend?: BlendMode | undefined;
}

/** The CompositeMode of the format. */
export const COMPOSITE_MODE: Readonly<Record<BlendMode, number>> = {
  screen: 13, overlay: 14, darken: 15, lighten: 16, "color-dodge": 17, "color-burn": 18, "hard-light": 19, "soft-light": 20,
  difference: 21, exclusion: 22, multiply: 23, hue: 24, saturation: 25, color: 26, luminosity: 27,
};

const FORMAT = { layers: 1, solid: 2, linear: 4, radial: 6, sweep: 8, glyph: 10, transform: 12, composite: 32 } as const;
/** A PaintColrLayers has room for so many. */
const MOST_LAYERS = 255;

const u24 = (w: BinaryWriter, value: number) => w.uint8((value >> 16) & 0xff).uint16(value & 0xffff);
const word = (value: number) => Math.max(-32768, Math.min(32767, Math.round(value)));

/** Stops in order and within the line, as the format wants them. */
function colorLine({ stops }: Gradient, paletteIndex: (color: string) => number): Uint8Array {
  const sorted = [...stops].sort((a, b) => a.offset - b.offset);
  const w = new BinaryWriter(3 + sorted.length * 6);
  w.uint8(0).uint16(sorted.length); // the end colors go on beyond the ends
  for (const { offset, color } of sorted) w.f2dot14(Math.max(-2, Math.min(1.9999, offset))).uint16(paletteIndex(color)).f2dot14(1);
  return w.toUint8Array();
}

/** A radial gradient is drawn as a circle of this radius, and transformed to where it belongs. */
const CIRCLE = 1000;

function gradientPaint(gradient: Gradient, paletteIndex: (color: string) => number): Uint8Array {
  const { start, end, side, focus = [0, 0] } = gradient;
  const line = colorLine(gradient, paletteIndex);
  if (gradient.type === "linear") {
    const w = new BinaryWriter(16 + line.length);
    w.uint8(FORMAT.linear);
    u24(w, 16);
    for (const [x, y] of [start, end, side]) w.int16(word(x)).int16(word(y));
    return w.bytes(line).toUint8Array();
  }
  const [ax, ay] = [end[0] - start[0], end[1] - start[1]];
  const [bx, by] = [side[0] - start[0], side[1] - start[1]];
  /** `paint` in the plane of the two axes, whose units are `unit` long. */
  const transformed = (paint: Uint8Array, unit: number): Uint8Array => {
    const w = new BinaryWriter(7 + paint.length + 24);
    w.uint8(FORMAT.transform);
    u24(w, 7);
    u24(w, 7 + paint.length);
    w.bytes(paint);
    for (const value of [ax / unit, ay / unit, bx / unit, by / unit, start[0], start[1]]) w.fixed1616(value);
    return w.toUint8Array();
  };
  if (gradient.type === "sweep") {
    const sweep = (x: number, y: number) => {
      const w = new BinaryWriter(12 + line.length).uint8(FORMAT.sweep);
      u24(w, 12);
      // Once around from 0 to 360 degrees, which are -1 and 1 here
      return w.int16(word(x)).int16(word(y)).f2dot14(-1).f2dot14(1).bytes(line).toUint8Array();
    };
    const length = Math.hypot(ax, ay) || 1;
    const isUpright = ax > 0 && Math.abs(ay) < 1e-3 * length && Math.abs(bx) < 1e-3 * length && Math.abs(by - length) < 1e-3 * length;
    return isUpright ? sweep(start[0], start[1]) : transformed(sweep(0, 0), length);
  }
  const isCircle = Math.abs(Math.hypot(ax, ay) - Math.hypot(bx, by)) < 0.5 && Math.abs(ax * bx + ay * by) < 0.5 * Math.hypot(ax, ay);
  const radial = ([x0, y0]: readonly number[], [x1, y1]: readonly number[], radius: number) => {
    const w = new BinaryWriter(16 + line.length);
    w.uint8(FORMAT.radial);
    u24(w, 16);
    w.int16(word(x0)).int16(word(y0)).uint16(0).int16(word(x1)).int16(word(y1)).uint16(Math.max(1, Math.min(65535, Math.round(radius))));
    return w.bytes(line).toUint8Array();
  };
  if (isCircle) {
    return radial([start[0] + focus[0] * ax + focus[1] * bx, start[1] + focus[0] * ay + focus[1] * by], start, Math.hypot(ax, ay));
  }
  return transformed(radial([focus[0] * CIRCLE, focus[1] * CIRCLE], [0, 0], CIRCLE), CIRCLE);
}

function layerPaint({ gid, color, gradient }: PaintedLayer, paletteIndex: (color: string) => number): Uint8Array {
  const fill = gradient ? gradientPaint(gradient, paletteIndex) : new BinaryWriter(5).uint8(FORMAT.solid).uint16(color).f2dot14(1).toUint8Array();
  const w = new BinaryWriter(6 + fill.length);
  w.uint8(FORMAT.glyph);
  u24(w, 6);
  return w.uint16(gid).bytes(fill).toUint8Array();
}

/** `source` mixed with all that is behind it. */
function compositePaint(source: Uint8Array, mode: BlendMode, backdrop: Uint8Array): Uint8Array {
  const w = new BinaryWriter(8 + source.length + backdrop.length).uint8(FORMAT.composite);
  u24(w, 8);
  w.uint8(COMPOSITE_MODE[mode]);
  u24(w, 8 + source.length);
  return w.bytes(source).bytes(backdrop).toUint8Array();
}

const layersPaint = (count: number, first: number) => new BinaryWriter(6).uint8(FORMAT.layers).uint8(count).uint32(first).toUint8Array();

/** An offset for each of `parts`, after `size` bytes, and then the parts, where equal ones are written once. */
function withOffsets(parts: readonly Uint8Array[], size: number): { offsets: number[]; data: Uint8Array } {
  const known = new Map<string, number>();
  const w = new BinaryWriter(parts.reduce((sum, part) => sum + part.length, 0) || 1);
  const offsets = parts.map((part) => {
    const key = part.join();
    const at = known.get(key) ?? size + w.length;
    if (!known.has(key)) w.bytes(part);
    known.set(key, at);
    return at;
  });
  return { offsets, data: w.toUint8Array() };
}

/** The BaseGlyphList and the LayerList for the glyphs that need paints. */
export function encodePaints(glyphs: readonly { gid: number; layers: PaintedLayer[] }[], paletteIndex: (color: string) => number): { baseGlyphs: Uint8Array; layers: Uint8Array } {
  const all: Uint8Array[] = [];
  /** Puts paints into the list and gives one that draws them all. */
  const group = (paints: Uint8Array[]): Uint8Array => {
    if (paints.length === 1) return paints[0];
    if (paints.length > MOST_LAYERS) {
      const groups: Uint8Array[] = [];
      for (let i = 0; i < paints.length; i += MOST_LAYERS) groups.push(group(paints.slice(i, i + MOST_LAYERS)));
      return group(groups);
    }
    const first = all.length;
    all.push(...paints);
    return layersPaint(paints.length, first);
  };
  /** The layers from the back to the front, where one that mixes takes those behind it along. */
  const stacked = (layers: readonly PaintedLayer[]): Uint8Array[] =>
    layers.reduce<Uint8Array[]>((behind, layer) => {
      const paint = layerPaint(layer, paletteIndex);
      return layer.blend && behind.length > 0 ? [compositePaint(paint, layer.blend, group(behind))] : [...behind, paint];
    }, []);
  const bases = [...glyphs].sort((a, b) => a.gid - b.gid).map(({ gid, layers }) => ({ gid, paint: group(stacked(layers)) }));

  const base = withOffsets(bases.map(({ paint }) => paint), 4 + bases.length * 6);
  const baseGlyphs = new BinaryWriter(4 + bases.length * 6 + base.data.length).uint32(bases.length);
  bases.forEach(({ gid }, i) => baseGlyphs.uint16(gid).uint32(base.offsets[i]));
  const list = withOffsets(all, 4 + all.length * 4);
  const layers = new BinaryWriter(4 + all.length * 4 + list.data.length).uint32(all.length);
  for (const offset of list.offsets) layers.uint32(offset);
  return { baseGlyphs: baseGlyphs.bytes(base.data).toUint8Array(), layers: layers.bytes(list.data).toUint8Array() };
}
