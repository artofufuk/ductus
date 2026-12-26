/**
 * Color fonts: COLR version 0 and CPAL. Contours that have a fill become
 * layers of their glyph, one for each run of the same color. Every layer is a
 * glyph of its own; programs without color fonts show the glyph itself.
 */
import type { FontProject, GlyphComponent, GlyphContour, GlyphData, GlyphLayer } from "@ductus/shared";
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
}

export interface ColorLayers {
  /** The project with the glyphs of the layers behind its own. */
  project: FontProject;
  /** Layers of each glyph in color, from the back to the front. */
  layers: Map<string, ColorLayer[]>;
}

const byFill = ({ fill }: GlyphContour) => fill?.toLowerCase();

/** Runs of contours with the same fill, as [from, to) into the contours. */
function runsOf(contours: readonly GlyphContour[]): { from: number; to: number; fill: string | undefined }[] {
  const runs: { from: number; to: number; fill: string | undefined }[] = [];
  contours.forEach((contour, i) => {
    const last = runs[runs.length - 1];
    if (last && last.fill === byFill(contour)) last.to = i + 1;
    else runs.push({ from: i, to: i + 1, fill: byFill(contour) });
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
    if (!glyph.contours.some(byFill) && !parts.some((part) => part.layers)) return undefined;

    const own: ColorLayer[] = [];
    // The first contour lies in front, as the first path does in Illustrator
    for (const { from, to, fill } of runsOf(glyph.contours).reverse()) {
      own.push({ fill, glyph: add(glyph, (layer) => ({ contours: layer.contours.slice(from, to), components: [] })) });
    }
    /** The i-th component of a layer, drawing `base` instead of its own glyph. */
    const placed = (i: number, component: GlyphComponent, base: string) => (layer: GlyphLayer) => ({
      contours: [],
      components: [{ ...(layer.components?.[i] ?? component), baseGlyph: base }],
    });
    for (const { i, component, layers: theirs } of parts) {
      for (const { glyph: base, fill } of theirs ?? [{ glyph: component.baseGlyph, fill: undefined }]) {
        own.push({ fill, glyph: add(glyph, placed(i, component, base)) });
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
  const hex = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(fill);
  if (!hex) return [0, 0, 0, 255];
  const [r, g, b] = [0, 2, 4].map((at) => parseInt(hex[1].slice(at, at + 2), 16));
  return [b, g, r, hex[2] === undefined ? 255 : parseInt(hex[2], 16)];
}

/** The COLR and CPAL tables. */
export function colorTables({ layers }: ColorLayers, glyphIds: ReadonlyMap<string, number>, warnings: string[]): TableEntry[] {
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
    layers: own.flatMap(({ glyph, fill }) => (glyphIds.has(glyph) ? [[glyphIds.get(glyph)!, paletteIndex(fill)] as const] : [])),
  }));
  const layerCount = records.reduce((n, record) => n + record.layers.length, 0);
  if (layerCount > 0xffff) throw new Error(`The font has ${layerCount} color layers; a font can have ${0xffff}`);

  const colr = new BinaryWriter(14 + records.length * 6 + layerCount * 4);
  colr.uint16(0).uint16(records.length).uint32(14).uint32(14 + records.length * 6).uint16(layerCount);
  let first = 0;
  for (const { gid, layers: own } of records) {
    colr.uint16(gid).uint16(first).uint16(own.length);
    first += own.length;
  }
  for (const [gid, index] of records.flatMap((record) => record.layers)) colr.uint16(gid).uint16(index);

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
