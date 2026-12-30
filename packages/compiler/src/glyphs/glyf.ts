/** TrueType outlines: the glyf, loca and maxp tables. */
import type { FontProject, GlyphComponent, GlyphData } from "@ductus/shared";
import { BinaryWriter, fitsF2Dot14, fitsInt16 } from "../binary.js";
import { apply, componentTransform, compose, decomposedContours, isTurned, transformBBox, type Affine } from "./components.js";
import { MetricsBuilder, type CompiledOutlines } from "./extents.js";
import { orderGlyphs, type GlyphOrder } from "./order.js";
import { mergeBBox, pointsBBox, type BBox } from "./outline.js";
import { Cursor, readSimplePoints, viewOf } from "./records.js";
import { STACK_DEPTH, trueTypeHinter } from "../hinting/truetype.js";
import type { Hinting } from "../hinting/zones.js";
import { unitsPerEmOf } from "../tables/metrics.js";
import type { TTPoint } from "./quadratic.js";
import { buildSimpleGlyph, type Instruct, type SimpleGlyph } from "./simple.js";
import { contoursOverlap, removeOverlaps } from "./remove-overlaps.js";

const COMPONENT_FLAG = {
  ArgsAreWords: 0x0001,
  ArgsAreXYValues: 0x0002,
  RoundXYToGrid: 0x0004,
  HasScale: 0x0008,
  MoreComponents: 0x0020,
  HasXAndYScale: 0x0040,
  HasTwoByTwo: 0x0080,
} as const;

/** Smooth in both directions, and set on the grid of the screen only where there are instructions, at every size. */
const GASP = [0, 1, 0, 1, 0xff, 0xff, 0, 0x0f];
/**
 * PUSHW 511, SCANCTRL, PUSHB 4, SCANTYPE: keeps thin parts of letters without
 * hints from breaking up at small sizes, as Google Fonts asks of such fonts.
 */
const PREP = [0xb8, 0x01, 0xff, 0x85, 0xb0, 0x04, 0x8d];

/** numberOfContours and the bounding box. */
const GLYPH_HEADER_SIZE = 10;

interface PlacedComponent {
  component: GlyphComponent;
  gid: number;
}

/** What a glyph is written as: contours, components (at least one), or nothing. */
type GlyphRecord = { kind: "simple"; glyph: SimpleGlyph } | { kind: "composite"; components: PlacedComponent[] } | { kind: "empty" };

const EMPTY: GlyphRecord = { kind: "empty" };

function glyphRecord(
  glyph: GlyphData,
  order: GlyphOrder,
  tolerance: number,
  warnings: string[],
  keepAll: boolean,
  instruct: Instruct | null,
  shouldRemoveOverlaps = false
): GlyphRecord {
  if (glyph.contours.length === 0 && canStayComposite(glyph, order)) {
    const components = placedComponents(glyph, order, warnings);
    if (components.length === 0) return EMPTY;
    if (!shouldRemoveOverlaps || !contoursOverlap(decomposedContours(glyph, order.byName, []))) {
      return { kind: "composite", components };
    }
  }
  const raw = glyph.components.length > 0 ? decomposedContours(glyph, order.byName, warnings) : glyph.contours;
  const contours = shouldRemoveOverlaps ? removeOverlaps(raw, () => warnings.push(`Glyph '${glyph.name}': its overlapping contours almost touch and were left as they are`)) : raw;
  const simple = buildSimpleGlyph(glyph.name, contours, tolerance, warnings, keepAll, instruct);
  return simple ? { kind: "simple", glyph: simple } : EMPTY;
}

/**
 * Whether a glyf record can refer to the glyph's components. It has no room
 * for scales of 2 and more or offsets beyond 16 bits, cannot use a glyph that
 * is not exported, and must not lead back to itself. Such a glyph is drawn
 * out, like one that has contours too.
 */
function canStayComposite(glyph: GlyphData, { ids, byName }: GlyphOrder): boolean {
  const fits = glyph.components.every((component) => {
    const isHelper = byName.has(component.baseGlyph) && !ids.has(component.baseGlyph);
    if (isHelper) return false;
    const { xx, xy, yx, yy, dx, dy } = componentTransform(component);
    return [xx, xy, yx, yy].every(fitsF2Dot14) && [dx, dy].every((offset) => fitsInt16(Math.round(offset)));
  });
  return fits && !isCircular(glyph, byName);
}

