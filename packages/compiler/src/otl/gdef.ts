/** The GDEF table: glyph classes, mark attachment classes, mark glyph sets and variation data. */
import { BinaryWriter, concatBytes } from "../binary.js";
import { encodeClassDef, encodeCoverageList } from "./coverage.js";
import { u16 } from "./layout.js";

export const GLYPH_CLASS = { base: 1, ligature: 2, mark: 3, component: 4 } as const;

export interface GdefParts {
  /** Glyph -> GLYPH_CLASS value. */
  glyphClasses: ReadonlyMap<number, number>;
  /** Glyph -> sorted contour attachment point indices (AttachList). */
  attachList?: ReadonlyMap<number, number[]>;
  /** Glyph -> MarkAttachClassDef class. */
  markAttachClasses?: ReadonlyMap<number, number>;
  /** MarkGlyphSets, each a sorted list of glyph IDs. */
  markFilterSets?: number[][];
  /** ItemVariationStore that variable anchors point into. */
  variationStore?: Uint8Array;
}

function encodeAttachList(attachList: ReadonlyMap<number, number[]>): Uint8Array {
  const rows = [...attachList.entries()]
    .filter(([, points]) => points.length > 0)
    .sort(([a], [b]) => a - b);
  if (rows.length === 0) return new Uint8Array(0);
  const coverage = encodeCoverageList(rows.map(([gid]) => gid));
  const pointsTables = rows.map(([, points]) => {
    const sorted = [...new Set(points)].sort((a, b) => a - b);
    const pw = new BinaryWriter(2 + sorted.length * 2);
    pw.uint16(u16(sorted.length, "AttachPoint count"));
    for (const pt of sorted) pw.uint16(u16(pt, "AttachPoint index"));
    return pw.toUint8Array();
  });
  const headerSize = 4 + rows.length * 2;
  const coverageAt = headerSize;
  let next = headerSize + coverage.length;
  const hw = new BinaryWriter(headerSize);
  hw.uint16(u16(coverageAt, "AttachList coverage offset")).uint16(u16(rows.length, "AttachList glyphCount"));
  for (const pt of pointsTables) {
    hw.uint16(u16(next, "AttachPoint offset"));
    next += pt.length;
  }
  return concatBytes([hw.toUint8Array(), coverage, ...pointsTables]);
}

function encodeMarkGlyphSets(sets: number[][]): Uint8Array {
  const coverages = sets.map(encodeCoverageList);
  const headerSize = 4 + sets.length * 4;
  const w = new BinaryWriter(headerSize);
  w.uint16(1).uint16(u16(sets.length, "MarkGlyphSets count"));
  let next = headerSize;
  for (const coverage of coverages) {
    w.uint32(next);
    next += coverage.length;
  }
  return concatBytes([w.toUint8Array(), ...coverages]);
}

/** Null when the font needs no GDEF. */
export function encodeGdef({ glyphClasses, attachList, markAttachClasses, markFilterSets = [], variationStore }: GdefParts): Uint8Array | null {
  const none = new Uint8Array(0);
  const glyphClassDef = glyphClasses.size > 0 ? encodeClassDef(glyphClasses) : none;
  const attachListData = attachList && attachList.size > 0 ? encodeAttachList(attachList) : none;
  const attachClassDef = markAttachClasses && markAttachClasses.size > 0 ? encodeClassDef(markAttachClasses) : none;
  const markGlyphSets = markFilterSets.length > 0 ? encodeMarkGlyphSets(markFilterSets) : none;
  const store = variationStore ?? none;
  if ([glyphClassDef, attachListData, attachClassDef, markGlyphSets, store].every((part) => part.length === 0)) return null;

  // Version 1.2 adds MarkGlyphSets, 1.3 the ItemVariationStore.
  const minor = variationStore ? 3 : markFilterSets.length > 0 ? 2 : 0;
  const headerSize = { 0: 12, 2: 14, 3: 18 }[minor];
  const attachListAt = headerSize + glyphClassDef.length;
  const attachAt = attachListAt + attachListData.length;
  const setsAt = attachAt + attachClassDef.length;
  const storeAt = setsAt + markGlyphSets.length;
  const offset = (part: Uint8Array, at: number, what: string) => (part.length > 0 ? u16(at, what) : 0);

  const w = new BinaryWriter(headerSize);
  w.uint16(1).uint16(minor);
  w.uint16(offset(glyphClassDef, headerSize, "GlyphClassDef offset"));
  w.uint16(offset(attachListData, attachListAt, "AttachList offset"));
  w.uint16(0); // ligCaretListOffset
  w.uint16(offset(attachClassDef, attachAt, "MarkAttachClassDef offset"));
  if (minor >= 2) w.uint16(offset(markGlyphSets, setsAt, "MarkGlyphSetsDef offset"));
  if (minor >= 3) w.uint32(storeAt);
  return concatBytes([w.toUint8Array(), glyphClassDef, attachListData, attachClassDef, markGlyphSets, store]);
}
