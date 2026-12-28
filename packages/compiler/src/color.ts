/**
 * Color fonts: COLR and CPAL. Contours that have a fill become layers of their
 * glyph, one for each run of the same color. Every layer is a glyph of its own;
 * programs without color fonts show the glyph itself. Glyphs with gradients are
 * written twice: with them (version 1), and in plain colors for older programs.
 * So are glyphs whose layers mix with those behind them.
 */
import { encodePaints } from "./colr-paint.js";
import { componentTransform, apply } from "./glyphs/components.js";
import type { CompiledGlyph } from "./glyphs/extents.js";
import { mergeBBox, type BBox } from "./glyphs/outline.js";
import { moveGradient, paintKey, plainColor, rgba } from "./gradient.js";
import type { BlendMode, FontProject, Gradient, GlyphComponent, GlyphContour, GlyphData, GlyphLayer } from "@ductus/shared";
import { BinaryWriter } from "./binary.js";
import type { TableEntry } from "./sfnt.js";

/** Stands for the color of the text. */
const FOREGROUND = 0xffff;
const MAX_COLORS = 0xfffe;

interface ColorLayer {
  /** Name of the glyph that the layer draws. */
  glyph: string;
  /** Undefined for the color of the text. */
  fill: string | undefined;
  gradient?: Gradient | undefined;
  blend?: BlendMode | undefined;
}

export interface ColorLayers {
  /** The project with the glyphs of the layers behind its own. */
  project: FontProject;
  /** Layers of each glyph in color, from the back to the front. */
  layers: Map<string, ColorLayer[]>;
}

const byFill = ({ fill, gradient }: GlyphContour) => fill?.toLowerCase() ?? (gradient && plainColor(gradient));

/** Runs of contours with the same fill, as [from, to) into the contours. */
interface Run {
  from: number;
  to: number;
  fill: string | undefined;
  gradient: Gradient | undefined;
  blend: BlendMode | undefined;
}

function runsOf(contours: readonly GlyphContour[]): Run[] {
  const runs: Run[] = [];
  contours.forEach((contour, i) => {
    const last = runs[runs.length - 1];
    if (last && paintKey(contours[last.from]) === paintKey(contour)) last.to = i + 1;
    else runs.push({ from: i, to: i + 1, fill: byFill(contour), gradient: contour.gradient, blend: contour.blend });
  });
  return runs;
}

/** Null when nothing in the project has a color. */
export function colorLayers(project: FontProject): ColorLayers | null {
  const layers = new Map<string, ColorLayer[]>();
  const added: Record<string, GlyphData> = {};
  const visiting = new Set<string>();

  const add = (glyph: GlyphData, part: (layer: GlyphLayer) => Pick<GlyphLayer, "contours" | "components">): string => {
    let n = 0;
    let name = "";
    do name = `${glyph.name}.color${n++}`;
    while (name in project.glyphs || name in added);
    const make = (layer: GlyphLayer): GlyphLayer => ({ advanceWidth: layer.advanceWidth, anchors: [], ...part(layer) });
    const own = make(glyph);
    added[name] = {
      name,
      unicode: null,
      status: glyph.status,
      ...own,
      components: own.components ?? [],
      ...(glyph.layers && { layers: Object.fromEntries(Object.entries(glyph.layers).map(([id, layer]) => [id, make(layer)])) }),
    };
    return name;
  };

  const layersOf = (name: string): ColorLayer[] | undefined => {
    const known = layers.get(name);
    if (known) return known;
    const glyph = project.glyphs[name];
    if (!glyph || visiting.has(name)) return undefined;
    visiting.add(name);
    const parts = glyph.components.map((component, i) => ({ i, component, layers: layersOf(component.baseGlyph) }));
    visiting.delete(name);
    if (!glyph.contours.some((contour) => byFill(contour) || contour.blend) && !parts.some((part) => part.layers)) return undefined;

    const own: ColorLayer[] = [];
    // The first contour lies in front, as the first path does in Illustrator
    for (const { from, to, fill, gradient, blend } of runsOf(glyph.contours).reverse()) {
      own.push({ fill, gradient, blend, glyph: add(glyph, (layer) => ({ contours: layer.contours.slice(from, to), components: [] })) });
    }
    /** The i-th component of a layer, drawing `base` instead of its own glyph. */
    const placed = (i: number, component: GlyphComponent, base: string) => (layer: GlyphLayer) => ({
      contours: [],
      components: [{ ...(layer.components?.[i] ?? component), baseGlyph: base }],
    });
    for (const { i, component, layers: theirs } of parts) {
      const transform = componentTransform(component);
      const plain: ColorLayer[] = [{ glyph: component.baseGlyph, fill: undefined }];
      for (const { glyph: base, fill, gradient, blend } of theirs ?? plain) {
        own.push({ fill, blend, gradient: gradient && moveGradient(gradient, (x, y) => apply(transform, x, y)), glyph: add(glyph, placed(i, component, base)) });
      }
    }
    layers.set(name, own);
    return own;
  };

  for (const [name, glyph] of Object.entries(project.glyphs)) if (glyph.export !== false) layersOf(name);
  if (layers.size === 0) return null;
  return {
    layers,
    project: {
      ...project,
      glyphs: { ...project.glyphs, ...added },
      ...(project.glyphOrder && { glyphOrder: [...project.glyphOrder, ...Object.keys(project.glyphs), ...Object.keys(added)] }),
    },
  };
}

