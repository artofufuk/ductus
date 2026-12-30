/** Metrics for text that runs from top to bottom: vhea, vmtx and VORG. */
import type { FontProject, GlyphLayer } from "@ductus/shared";
import { BinaryWriter } from "../binary.js";
import type { CompiledGlyph } from "../glyphs/extents.js";
import type { TableEntry } from "../sfnt.js";
import { unitsPerEmOf } from "./metrics.js";

export interface VerticalPlace {
  /** How far the next letter is below. */
  height: number;
  /** The height at which a letter begins; its middle is half its width from its left. */
  origin: number;
}

/** The place of a letter that says nothing itself: one em, around the middle of the line. */
export function standardPlace({ metrics }: FontProject): VerticalPlace {
  const height = Math.round(unitsPerEmOf(metrics));
  return { height, origin: Math.round((metrics.ascender + metrics.descender + height) / 2) };
}

export function verticalPlace(project: FontProject, { advanceHeight, verticalOrigin }: Pick<GlyphLayer, "advanceHeight" | "verticalOrigin">): VerticalPlace {
  const standard = standardPlace(project);
  return { height: Math.max(0, Math.round(advanceHeight ?? standard.height)), origin: Math.round(verticalOrigin ?? standard.origin) };
}

/** What a layer says about vertical text, to be copied with it. */
export const verticalFields = ({ advanceHeight, verticalOrigin }: Pick<GlyphLayer, "advanceHeight" | "verticalOrigin">): Pick<GlyphLayer, "advanceHeight" | "verticalOrigin"> => ({
  ...(advanceHeight !== undefined && { advanceHeight }),
  ...(verticalOrigin !== undefined && { verticalOrigin }),
});

/** VORG is for PostScript outlines, whose vmtx alone would need the box of every letter. */
export function verticalTables(project: FontProject, glyphs: readonly CompiledGlyph[], isPostScript: boolean): TableEntry[] {
  const em = Math.round(unitsPerEmOf(project.metrics));
  const vmtx = new BinaryWriter(glyphs.length * 4);
  const most = { height: 0, top: Infinity, bottom: Infinity, extent: 0 };
  const origins = glyphs.map(({ glyph, bbox }) => {
    const { height, origin } = verticalPlace(project, glyph);
    const top = bbox ? origin - bbox.yMax : 0;
    vmtx.uint16(height).int16(top);
    most.height = Math.max(most.height, height);
    if (bbox) {
      most.top = Math.min(most.top, top);
      most.bottom = Math.min(most.bottom, height - (origin - bbox.yMin));
      most.extent = Math.max(most.extent, origin - bbox.yMin);
    }
    return origin;
  });
  const vhea = new BinaryWriter(36);
  const vheaLines = project.metrics.lines?.vhea;
  vhea.uint32(0x00011000); // version 1.1
  vhea.int16(Math.round(vheaLines?.ascender ?? em / 2)).int16(Math.round(vheaLines?.descender ?? -em / 2)).int16(Math.round(vheaLines?.lineGap ?? (project.metrics.lineGap || 0)));
  vhea.uint16(most.height).int16(Number.isFinite(most.top) ? most.top : 0).int16(Number.isFinite(most.bottom) ? most.bottom : 0).int16(most.extent);
  vhea.int16(0).int16(1).int16(0); // a level caret
  vhea.zeros(10); // reserved, metricDataFormat
  vhea.uint16(glyphs.length); // numOfLongVerMetrics
  const tables: TableEntry[] = [{ tag: "vhea", data: vhea.toUint8Array() }, { tag: "vmtx", data: vmtx.toUint8Array() }];
  if (!isPostScript) return tables;
  const usual = standardPlace(project).origin;
  const others = origins.flatMap((origin, gid) => (origin === usual ? [] : [[gid, origin]]));
  const vorg = new BinaryWriter(8 + others.length * 4).uint16(1).uint16(0).int16(usual).uint16(others.length);
  for (const [gid, origin] of others) vorg.uint16(gid).int16(origin);
  return [...tables, { tag: "VORG", data: vorg.toUint8Array() }];
}
