/** The GDEF table: glyph classes, mark attachment classes, mark glyph sets and variation data. */
import { BinaryWriter, concatBytes } from "../binary.js";
import { encodeClassDef, encodeCoverageList } from "./coverage.js";
import { u16 } from "./layout.js";

export const GLYPH_CLASS = { base: 1, ligature: 2, mark: 3, component: 4 } as const;

export interface GdefParts {
  /** Glyph -> GLYPH_CLASS value. */
  glyphClasses: ReadonlyMap<number, number>;
  /** Glyph -> MarkAttachClassDef class. */
  markAttachClasses?: ReadonlyMap<number, number>;
  /** MarkGlyphSets, each a sorted list of glyph IDs. */
  markFilterSets?: number[][];
  /** ItemVariationStore that variable anchors point into. */
  variationStore?: Uint8Array;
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
export function encodeGdef({ glyphClasses, markAttachClasses, markFilterSets = [], variationStore }: GdefParts): Uint8Array | null {
  const none = new Uint8Array(0);
  const glyphClassDef = glyphClasses.size > 0 ? encodeClassDef(glyphClasses) : none;
  const attachClassDef = markAttachClasses && markAttachClasses.size > 0 ? encodeClassDef(markAttachClasses) : none;
  const markGlyphSets = markFilterSets.length > 0 ? encodeMarkGlyphSets(markFilterSets) : none;
  const store = variationStore ?? none;
  if ([glyphClassDef, attachClassDef, markGlyphSets, store].every((part) => part.length === 0)) return null;

  // Version 1.2 adds MarkGlyphSets, 1.3 the ItemVariationStore.
  const minor = variationStore ? 3 : markFilterSets.length > 0 ? 2 : 0;
  const headerSize = { 0: 12, 2: 14, 3: 18 }[minor];
  const attachAt = headerSize + glyphClassDef.length;
  const setsAt = attachAt + attachClassDef.length;
  const storeAt = setsAt + markGlyphSets.length;
  const offset = (part: Uint8Array, at: number, what: string) => (part.length > 0 ? u16(at, what) : 0);

  const w = new BinaryWriter(headerSize);
  w.uint16(1).uint16(minor);
  w.uint16(offset(glyphClassDef, headerSize, "GlyphClassDef offset"));
  w.uint16(0); // attachListOffset
  w.uint16(0); // ligCaretListOffset
  w.uint16(offset(attachClassDef, attachAt, "MarkAttachClassDef offset"));
  if (minor >= 2) w.uint16(offset(markGlyphSets, setsAt, "MarkGlyphSetsDef offset"));
  if (minor >= 3) w.uint32(storeAt);
  return concatBytes([w.toUint8Array(), glyphClassDef, attachClassDef, markGlyphSets, store]);
}
