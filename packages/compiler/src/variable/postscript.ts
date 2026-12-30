/** The CFF2 table of a variable font with PostScript outlines. */
import type { FontProject, GlyphContour, GlyphData } from "@ductus/shared";
import { buildVariableCharstring, drawableContours } from "../glyphs/charstring2.js";
import { subroutinizeCharstrings } from "../glyphs/cff-subr.js";
import { decomposedContours } from "../glyphs/components.js";
import type { CompiledOutlines } from "../glyphs/extents.js";
import { hintsInMasters } from "../hinting/masters.js";
import { charstringHints, privateHints } from "../hinting/postscript.js";
import type { Hinting } from "../hinting/zones.js";
import { buildCff2Table } from "../tables/cff.js";
import { unitsPerEmOf } from "../tables/metrics.js";
import { encodeRegionStore } from "./item-variations.js";
import type { VariationModel } from "./model.js";

export interface Cff2Source {
  /** By master, with the same nodes and segments. */
  projects: FontProject[];
  defaultIndex: number;
  model: VariationModel;
  /** Whether each master draws a glyph; undefined for one that the compiler made. */
  present: ReadonlyMap<string, boolean[]>;
  outlines: CompiledOutlines;
  /** The glyph as a master has it, also one that the compiler made. */
  glyphIn: (master: number, gid: number) => GlyphData;
  /** By master, with the zones of the default one. */
  hinting: Hinting[] | null;
  unhinted: ReadonlySet<string>;
}

/** Gives the table and how many glyphs vary. */
export function buildVariableCff(
  { projects, defaultIndex, model, present, outlines, glyphIn, hinting, unhinted }: Cff2Source,
  problems: string[],
  subroutinize = true
): { table: Uint8Array; varied: number } {
  const unitsPerEm = unitsPerEmOf(projects[defaultIndex].metrics);
  const lookups = projects.map((project) => new Map<string, GlyphData>(Object.entries(project.glyphs)));
  // Glyphs that some masters leave out blend the regions of the others
  const models = new Map<VariationModel, number>([[model, 0]]);
  let varied = 0;
  const charstrings = outlines.glyphs.map(({ name, gid }) => {
    const drawn = present.get(name);
    const contours = lookups.map((byName, m): GlyphContour[] | null => (drawn?.[m] === false ? null : decomposedContours(glyphIn(m, gid), byName, [])));
    const { model: own, items } = model.subModel(contours);
    const origin = contours.slice(0, defaultIndex).filter((item) => item !== null).length;
    if (items.some((item) => shapeOf(item) !== shapeOf(items[origin]))) {
      problems.push(`glyph '${name}' has other contours in some masters once its components are drawn`);
      return new Uint8Array(0);
    }
    if (!models.has(own)) models.set(own, models.size);
    const masters = drawableContours(items);
    const chosen = hinting && !unhinted.has(name) ? charstringHints(masters[origin], hinting[defaultIndex], unitsPerEm) : null;
    if (hasOtherOutline(items, origin)) varied++;
    return buildVariableCharstring(masters, own, models.get(own)!, chosen && hintsInMasters(chosen, masters, origin));
  });
  const regionList = [...models.keys()].map(({ supports }) => supports.slice(1));
  const regions = encodeRegionStore(regionList, model.axisOrder);
  const subr = subroutinize
    ? subroutinizeCharstrings(charstrings, true, regionList.map((r) => r.length))
    : { charstrings, globalSubrs: [] };
  const hints = hinting && { masters: hinting.map(privateHints), defaultIndex, blend: (values: number[][]) => model.getDeltas(values) };
  return { table: buildCff2Table({ unitsPerEm, charstrings: subr.charstrings, globalSubrs: subr.globalSubrs, regions, hints }), varied };
}

function sameNode(a: GlyphContour["nodes"][number], b: GlyphContour["nodes"][number]): boolean {
  return (
    Math.round(a.x) === Math.round(b.x) &&
    Math.round(a.y) === Math.round(b.y) &&
    Math.round(a.inX) === Math.round(b.inX) &&
    Math.round(a.inY) === Math.round(b.inY) &&
    Math.round(a.outX) === Math.round(b.outX) &&
    Math.round(a.outY) === Math.round(b.outY) &&
    a.degree === b.degree
  );
}

function hasOtherOutline(items: readonly GlyphContour[][], origin: number): boolean {
  const base = items[origin];
  return items.some((item, m) => {
    if (m === origin) return false;
    if (item.length !== base.length) return true;
    return item.some((contour, c) => {
      const own = base[c];
      return contour.closed !== own.closed || contour.nodes.length !== own.nodes.length || contour.nodes.some((node, n) => !sameNode(node, own.nodes[n]));
    });
  });
}

const shapeOf = (contours: readonly GlyphContour[]) => contours.map(({ closed, nodes }) => `${closed ? "o" : "-"}${nodes.map(({ degree }) => degree).join("")}`).join("|");