/** Whether following the components of `glyph` leads back to it. */
function isCircular(glyph: GlyphData, byName: ReadonlyMap<string, GlyphData>): boolean {
  const seen = new Set<string>();
  const leadsBack = ({ components }: GlyphData): boolean =>
    components.some(({ baseGlyph }) => {
      if (baseGlyph === glyph.name) return true;
      if (seen.has(baseGlyph)) return false;
      seen.add(baseGlyph);
      const base = byName.get(baseGlyph);
      return base !== undefined && leadsBack(base);
    });
  return leadsBack(glyph);
}

function placedComponents(glyph: GlyphData, order: GlyphOrder, warnings: string[]): PlacedComponent[] {
  return glyph.components.flatMap((component) => {
    const gid = order.ids.get(component.baseGlyph);
    if (gid !== undefined) return { component, gid };
    warnings.push(`Composite glyph '${glyph.name}' references missing glyph '${component.baseGlyph}'`);
    return [];
  });
}

/** What a glyph amounts to with its components drawn: for its bounding box, and for maxp. */
interface GlyphStats {
  bbox: BBox | null;
  points: number;
  contours: number;
  /** Levels of components below the glyph. */
  depth: number;
}

const NO_STATS: GlyphStats = { bbox: null, points: 0, contours: 0, depth: 0 };

/** The stats of every glyph, in glyph ID order. No record refers to itself, directly or not. */
function resolveStats(records: GlyphRecord[]): GlyphStats[] {
  const known = new Map<number, GlyphStats>();
  const statsOf = (gid: number): GlyphStats => {
    const stats = known.get(gid) ?? compute(records[gid]);
    known.set(gid, stats);
    return stats;
  };
  const compute = (record: GlyphRecord): GlyphStats => {
    if (record.kind === "empty") return NO_STATS;
    if (record.kind === "simple") {
      const { bbox, pointCount: points, contourCount: contours } = record.glyph;
      return { bbox, points, contours, depth: 0 };
    }
    const total: GlyphStats = { ...NO_STATS };
    for (const { component, gid } of record.components) {
      const part = statsOf(gid);
      const transform = componentTransform(component);
      const bbox = isTurned(transform) ? pointsBBox(pointsOf(gid, transform)) : part.bbox && transformBBox(part.bbox, transform);
      total.bbox = mergeBBox(total.bbox, bbox);
      total.points += part.points;
      total.contours += part.contours;
      total.depth = Math.max(total.depth, part.depth);
    }
    total.depth++;
    return total;
  };
  /** The points of a glyph where `transform` puts them. */
  const pointsOf = (gid: number, transform: Affine): { x: number; y: number }[] => {
    const record = records[gid];
    if (record.kind === "empty") return [];
    if (record.kind === "composite") {
      return record.components.flatMap(({ component, gid: base }) => pointsOf(base, compose(transform, componentTransform(component))));
    }
    const { bytes, contourCount } = record.glyph;
    const { xs, ys } = readSimplePoints(new Cursor(viewOf(bytes), GLYPH_HEADER_SIZE), contourCount);
    return xs.map((xValue, i) => {
      const [x, y] = apply(transform, xValue, ys[i]);
      return { x: Math.round(x), y: Math.round(y) };
    });
  };
  return records.map((_, gid) => statsOf(gid));
}

function writeComponent(w: BinaryWriter, { component, gid }: PlacedComponent, more: boolean): void {
  const { xx, xy, yx, yy, dx, dy } = componentTransform(component);
  const differ = (a: number, b: number) => Math.abs(a - b) > 1e-6;
  let form: number = 0;
  let scale: number[] = [];
  if (differ(xy, 0) || differ(yx, 0)) [form, scale] = [COMPONENT_FLAG.HasTwoByTwo, [xx, xy, yx, yy]];
  else if (differ(xx, yy)) [form, scale] = [COMPONENT_FLAG.HasXAndYScale, [xx, yy]];
  else if (differ(xx, 1)) [form, scale] = [COMPONENT_FLAG.HasScale, [xx]];

  const { ArgsAreWords, ArgsAreXYValues, RoundXYToGrid, MoreComponents } = COMPONENT_FLAG;
  w.uint16(ArgsAreWords | ArgsAreXYValues | RoundXYToGrid | form | (more ? MoreComponents : 0));
  w.uint16(gid).int16(dx).int16(dy);
  for (const value of scale) w.f2dot14(value);
}

function encodeComposite(components: PlacedComponent[], bbox: BBox | null): Uint8Array {
  const { xMin, yMin, xMax, yMax } = bbox ?? { xMin: 0, yMin: 0, xMax: 0, yMax: 0 };
  const w = new BinaryWriter(64);
  w.int16(-1).int16(xMin).int16(yMin).int16(xMax).int16(yMax);
  components.forEach((component, i) => writeComponent(w, component, i < components.length - 1));
  return w.pad4().toUint8Array();
}

