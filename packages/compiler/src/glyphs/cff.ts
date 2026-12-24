/** PostScript outlines: the CFF and maxp tables. */
import type { FontProject } from "@ductus/shared";
import { BinaryWriter } from "../binary.js";
import { buildCffTable } from "../tables/cff.js";
import { underlineMetrics, unitsPerEmOf } from "../tables/metrics.js";
import { buildCharstring } from "./charstring.js";
import { decomposedContours } from "./components.js";
import { MetricsBuilder, type CompiledOutlines } from "./extents.js";
import { orderGlyphs } from "./order.js";
import { warnOutlineStatus } from "./outline.js";

const MAX_GLYPHS = 0xffff;

/** maxp version 0.5, the form fonts with CFF outlines use. */
function encodeMaxp(glyphCount: number): Uint8Array {
  return new BinaryWriter(6).uint32(0x00005000).uint16(glyphCount).toUint8Array();
}

/** Compiles a project's glyphs with their components drawn out and cubic curves kept as they are. */
export function compileCffOutlines(project: FontProject, warnings: string[]): CompiledOutlines {
  const order = orderGlyphs(project);
  if (order.glyphs.length > MAX_GLYPHS) {
    throw new Error(`Font has ${order.glyphs.length} glyphs; OpenType allows at most ${MAX_GLYPHS}`);
  }
  const metrics = new MetricsBuilder(order.glyphs.length);
  const charstrings = order.glyphs.map((glyph) => {
    const advance = Math.max(0, Math.min(0xffff, Math.round(glyph.advanceWidth || 0)));
    const built = buildCharstring(decomposedContours(glyph, order.byName, warnings), advance);
    warnOutlineStatus(glyph.name, built.status, built.firstBadContour, warnings);
    metrics.add(glyph, advance, built.bbox);
    return built.bytes;
  });

  const { glyphs, extents, hmtx } = metrics.finish();
  const underline = underlineMetrics(project.metrics);
  const cff = buildCffTable({
    postscriptName: project.postscriptName,
    fullName: `${project.familyName} ${project.styleName}`.trim(),
    familyName: project.familyName,
    weight: project.styleName,
    copyright: project.copyright,
    unitsPerEm: unitsPerEmOf(project.metrics),
    italicAngle: project.metrics.italicAngle || 0,
    underlinePosition: underline.position,
    underlineThickness: underline.thickness,
    fontBBox: extents.bbox,
    glyphNames: glyphs.map((g) => g.name),
    charstrings,
  });
  return {
    glyphs,
    extents,
    hmtx,
    glyphIds: order.ids,
    tables: [
      { tag: "CFF ", data: cff },
      { tag: "maxp", data: encodeMaxp(glyphs.length) },
    ],
  };
}
