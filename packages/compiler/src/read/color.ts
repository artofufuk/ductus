/** The layers of color glyphs, from COLR and the first palette of CPAL. */
import type { BlendMode, Gradient, Point2D } from "@ductus/shared";
import { apply, compose, type Affine } from "../glyphs/components.js";
import { COMPOSITE_MODE } from "../colr-paint.js";
import { plainColor } from "../gradient.js";
import type { View } from "../validate/context.js";

export interface ReadLayer {
  gid: number;
  /** Undefined for the color of the text. */
  fill: string | undefined;
  gradient?: Gradient | undefined;
  blend?: BlendMode | undefined;
  /** Where the outline of the layer goes; it stays when there is none. */
  transform?: Affine | undefined;
}

export interface ReadColors {
  /** By glyph ID, from the back to the front. */
  layers: Map<number, ReadLayer[]>;
  /** Paints of other kinds were left out: layers cut out of each other, layers within layers. */
  isPartial: boolean;
}

const IDENTITY: Affine = { xx: 1, xy: 0, yx: 0, yy: 1, dx: 0, dy: 0 };
const BLEND_MODES = new Map(Object.entries(COMPOSITE_MODE).map(([name, mode]) => [mode, name as BlendMode]));
/** Composite modes that show one of the two parts, or one over the other. */
const MODE = { clear: 0, source: 1, backdrop: 2, sourceOver: 3, backdropOver: 4 } as const;
/** How long the axes of a sweeping gradient are, whose colors do not end anywhere. */
const SWEEP_AXIS = 250;
/** Paints may lead to each other, and in a damaged font back to themselves. */
const DEEPEST = 32;
const MOST_PAINTS = 20000;