/** maxp version 1.0. */
function encodeMaxp(records: GlyphRecord[], stats: GlyphStats[], isHinted: boolean): Uint8Array {
  const max = { instructions: 0, points: 0, contours: 0, compositePoints: 0, compositeContours: 0, components: 0, depth: 0 };
  records.forEach((record, gid) => {
    const { points, contours, depth } = stats[gid];
    if (record.kind === "simple") {
      max.instructions = Math.max(max.instructions, record.glyph.instructionLength ?? 0);
      max.points = Math.max(max.points, points);
      max.contours = Math.max(max.contours, contours);
    } else if (record.kind === "composite") {
      max.compositePoints = Math.max(max.compositePoints, points);
      max.compositeContours = Math.max(max.compositeContours, contours);
      max.components = Math.max(max.components, record.components.length);
      max.depth = Math.max(max.depth, depth);
    }
  });
  const w = new BinaryWriter(32);
  w.uint32(0x00010000).uint16(records.length);
  w.uint16(max.points).uint16(max.contours).uint16(max.compositePoints).uint16(max.compositeContours);
  w.uint16(2); // maxZones
  w.zeros(8); // twilight points, storage, functions, instructions
  w.uint16(isHinted ? STACK_DEPTH : 1); // stack: `prep` pushes one value at a time without hints
  w.uint16(max.instructions);
  w.uint16(max.components).uint16(max.depth);
  return w.toUint8Array();
}

export interface TrueTypeOutlines extends CompiledOutlines {
  glyf: Uint8Array;
  /** 32-bit offsets. */
  loca: Uint8Array;
}

/**
 * Compiles a project's glyphs, with curves within `tolerance` font units of
 * the drawing. The glyphs in `keepAll` get every point written out.
 */
export function compileTrueTypeOutlines(
  project: FontProject,
  tolerance: number,
  warnings: string[],
  keepAll: ReadonlySet<string> = new Set(),
  hinting: Hinting | null = null,
  unhinted: ReadonlySet<string> = new Set(),
  others: { zones: Hinting["zones"][]; rings: (glyphName: string) => (TTPoint[][] | null)[] } | null = null,
  shouldRemoveOverlaps = false
): TrueTypeOutlines {
  const order = orderGlyphs(project, warnings);
  const hinter = hinting && trueTypeHinter(hinting, { unitsPerEm: unitsPerEmOf(project.metrics), xHeight: project.metrics.xHeight }, others?.zones);
  const instructFor = (name: string): Instruct | null =>
    !hinter || unhinted.has(name)
      ? null
      : (rings) => hinter.instruct(rings, others ? () => others.rings(name).map((own) => own ?? rings) : undefined, project.glyphs[name]?.nudges);
  const records = order.glyphs.map((glyph) => glyphRecord(glyph, order, tolerance, warnings, keepAll.has(glyph.name), instructFor(glyph.name), shouldRemoveOverlaps));
  const stats = resolveStats(records);

  const metrics = new MetricsBuilder(order);
  const glyfWriter = new BinaryWriter(records.length * 64);
  const locaWriter = new BinaryWriter((records.length + 1) * 4);
  records.forEach((record, gid) => {
    const glyph = order.glyphs[gid];
    metrics.add(glyph, Math.round(glyph.advanceWidth || 0), stats[gid].bbox);
    locaWriter.uint32(glyfWriter.length);
    if (record.kind === "simple") glyfWriter.bytes(record.glyph.bytes);
    else if (record.kind === "composite") glyfWriter.bytes(encodeComposite(record.components, stats[gid].bbox));
  });
  locaWriter.uint32(glyfWriter.length);
  if (glyfWriter.length === 0) glyfWriter.uint32(0); // some readers refuse an empty glyf table

  const glyf = glyfWriter.toUint8Array();
  const loca = locaWriter.toUint8Array();
  return {
    ...metrics.finish(),
    glyphIds: order.ids,
    glyf,
    loca,
    tables: [
      { tag: "glyf", data: glyf },
      { tag: "loca", data: loca },
      { tag: "maxp", data: encodeMaxp(records, stats, hinter !== null) },
      { tag: "gasp", data: Uint8Array.from(GASP) },
      ...(hinter && hinter.cvt.length > 0 ? [{ tag: "cvt ", data: hinter.cvt.reduce((w, value) => w.int16(value), new BinaryWriter(hinter.cvt.length * 2)).toUint8Array() }] : []),
      { tag: "prep", data: hinter ? hinter.prep : Uint8Array.from(PREP) },
    ],
  };
}
