/** Glyph metrics, and the font-wide extremes that head, hhea and OS/2 record. */
import type { GlyphData } from "@ductus/shared";
import { BinaryWriter } from "../binary.js";
import type { TableEntry } from "../sfnt.js";
import type { GlyphOrder } from "./order.js";
import { mergeBBox, type BBox } from "./outline.js";

export interface CompiledGlyph {
  gid: number;
  name: string;
  /** The name in the font: `name`, unless a font cannot store it. */
  fontName: string;
  glyph: GlyphData;
  advanceWidth: number;
  /** Null for a glyph that draws nothing. */
  bbox: BBox | null;
}

export interface FontExtents {
  /** Box around every glyph; all zeros when nothing is drawn. */
  bbox: BBox;
  advanceWidthMax: number;
  minLeftSideBearing: number;
  minRightSideBearing: number;
  xMaxExtent: number;
}

/** The outlines of a font, whatever their format. */
export interface CompiledOutlines {
  /** In glyph ID order. */
  glyphs: CompiledGlyph[];
  glyphIds: ReadonlyMap<string, number>;
  extents: FontExtents;
  hmtx: Uint8Array;
  numberOfHMetrics: number;
  /** The tables of the outline format: glyf, loca and maxp, or CFF and maxp. */
  tables: TableEntry[];
}

/** Collects metrics in glyph ID order. */
export class MetricsBuilder {
  private readonly glyphs: CompiledGlyph[] = [];
  private readonly entries: { advanceWidth: number; leftSideBearing: number }[] = [];
  private bbox: BBox | null = null;
  private advanceWidthMax = 0;
  private minLeftSideBearing = Infinity;
  private minRightSideBearing = Infinity;

  constructor(private readonly order: GlyphOrder) {}

  /** `bbox` is null for a glyph that draws nothing. */
  add(glyph: GlyphData, advanceWidth: number, bbox: BBox | null): void {
    const leftSideBearing = bbox?.xMin ?? 0;
    this.entries.push({ advanceWidth, leftSideBearing });
    this.advanceWidthMax = Math.max(this.advanceWidthMax, advanceWidth);
    if (bbox) {
      this.bbox = mergeBBox(this.bbox, bbox);
      this.minLeftSideBearing = Math.min(this.minLeftSideBearing, leftSideBearing);
      this.minRightSideBearing = Math.min(this.minRightSideBearing, advanceWidth - bbox.xMax);
    }
    const gid = this.glyphs.length;
    this.glyphs.push({ gid, name: glyph.name, fontName: this.order.fontNames[gid], glyph, advanceWidth, bbox });
  }

  finish(): Pick<CompiledOutlines, "glyphs" | "extents" | "hmtx" | "numberOfHMetrics"> {
    let numberOfHMetrics = this.entries.length;
    while (
      numberOfHMetrics > 1 &&
      this.entries[numberOfHMetrics - 1].advanceWidth === this.entries[numberOfHMetrics - 2].advanceWidth
    ) {
      numberOfHMetrics--;
    }
    const hmtx = new BinaryWriter(numberOfHMetrics * 4 + (this.entries.length - numberOfHMetrics) * 2);
    for (let i = 0; i < numberOfHMetrics; i++) {
      hmtx.uint16(this.entries[i].advanceWidth).int16(this.entries[i].leftSideBearing);
    }
    for (let i = numberOfHMetrics; i < this.entries.length; i++) {
      hmtx.int16(this.entries[i].leftSideBearing);
    }
    const drawn = this.bbox !== null;
    const bbox = this.bbox ?? { xMin: 0, yMin: 0, xMax: 0, yMax: 0 };
    return {
      glyphs: this.glyphs,
      hmtx: hmtx.toUint8Array(),
      numberOfHMetrics,
      extents: {
        bbox,
        advanceWidthMax: this.advanceWidthMax,
        minLeftSideBearing: drawn ? this.minLeftSideBearing : 0,
        minRightSideBearing: drawn ? this.minRightSideBearing : 0,
        xMaxExtent: bbox.xMax,
      },
    };
  }
}
