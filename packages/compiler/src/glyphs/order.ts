/** Which glyphs of a project the font has, and in which order. */
import type { FontProject, GlyphContour, GlyphData, GlyphNode } from "@ductus/shared";
import { fontGlyphNames } from "./font-names.js";

const MAX_GLYPHS = 0xffff;

/** Glyphs the font starts with, drawn here when the project does not have them. */
const LEADING_GLYPHS: readonly { name: string; synthesize: (project: FontProject) => GlyphData }[] = [
  { name: ".notdef", synthesize: synthesizeNotdef },
  { name: "space", synthesize: synthesizeSpace },
];

function rectangle(x0: number, y0: number, x1: number, y1: number, counterClockwise: boolean): GlyphContour {
  const [a, b, c, d] = [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ];
  const corners = counterClockwise ? [a, b, c, d] : [a, d, c, b];
  const nodes: GlyphNode[] = corners.map(([x, y]) => ({ x, y, inX: x, inY: y, outX: x, outY: y, degree: 1 }));
  return { closed: true, nodes };
}

function blankGlyph(name: string, unicode: number | null, advanceWidth: number): GlyphData {
  return { name, unicode, status: "approved", advanceWidth, contours: [], anchors: [], components: [] };
}

/** A hollow box, half an em wide and as high as the capitals. */
function synthesizeNotdef(project: FontProject): GlyphData {
  const { unitsPerEm, capHeight, ascender } = project.metrics;
  const upm = unitsPerEm || 1000;
  const advance = Math.round(upm * 0.5);
  const top = Math.round(capHeight || ascender * 0.85 || upm * 0.7);
  const stroke = Math.max(10, Math.round(upm * 0.05));
  const left = stroke;
  const right = Math.max(left + stroke * 3, advance - left);
  const height = Math.max(stroke * 3, top);
  return {
    ...blankGlyph(".notdef", null, advance),
    contours: [
      rectangle(left, 0, right, height, true),
      rectangle(left + stroke, stroke, right - stroke, height - stroke, false),
    ],
  };
}

/** Leaves U+0020 to a glyph of the project that has it under another name. */
function synthesizeSpace(project: FontProject): GlyphData {
  const isTaken = Object.values(project.glyphs).some(
    (glyph) => glyph.export !== false && (glyph.unicode === 0x0020 || glyph.unicodes?.includes(0x0020))
  );
  return blankGlyph("space", isTaken ? null : 0x0020, Math.round((project.metrics.unitsPerEm || 1000) / 4));
}

/**
 * The glyphs of the font in glyph ID order: `.notdef` and `space`, then the
 * project's glyph order, then the rest as the project lists them. Glyphs with
 * `export: false` are left out.
 */
export function resolveOrderedGlyphs(project: FontProject): GlyphData[] {
  const exported = (name: string): GlyphData | undefined => {
    const glyph = project.glyphs[name];
    return glyph && glyph.export !== false ? glyph : undefined;
  };
  const byName = new Map(LEADING_GLYPHS.map(({ name, synthesize }) => [name, exported(name) ?? synthesize(project)]));
  for (const name of [...(project.glyphOrder ?? []), ...Object.keys(project.glyphs)]) {
    const glyph = byName.has(name) ? undefined : exported(name);
    if (glyph) byName.set(name, glyph);
  }
  return [...byName.values()];
}

export interface GlyphOrder {
  /** In glyph ID order. */
  glyphs: GlyphData[];
  ids: Map<string, number>;
  /** Names of the glyphs in the font, in glyph ID order. */
  fontNames: string[];
  /** Every glyph a component can refer to, glyphs that are not exported included. */
  byName: Map<string, GlyphData>;
}

/** Throws when there are more glyphs than a font can number. */
export function orderGlyphs(project: FontProject, warnings: string[]): GlyphOrder {
  const glyphs = resolveOrderedGlyphs(project);
  if (glyphs.length > MAX_GLYPHS) throw new Error(`Font has ${glyphs.length} glyphs; OpenType allows at most ${MAX_GLYPHS}`);
  const ids = new Map<string, number>();
  const byName = new Map(Object.entries(project.glyphs));
  glyphs.forEach((glyph, gid) => {
    ids.set(glyph.name, gid);
    byName.set(glyph.name, glyph);
  });
  return { glyphs, ids, byName, fontNames: fontGlyphNames(glyphs, warnings) };
}
