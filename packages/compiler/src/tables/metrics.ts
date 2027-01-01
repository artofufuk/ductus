/** The head and hhea tables, and font-wide metrics that several tables record. */
import type { FontVerticalMetrics, FontProject } from "@ductus/shared";
import { BinaryWriter } from "../binary.js";
import type { CompiledOutlines } from "../glyphs/extents.js";
import { styleFlags } from "./style.js";

const DEFAULT_UNITS_PER_EM = 1000;

export function unitsPerEmOf(metrics: FontVerticalMetrics): number {
  return metrics.unitsPerEm || DEFAULT_UNITS_PER_EM;
}

/** Underline position and thickness, for post and CFF. */
export function underlineMetrics(metrics: FontVerticalMetrics): { position: number; thickness: number } {
  return {
    position: metrics.underlinePosition ?? Math.round((metrics.descender || -200) * 0.5),
    thickness: metrics.underlineThickness ?? Math.max(1, Math.round(unitsPerEmOf(metrics) * 0.05)),
  };
}

/** Default OS/2 subscript, superscript, and strikeout metrics derived from the em and x-height. */
export function os2MetricDefaults(metrics: FontVerticalMetrics) {
  const upm = unitsPerEmOf(metrics);
  const em = (fraction: number) => Math.round(upm * fraction);
  return {
    subscriptXSize: em(0.65),
    subscriptYSize: em(0.6),
    subscriptXOffset: 0,
    subscriptYOffset: em(0.075),
    superscriptXSize: em(0.65),
    superscriptYSize: em(0.6),
    superscriptXOffset: 0,
    superscriptYOffset: em(0.35),
    strikeoutSize: em(0.05),
    strikeoutPosition: Math.round((metrics.xHeight || upm * 0.5) * 0.5),
  };
}

/** Version 1.5 is major 1, minor 500. */
export function fontVersion(project: FontProject): { major: number; minor: number } {
  return { major: project.versionMajor || 1, minor: project.versionMinor || 0 };
}

export function buildHeadTable(project: FontProject, { extents }: CompiledOutlines, timestampSeconds: number, isHinted = false): Uint8Array {
  const { isBold, isItalic } = styleFlags(project);
  const { major, minor } = fontVersion(project);
  const { xMin, yMin, xMax, yMax } = extents.bbox;
  const w = new BinaryWriter(54);
  w.uint16(1).uint16(0); // version 1.0
  w.fixed1616(major + minor / 1000); // fontRevision
  w.uint32(0); // checkSumAdjustment, set by assembleSfnt()
  w.uint32(0x5f0f3cf5); // magicNumber
  w.uint16(isHinted ? 0x000f : 0x000b); // bits 0, 1, 3; bit 2 when instructions depend on ppem
  w.uint16(Math.round(unitsPerEmOf(project.metrics)));
  w.longDateTime(timestampSeconds); // created
  w.longDateTime(timestampSeconds); // modified
  w.int16(xMin).int16(yMin).int16(xMax).int16(yMax);
  w.uint16((isBold ? 1 : 0) | (isItalic ? 2 : 0)); // macStyle
  w.uint16(8); // lowestRecPPEM
  w.int16(2); // fontDirectionHint
  w.int16(1); // indexToLocFormat: 32-bit offsets
  w.int16(0); // glyphDataFormat
  return w.toUint8Array();
}

/** Rise and run of the caret, which leans with italic glyphs. */
function caretSlope(italicAngle: number): { rise: number; run: number } {
  if (!(Math.abs(italicAngle) > 1e-4)) return { rise: 1, run: 0 };
  return { rise: 1000, run: Math.round(Math.tan((-italicAngle * Math.PI) / 180) * 1000) };
}

export function buildHheaTable(project: FontProject, { numberOfHMetrics, extents }: CompiledOutlines, caretOffset = 0): Uint8Array {
  const { ascender, descender, lineGap, italicAngle, lines } = project.metrics;
  const hhea = lines?.hhea;
  const { rise, run } = caretSlope(italicAngle || 0);
  const w = new BinaryWriter(36);
  w.uint16(1).uint16(0); // version 1.0
  w.int16(hhea?.ascender ?? ascender).int16(hhea?.descender ?? descender).int16(hhea?.lineGap ?? (lineGap || 0));
  w.uint16(extents.advanceWidthMax);
  w.int16(extents.minLeftSideBearing).int16(extents.minRightSideBearing).int16(extents.xMaxExtent);
  w.int16(rise).int16(run);
  w.int16(Math.round(caretOffset));
  w.zeros(10); // reserved, metricDataFormat
  w.uint16(numberOfHMetrics);
  return w.toUint8Array();
}