export function readColorLayers(colr: View | undefined, cpal: View | undefined): ReadColors {
  const layers = new Map<number, ReadLayer[]>();
  if (!colr || !cpal) return { layers, isPartial: false };
  if (!cpal.has(0, 14) || cpal.u16(4) === 0) return { layers, isPartial: false };
  const colorCount = cpal.u16(2);
  const colors = cpal.u32(8) + cpal.u16(12) * 4;
  const hex = (value: number) => Math.round(value).toString(16).padStart(2, "0");
  const colorOf = (index: number, alpha = 1): string | undefined => {
    if (index >= colorCount) return undefined;
    const at = colors + index * 4;
    const [b, g, r, a] = [cpal.u8(at), cpal.u8(at + 1), cpal.u8(at + 2), cpal.u8(at + 3)];
    const opacity = Math.max(0, Math.min(255, a * alpha));
    return `#${hex(r)}${hex(g)}${hex(b)}${opacity >= 254.5 ? "" : hex(opacity)}`;
  };
  const [count, basesAt, layersAt] = [colr.u16(2), colr.u32(4), colr.u32(8)];
  colr.checkCount(basesAt, count, 6);
  let baseLayersRead = 0;
  // Letters have layers of their own, so a sound font names each about once, however many it has
  const mostLayers = Math.max(MOST_PAINTS, colr.u16(12) * 2);
  for (let i = 0; i < count; i++) {
    const base = basesAt + i * 6;
    const first = colr.u16(base + 2);
    const numLayers = colr.u16(base + 4);
    if (baseLayersRead + numLayers > mostLayers) return { layers, isPartial: true };
    colr.checkCount(layersAt + first * 4, numLayers, 4);
    const own = Array.from({ length: numLayers }, (_, k): ReadLayer => {
      const at = layersAt + (first + k) * 4;
      return { gid: colr.u16(at), fill: colorOf(colr.u16(at + 2)) };
    });
    baseLayersRead += numLayers;
    layers.set(colr.u16(base), own);
  }
  if (colr.u16(0) === 0) return { layers, isPartial: false };

  // Version 1: what has paints is drawn with them, and not with the plain layers
  let isPartial = false;
  let read = 0;
  const u24 = (at: number) => colr.u8(at) * 65536 + colr.u16(at + 1);
  const f2dot14 = (at: number) => colr.i16(at) / 16384;
  const fixed = (at: number) => colr.i32(at) / 65536;
  const [glyphList, layerList] = [colr.u32(14), colr.u32(18)];

  /** Formats that only move what is below them, with an offset for variations in the odd ones. */
  const transformAt = (at: number, format: number): Affine | null => {
    const about = (inner: Affine, x: number, y: number): Affine =>
      compose({ ...IDENTITY, dx: x, dy: y }, compose(inner, { ...IDENTITY, dx: -x, dy: -y }));
    const turn = (angle: number): Affine => ({ xx: Math.cos(angle), xy: Math.sin(angle), yx: -Math.sin(angle), yy: Math.cos(angle), dx: 0, dy: 0 });
    const skew = (x: number, y: number): Affine => ({ ...IDENTITY, yx: -Math.tan(x), xy: Math.tan(y) });
    const half = (offset: number) => f2dot14(at + offset) * Math.PI;
    switch (format - (format % 2)) {
      case 12: {
        const m = at + u24(at + 4);
        return { xx: fixed(m), xy: fixed(m + 4), yx: fixed(m + 8), yy: fixed(m + 12), dx: fixed(m + 16), dy: fixed(m + 20) };
      }
      case 14: return { ...IDENTITY, dx: colr.i16(at + 4), dy: colr.i16(at + 6) };
      case 16: return { ...IDENTITY, xx: f2dot14(at + 4), yy: f2dot14(at + 6) };
      case 18: return about({ ...IDENTITY, xx: f2dot14(at + 4), yy: f2dot14(at + 6) }, colr.i16(at + 8), colr.i16(at + 10));
      case 20: return { ...IDENTITY, xx: f2dot14(at + 4), yy: f2dot14(at + 4) };
      case 22: return about({ ...IDENTITY, xx: f2dot14(at + 4), yy: f2dot14(at + 4) }, colr.i16(at + 6), colr.i16(at + 8));
      case 24: return turn(half(4));
      case 26: return about(turn(half(4)), colr.i16(at + 6), colr.i16(at + 8));
      case 28: return skew(half(4), half(6));
      case 30: return about(skew(half(4), half(6)), colr.i16(at + 8), colr.i16(at + 10));
      default: return null;
    }
  };

  const stopsAt = (at: number, isVariable: boolean): Gradient["stops"] => {
    const size = isVariable ? 10 : 6;
    return Array.from({ length: Math.min(colr.u16(at + 1), 256) }, (_, i) => {
      const stop = at + 3 + i * size;
      return { offset: f2dot14(stop), color: colorOf(colr.u16(stop + 2), f2dot14(stop + 4)) ?? "#000000" };
    });
  };

  /** What fills a glyph: a color, a gradient, or null for what is not known here. */
  const fillAt = (at: number, transform: Affine, depth: number): Pick<ReadLayer, "fill" | "gradient"> | null => {
    if (depth > DEEPEST) return null;
    const format = colr.u8(at);
    if (format === 2 || format === 3) return { fill: colorOf(colr.u16(at + 1), f2dot14(at + 3)) };
    const moved = transformAt(at, format);
    if (moved) return fillAt(at + u24(at + 1), compose(transform, moved), depth + 1);
    if (format < 4 || format > 9) return null;
    const stops = stopsAt(at + u24(at + 1), format % 2 === 1);
    const place = (x: number, y: number): Point2D => apply(transform, x, y);
    const v = (i: number) => colr.i16(at + 4 + i * 2);
    let gradient: Gradient;
    if (format >= 8) {
      const [x, y] = [v(0), v(1)];
      const [from, to] = [(f2dot14(at + 8) + 1) / 2, (f2dot14(at + 10) + 1) / 2];
      if (to <= from) return null;
      gradient = { type: "sweep", stops: stops.map(({ offset, color }) => ({ offset: from + offset * (to - from), color })), start: place(x, y), end: place(x + SWEEP_AXIS, y), side: place(x, y + SWEEP_AXIS) };
    } else if (format < 6) {
      gradient = { type: "linear", stops, start: place(v(0), v(1)), end: place(v(2), v(3)), side: place(v(4), v(5)) };
    } else {
      const [x0, y0, r0, x1, y1, r1] = [v(0), v(1), colr.u16(at + 8), v(3), v(4), colr.u16(at + 14)];
      if (r1 <= r0) return null;
      const focus: Point2D = [(x0 - x1) / r1, (y0 - y1) / r1];
      gradient = {
        type: "radial",
        // A first circle of some size is where the first color ends
        stops: r0 > 0 ? stops.map(({ offset, color }) => ({ offset: (r0 + offset * (r1 - r0)) / r1, color })) : stops,
        start: place(x1, y1),
        end: place(x1 + r1, y1),
        side: place(x1, y1 + r1),
        ...((focus[0] !== 0 || focus[1] !== 0) && { focus }),
      };
    }
    return { fill: plainColor(gradient), gradient };
  };

  const collect = (at: number, transform: Affine, out: ReadLayer[], depth: number): void => {
    if (depth > DEEPEST || ++read > MOST_PAINTS) {
      isPartial = true;
      return;
    }
    const format = colr.u8(at);
    if (format === 1) {
      if (layerList === 0) {
        isPartial = true;
        return;
      }
      const [length, first] = [colr.u8(at + 1), colr.u32(at + 2)];
      for (let i = 0; i < length; i++) collect(layerList + colr.u32(layerList + 4 + (first + i) * 4), transform, out, depth + 1);
      return;
    }
    if (format === 10) {
      const fill = fillAt(at + u24(at + 1), transform, depth + 1);
      if (!fill) isPartial = true;
      const isMoved = Object.entries(IDENTITY).some(([key, value]) => Math.abs(transform[key as keyof Affine] - value) > 1e-6);
      out.push({ gid: colr.u16(at + 4), fill: undefined, ...fill, ...(isMoved && { transform }) });
      return;
    }
    if (format === 11) {
      const other = paints.get(colr.u16(at + 1));
      if (other !== undefined) collect(other, transform, out, depth + 1);
      return;
    }
    if (format === 32) {
      const mode = colr.u8(at + 4);
      const part = (offset: number): ReadLayer[] => {
        const own: ReadLayer[] = [];
        collect(at + u24(at + offset), transform, own, depth + 1);
        return own;
      };
      const blend = BLEND_MODES.get(mode);
      if (mode === MODE.clear) return;
      if (mode === MODE.source) out.push(...part(1));
      else if (mode === MODE.backdropOver) out.push(...part(1), ...part(5));
      else {
        out.push(...part(5));
        if (blend) out.push(...part(1).map((layer) => ({ ...layer, blend })));
        else if (mode === MODE.sourceOver) out.push(...part(1));
        else if (mode !== MODE.backdrop) isPartial = true;
      }
      return;
    }
    const moved = transformAt(at, format);
    if (moved) collect(at + u24(at + 1), compose(transform, moved), out, depth + 1);
    else isPartial = true;
  };

  const paints = new Map<number, number>();
  if (glyphList !== 0) {
    const listed = colr.u32(glyphList);
    colr.checkCount(glyphList + 4, listed, 6);
    for (let i = 0; i < listed; i++) paints.set(colr.u16(glyphList + 4 + i * 6), glyphList + colr.u32(glyphList + 6 + i * 6));
  }
  for (const [gid, at] of paints) {
    const own: ReadLayer[] = [];
    collect(at, IDENTITY, own, 0);
    if (own.length > 0) layers.set(gid, own);
  }
  return { layers, isPartial };
}
