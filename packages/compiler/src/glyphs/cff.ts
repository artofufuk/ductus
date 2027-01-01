/** PostScript outlines: the CFF and maxp tables. */
import type { FontProject } from "@ductus/shared";
import { BinaryWriter } from "../binary.js";
import { charstringHints, privateHints } from "../hinting/postscript.js";
import type { Hinting } from "../hinting/zones.js";
import { buildCffTable } from "../tables/cff.js";
import { underlineMetrics, unitsPerEmOf } from "../tables/metrics.js";
import { buildCharstring } from "./charstring.js";
import { subroutinizeCharstrings } from "./cff-subr.js";
import { decomposedContours } from "./components.js";
import { MetricsBuilder, type CompiledOutlines } from "./extents.js";
import { orderGlyphs } from "./order.js";
import { warnOutlineStatus } from "./outline.js";
import { removeOverlaps } from "./remove-overlaps.js";

/** maxp version 0.5, the form fonts with CFF outlines use. */
function encodeMaxp(glyphCount: number): Uint8Array {
  return new BinaryWriter(6).uint32(0x00005000).uint16(glyphCount).toUint8Array();
}

/** Compiles a project's glyphs with their components drawn out and cubic curves kept as they are. */
export function compileCffOutlines(
  project: FontProject,
  warnings: string[],
  hinting: Hinting | null = null,
  unhinted: ReadonlySet<string> = new Set(),
  subroutinize = true,
  shouldRemoveOverlaps = false
): CompiledOutlines {
  const order = orderGlyphs(project, warnings);
  const unitsPerEm = unitsPerEmOf(project.metrics);
  const metrics = new MetricsBuilder(order);
  const charstrings = order.glyphs.map((glyph) => {
    const advance = Math.round(glyph.advanceWidth || 0);
    const raw = decomposedContours(glyph, order.byName, warnings);
    const contours = shouldRemoveOverlaps ? removeOverlaps(raw, () => warnings.push(`Glyph '${glyph.name}': its overlapping contours almost touch and were left as they are`)) : raw;
    const built = buildCharstring(contours, advance, hinting && !unhinted.has(glyph.name) ? charstringHints(contours, hinting, unitsPerEm) : null);
    warnOutlineStatus(glyph.name, built.status, built.firstBadContour, warnings);
    metrics.add(glyph, advance, built.bbox);
    return built.bytes;
  });

  const subr = subroutinize ? subroutinizeCharstrings(charstrings, false) : { charstrings, globalSubrs: [] };
  const { glyphs, numberOfHMetrics, extents, hmtx } = metrics.finish();
  const underline = underlineMetrics(project.metrics);
  const cff = buildCffTable({
    postscriptName: project.postscriptName,
    fullName: `${project.familyName} ${project.styleName}`.trim(),
    familyName: project.familyName,
    weight: project.styleName,
    copyright: project.copyright,
    unitsPerEm,
    italicAngle: project.metrics.italicAngle || 0,
    // CFF UnderlinePosition is the stroke center; post.underlinePosition is the top edge.
    underlinePosition: underline.position - Math.round(underline.thickness / 2),
    underlineThickness: underline.thickness,
    fontBBox: extents.bbox,
    glyphNames: order.fontNames,
    charstrings: subr.charstrings,
    globalSubrs: subr.globalSubrs,
    hints: hinting && privateHints(hinting),
  });
  return {
    glyphs,
    numberOfHMetrics,
    extents,
    hmtx,
    glyphIds: order.ids,
    tables: [
      { tag: "CFF ", data: cff },
      { tag: "maxp", data: encodeMaxp(glyphs.length) },
    ],
  };
}