/** `#rrggbb` or `#rrggbbaa` as blue, green, red and alpha; black for anything else. */
function bgra(fill: string): [number, number, number, number] {
  const [r, g, b, a] = rgba(fill);
  return [b, g, r, a];
}

/** ClipList (format 1) with deduplicated ClipBoxFormat1 bounds for painted COLR v1 glyphs. */
function encodeClipList(
  painted: readonly { gid: number; layers: readonly { gid: number }[] }[],
  glyphs: readonly Pick<CompiledGlyph, "gid" | "bbox">[]
): Uint8Array | null {
  const bboxByGid = new Map<number, BBox | null>();
  for (const { gid, bbox } of glyphs) bboxByGid.set(gid, bbox);

  const entries: { gid: number; box: BBox }[] = [];
  for (const { gid, layers: own } of painted) {
    let box: BBox | null = null;
    for (const layer of own) {
      const layerBox = bboxByGid.get(layer.gid) ?? null;
      if (layerBox) box = mergeBBox(box, layerBox);
    }
    if (!box) box = bboxByGid.get(gid) ?? null;
    if (box) entries.push({ gid, box });
  }
  if (entries.length === 0) return null;

  const headerSize = 5 + entries.length * 7;
  const known = new Map<string, number>();
  const boxes = new BinaryWriter(entries.length * 9);
  const records = entries.map(({ gid, box }) => {
    const key = `${box.xMin},${box.yMin},${box.xMax},${box.yMax}`;
    let offset = known.get(key);
    if (offset === undefined) {
      offset = headerSize + boxes.length;
      known.set(key, offset);
      boxes.uint8(1).int16(box.xMin).int16(box.yMin).int16(box.xMax).int16(box.yMax);
    }
    return { gid, offset };
  });

  const w = new BinaryWriter(headerSize + boxes.length);
  w.uint8(1).uint32(records.length);
  for (const { gid, offset } of records) {
    w.uint16(gid).uint16(gid).uint8((offset >> 16) & 0xff).uint16(offset & 0xffff);
  }
  return w.bytes(boxes.toUint8Array()).toUint8Array();
}

/** The COLR and CPAL tables. */
export function colorTables(
  { layers }: ColorLayers,
  glyphIds: ReadonlyMap<string, number>,
  warnings: string[],
  glyphs?: readonly Pick<CompiledGlyph, "gid" | "bbox">[]
): TableEntry[] {
  const palette = new Map<string, number>();
  const paletteIndex = (fill: string | undefined): number => {
    if (fill === undefined) return FOREGROUND;
    const known = palette.get(fill);
    if (known !== undefined) return known;
    if (palette.size >= MAX_COLORS) {
      warnings.push(`More than ${MAX_COLORS} colors; '${fill}' is written in the color of the text`);
      return FOREGROUND;
    }
    palette.set(fill, palette.size);
    return palette.size - 1;
  };
  const bases = [...layers]
    .flatMap(([name, own]) => (glyphIds.has(name) ? [{ gid: glyphIds.get(name)!, own }] : []))
    .sort((a, b) => a.gid - b.gid);
  const records = bases.map(({ gid, own }) => ({
    gid,
    layers: own.flatMap(({ glyph, fill, gradient, blend }) => (glyphIds.has(glyph) ? [{ gid: glyphIds.get(glyph)!, color: paletteIndex(fill), gradient, blend }] : [])),
  }));
  const layerCount = records.reduce((n, record) => n + record.layers.length, 0);
  if (layerCount > 0xffff) throw new Error(`The font has ${layerCount} color layers; a font can have ${0xffff}`);

  const painted = records.filter(({ layers: own }) => own.some(({ gradient, blend }) => gradient || blend));
  const paints = painted.length > 0 ? encodePaints(painted, (color) => paletteIndex(color.toLowerCase())) : null;
  const clipList = paints && glyphs ? encodeClipList(painted, glyphs) : null;
  const header = paints ? 34 : 14;
  const plainEnd = header + records.length * 6 + layerCount * 4;
  const clipOffset = paints && clipList ? plainEnd + paints.baseGlyphs.length + paints.layers.length : 0;
  const colr = new BinaryWriter(plainEnd + (paints ? paints.baseGlyphs.length + paints.layers.length + (clipList?.length ?? 0) : 0));
  colr.uint16(paints ? 1 : 0).uint16(records.length).uint32(header).uint32(header + records.length * 6).uint16(layerCount);
  // Glyphs and layers with gradients or blending, with clip boxes; no index maps or variations
  if (paints) colr.uint32(plainEnd).uint32(plainEnd + paints.baseGlyphs.length).uint32(clipOffset).zeros(8);
  let first = 0;
  for (const { gid, layers: own } of records) {
    colr.uint16(gid).uint16(first).uint16(own.length);
    first += own.length;
  }
  for (const { gid, color } of records.flatMap((record) => record.layers)) colr.uint16(gid).uint16(color);
  if (paints) {
    colr.bytes(paints.baseGlyphs).bytes(paints.layers);
    if (clipList) colr.bytes(clipList);
  }

  // One entry at least: some readers refuse a palette without colors
  const colors = palette.size > 0 ? [...palette.keys()] : ["#000000"];
  const cpal = new BinaryWriter(14 + colors.length * 4);
  cpal.uint16(0).uint16(colors.length).uint16(1).uint16(colors.length).uint32(14).uint16(0);
  for (const color of colors) for (const value of bgra(color)) cpal.uint8(value);
  return [
    { tag: "COLR", data: colr.toUint8Array() },
    { tag: "CPAL", data: cpal.toUint8Array() },
  ];
}
