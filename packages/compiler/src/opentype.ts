import type { FontProject, GlyphAnchor } from "@ductus/shared";
import { BinaryWriter } from "./binary.js";
import type { CompiledGlyphInfo } from "./glyf.js";
import { assembleLayoutTable, encodeLayoutTable, splitBySize, u16, type LayoutLookup } from "./otl/layout.js";

export interface OpenTypeTablesResult {
  gdef: Uint8Array | null;
  gpos: Uint8Array | null;
  kerningPairs: number;
}

function buildCoverageFormat1(sortedGids: number[]): Uint8Array {
  const w = new BinaryWriter(4 + sortedGids.length * 2);
  w.uint16(1); // coverageFormat = 1
  w.uint16(u16(sortedGids.length, "Coverage glyph count"));
  for (const gid of sortedGids) {
    w.uint16(gid);
  }
  return w.toUint8Array();
}

function buildClassDefFormat2(entries: Map<number, number>): Uint8Array {
  const sorted = Array.from(entries.entries())
    .filter(([, cls]) => cls > 0)
    .sort((a, b) => a[0] - b[0]);

  interface Range {
    start: number;
    end: number;
    cls: number;
  }

  const ranges: Range[] = [];
  for (const [gid, cls] of sorted) {
    const last = ranges.length > 0 ? ranges[ranges.length - 1] : null;
    if (last && gid === last.end + 1 && cls === last.cls) {
      last.end = gid;
    } else {
      ranges.push({ start: gid, end: gid, cls });
    }
  }

  const w = new BinaryWriter(4 + ranges.length * 6);
  w.uint16(2); // classFormat = 2
  w.uint16(u16(ranges.length, "ClassDef range count"));
  for (const r of ranges) {
    w.uint16(r.start);
    w.uint16(r.end);
    w.uint16(r.cls);
  }
  return w.toUint8Array();
}

/**
 * Anchor coordinates that vary between the masters of a variable font. Each
 * varying coordinate points at a row (a VariationIndex) of the
 * ItemVariationStore that GDEF carries, as fontTools varLib writes them.
 */
export interface AnchorVariations {
  /** VariationIndex of each coordinate that varies, as (outer << 16) | inner. */
  indices(glyph: string, anchor: string): { x?: number; y?: number } | undefined;
  /** The ItemVariationStore for GDEF. */
  varStore: Uint8Array;
}

/**
 * An anchor: format 1, or format 3 with a VariationIndex device table for
 * each coordinate that varies. Device offsets count from the anchor, so the
 * tables travel with it.
 */
function buildAnchor(x: number, y: number, vary?: { x?: number; y?: number }): Uint8Array {
  if (!vary || (vary.x === undefined && vary.y === undefined)) {
    const w = new BinaryWriter(6);
    w.uint16(1); // anchorFormat = 1
    w.int16(Math.round(x));
    w.int16(Math.round(y));
    return w.toUint8Array();
  }
  const devices = [vary.x, vary.y];
  const w = new BinaryWriter(anchorSize(vary));
  w.uint16(3); // anchorFormat = 3
  w.int16(Math.round(x));
  w.int16(Math.round(y));
  let next = 10;
  for (const d of devices) {
    w.uint16(d === undefined ? 0 : next);
    if (d !== undefined) next += 6;
  }
  for (const d of devices) {
    if (d === undefined) continue;
    w.uint16(d >>> 16); // deltaSetOuterIndex
    w.uint16(d & 0xffff); // deltaSetInnerIndex
    w.uint16(0x8000); // deltaFormat = VARIATION_INDEX
  }
  return w.toUint8Array();
}

function anchorSize(vary?: { x?: number; y?: number }): number {
  if (!vary || (vary.x === undefined && vary.y === undefined)) return 6;
  return 10 + (vary.x === undefined ? 0 : 6) + (vary.y === undefined ? 0 : 6);
}

interface GdefExtras {
  /** ItemVariationStore that variable anchors point into (GDEF 1.3). */
  varStore?: Uint8Array;
  /** Glyph classes from feature code. */
  classes?: Map<number, number>;
  /** The feature code's classes come from GlyphClassDef and win over the anchors'. */
  explicit?: boolean;
  /** MarkAttachClassDef. */
  markAttach?: Map<number, number>;
  /** MarkGlyphSets, each a sorted list of glyph IDs (GDEF 1.2). */
  markSets?: number[][];
}

function buildGdefTable(glyphs: CompiledGlyphInfo[], extras: GdefExtras = {}): Uint8Array | null {
  const { varStore, markAttach, markSets = [] } = extras;
  const classMap = new Map<number, number>(extras.explicit ? [] : extras.classes);

  for (const g of glyphs) {
    const anchors = g.glyph.anchors;
    if (!anchors || anchors.length === 0) continue;

    let hasMarkAnchor = false;
    let hasBaseAnchor = false;
    let hasLigatureAnchor = false;

    for (const a of anchors) {
      if (a.name.startsWith("_")) {
        hasMarkAnchor = true;
      } else {
        hasBaseAnchor = true;
        if (/_\d+$/.test(a.name)) {
          hasLigatureAnchor = true;
        }
      }
    }

    if (hasMarkAnchor) {
      classMap.set(g.gid, 3); // Mark glyph
    } else if (hasBaseAnchor) {
      const isLigature =
        hasLigatureAnchor || (g.name.includes("_") && !g.name.startsWith("_"));
      classMap.set(g.gid, isLigature ? 2 : 1); // 2 = Ligature, 1 = Base
    }
  }
  if (extras.explicit) for (const [gid, cls] of extras.classes ?? []) classMap.set(gid, cls);

  const hasAttach = markAttach !== undefined && markAttach.size > 0;
  if (classMap.size === 0 && !varStore && !hasAttach && markSets.length === 0) {
    return null;
  }

  const classDef = classMap.size > 0 ? buildClassDefFormat2(classMap) : new Uint8Array(0);
  const attachDef = hasAttach ? buildClassDefFormat2(markAttach) : new Uint8Array(0);
  let glyphSets: Uint8Array = new Uint8Array(0);
  if (markSets.length > 0) {
    const coverages = markSets.map((set) => buildCoverageFormat1(set));
    const head = 4 + markSets.length * 4;
    const w = new BinaryWriter(head + coverages.reduce((n, c) => n + c.length, 0));
    w.uint16(1).uint16(markSets.length); // format 1
    let off = head;
    for (const c of coverages) {
      w.uint32(off);
      off += c.length;
    }
    for (const c of coverages) w.bytes(c);
    glyphSets = w.toUint8Array();
  }
  // 1.2 adds MarkGlyphSets; 1.3 the ItemVariationStore that variable anchors point into.
  const minor = varStore ? 3 : markSets.length > 0 ? 2 : 0;
  const headerSize = minor === 3 ? 18 : minor === 2 ? 14 : 12;
  const classDefAt = headerSize;
  const attachAt = classDefAt + classDef.length;
  const setsAt = attachAt + attachDef.length;
  const storeAt = setsAt + glyphSets.length;
  const w = new BinaryWriter(storeAt + (varStore?.length ?? 0));
  w.uint16(1); // majorVersion
  w.uint16(minor); // minorVersion
  w.uint16(classDef.length > 0 ? u16(classDefAt, "GlyphClassDef offset") : 0); // glyphClassDefOffset
  w.uint16(0); // attachListOffset
  w.uint16(0); // ligCaretListOffset
  w.uint16(hasAttach ? u16(attachAt, "MarkAttachClassDef offset") : 0); // markAttachClassDefOffset
  if (minor >= 2) w.uint16(markSets.length > 0 ? u16(setsAt, "MarkGlyphSetsDef offset") : 0);
  if (minor >= 3) w.uint32(storeAt); // itemVarStoreOffset
  w.bytes(classDef).bytes(attachDef).bytes(glyphSets);
  if (varStore) w.bytes(varStore);
  return w.toUint8Array();
}

/**
 * PairPos format 1 (glyph pairs), split into as many subtables as needed to
 * keep every offset within 16 bits. Subtables of a PairPos lookup are tried
 * in order until one has the pair, so the split does not change the result.
 */
export function buildPairPosFormat1(pairsByFirst: Map<number, { g2: number; value: number }[]>): Uint8Array[] {
  if (pairsByFirst.size === 0) return [];

  const sets = Array.from(pairsByFirst.keys())
    .sort((a, b) => a - b)
    .map((g1) => {
      const list = pairsByFirst.get(g1)!.slice().sort((a, b) => a.g2 - b.g2);
      const ps = new BinaryWriter(2 + list.length * 4);
      ps.uint16(u16(list.length, "PairSet pair count"));
      for (const item of list) {
        ps.uint16(item.g2);
        ps.int16(item.value);
      }
      return { g1, data: ps.toUint8Array() };
    });

  // Per first glyph: an offset, a coverage entry and its PairSet.
  return splitBySize(sets, (set) => 4 + set.data.length, 14).map((group) => {
    const coverage = buildCoverageFormat1(group.map((set) => set.g1));
    const headerSize = 10 + group.length * 2;
    let nextOffset = headerSize + coverage.length;
    const w = new BinaryWriter(nextOffset + group.reduce((n, set) => n + set.data.length, 0));
    w.uint16(1); // posFormat = 1
    w.uint16(headerSize); // coverageOffset
    w.uint16(0x0004); // valueFormat1 = X_ADVANCE
    w.uint16(0x0000); // valueFormat2 = none
    w.uint16(group.length);
    for (const set of group) {
      w.uint16(u16(nextOffset, "PairSet offset"));
      nextOffset += set.data.length;
    }
    w.bytes(coverage);
    for (const set of group) w.bytes(set.data);
    return w.toUint8Array();
  });
}

/**
 * PairPos format 2 (class pairs). Large class matrices are split by rows of
 * the first class definition: each subtable covers the glyphs of some left
 * classes, renumbered from 1, against every right class.
 */
export function buildPairPosFormat2(
  classDef1Map: Map<number, number>,
  classDef2Map: Map<number, number>,
  class1Count: number,
  class2Count: number,
  matrix: number[][]
): Uint8Array[] {
  if (classDef1Map.size === 0 || class1Count <= 1 || class2Count <= 1) {
    return [];
  }

  const glyphsByClass1 = new Map<number, number[]>();
  for (const [gid, cls] of classDef1Map) {
    if (cls <= 0) continue;
    const list = glyphsByClass1.get(cls) ?? [];
    list.push(gid);
    glyphsByClass1.set(cls, list);
  }
  const rows = Array.from(glyphsByClass1.keys()).sort((a, b) => a - b);
  const classDef2 = buildClassDefFormat2(classDef2Map);
  const rowBytes = class2Count * 2;

  // Per left class: its matrix row, and a coverage entry plus a ClassDef range
  // for each of its glyphs. ClassDef2 goes last, so only its start must fit.
  const groups = splitBySize(rows, (row) => rowBytes + glyphsByClass1.get(row)!.length * 8, 16 + 8 + rowBytes);
  return groups.map((group) => {
    const local = new Map<number, number>();
    group.forEach((row, i) => {
      for (const gid of glyphsByClass1.get(row)!) local.set(gid, i + 1);
    });
    const coverage = buildCoverageFormat1(Array.from(local.keys()).sort((a, b) => a - b));
    const classDef1 = buildClassDefFormat2(local);
    const localClass1Count = group.length + 1;

    const matrixBytes = localClass1Count * rowBytes;
    const headerSize = 16;
    const coverageOffset = headerSize + matrixBytes;
    const classDef1Offset = coverageOffset + coverage.length;
    const classDef2Offset = classDef1Offset + classDef1.length;

    const w = new BinaryWriter(classDef2Offset + classDef2.length);
    w.uint16(2); // posFormat = 2
    w.uint16(u16(coverageOffset, "PairPos coverage offset"));
    w.uint16(0x0004); // valueFormat1 = X_ADVANCE
    w.uint16(0x0000); // valueFormat2 = none
    w.uint16(u16(classDef1Offset, "PairPos ClassDef1 offset"));
    w.uint16(u16(classDef2Offset, "PairPos ClassDef2 offset"));
    w.uint16(u16(localClass1Count, "class1Count"));
    w.uint16(u16(class2Count, "class2Count"));

    // Row 0 (glyphs covered but in no left class) does not occur: all zeros.
    for (let c2 = 0; c2 < class2Count; c2++) w.int16(0);
    for (const row of group) {
      for (let c2 = 0; c2 < class2Count; c2++) {
        w.int16(matrix[row][c2]);
      }
    }

    w.bytes(coverage);
    w.bytes(classDef1);
    w.bytes(classDef2);
    return w.toUint8Array();
  });
}

function buildKernSubtables(
  project: FontProject,
  glyphIdMap: Map<string, number>
): { subtables: Uint8Array[]; pairCount: number } {
  const kerning = project.kerning;
  if (!kerning || kerning.length === 0) {
    return { subtables: [], pairCount: 0 };
  }

  const leftClasses = project.kerningClasses?.left ?? {};
  const rightClasses = project.kerningClasses?.right ?? {};

  const isLeftCls = (name: string): boolean =>
    name.startsWith("@MMK_L_") ||
    name.startsWith("public.kern1.") ||
    Object.prototype.hasOwnProperty.call(leftClasses, name);

  const isRightCls = (name: string): boolean =>
    name.startsWith("@MMK_R_") ||
    name.startsWith("public.kern2.") ||
    Object.prototype.hasOwnProperty.call(rightClasses, name);

  const resolveClassGids = (map: Record<string, string[]>, clsName: string): number[] => {
    const members = map[clsName];
    if (!members) return [];
    const gids: number[] = [];
    for (const m of members) {
      const gid = glyphIdMap.get(m);
      if (gid !== undefined) gids.push(gid);
    }
    return gids;
  };

  interface RawPair {
    left: string;
    right: string;
    value: number;
    exception?: boolean;
  }

  const ggPairs: RawPair[] = [];
  const gcPairs: RawPair[] = [];
  const cgPairs: RawPair[] = [];
  const ccPairs: RawPair[] = [];

  for (const p of kerning) {
    const val = Math.round(p.value);
    const lCls = isLeftCls(p.left);
    const rCls = isRightCls(p.right);
    if (!lCls && !rCls) {
      ggPairs.push({ left: p.left, right: p.right, value: val, exception: p.exception });
    } else if (!lCls && rCls) {
      gcPairs.push({ left: p.left, right: p.right, value: val, exception: p.exception });
    } else if (lCls && !rCls) {
      cgPairs.push({ left: p.left, right: p.right, value: val, exception: p.exception });
    } else {
      ccPairs.push({ left: p.left, right: p.right, value: val, exception: p.exception });
    }
  }

  // Build Format 2 (class-class) first so we know which pairs have non-zero class kerning
  const usedLeftClsNames = new Set<string>();
  const usedRightClsNames = new Set<string>();
  const validCcPairs: { left: string; right: string; value: number }[] = [];

  for (const p of ccPairs) {
    if (p.value === 0) continue;
    const lGids = resolveClassGids(leftClasses, p.left);
    const rGids = resolveClassGids(rightClasses, p.right);
    if (lGids.length === 0 || rGids.length === 0) continue;
    usedLeftClsNames.add(p.left);
    usedRightClsNames.add(p.right);
    validCcPairs.push({ left: p.left, right: p.right, value: p.value });
  }

  const sortedLeftCls = Array.from(usedLeftClsNames).sort();
  const sortedRightCls = Array.from(usedRightClsNames).sort();

  const leftClsToId = new Map<string, number>();
  const rightClsToId = new Map<string, number>();
  const classDef1Map = new Map<number, number>();
  const classDef2Map = new Map<number, number>();

  for (let i = 0; i < sortedLeftCls.length; i++) {
    const name = sortedLeftCls[i];
    const clsId = i + 1;
    leftClsToId.set(name, clsId);
    for (const gid of resolveClassGids(leftClasses, name)) {
      if (!classDef1Map.has(gid)) {
        classDef1Map.set(gid, clsId);
      }
    }
  }

  for (let i = 0; i < sortedRightCls.length; i++) {
    const name = sortedRightCls[i];
    const clsId = i + 1;
    rightClsToId.set(name, clsId);
    for (const gid of resolveClassGids(rightClasses, name)) {
      if (!classDef2Map.has(gid)) {
        classDef2Map.set(gid, clsId);
      }
    }
  }

  const class1Count = sortedLeftCls.length + 1;
  const class2Count = sortedRightCls.length + 1;
  const matrix: number[][] = Array.from({ length: class1Count }, () =>
    new Array<number>(class2Count).fill(0)
  );

  for (const p of validCcPairs) {
    const c1 = leftClsToId.get(p.left)!;
    const c2 = rightClsToId.get(p.right)!;
    matrix[c1][c2] = p.value;
  }

  let format2PairCount = 0;
  for (let c1 = 1; c1 < class1Count; c1++) {
    for (let c2 = 1; c2 < class2Count; c2++) {
      if (matrix[c1][c2] !== 0) format2PairCount++;
    }
  }

  // Build Format 1 (explicit / exception pairs) respecting priority:
  // class-glyph < glyph-class < glyph-glyph
  const explicitMap = new Map<string, { g1: number; g2: number; value: number; forceZero: boolean }>();

  const setExplicit = (g1: number, g2: number, value: number, forceZero: boolean): void => {
    explicitMap.set(`${g1}:${g2}`, { g1, g2, value, forceZero });
  };

  for (const p of cgPairs) {
    const g2 = glyphIdMap.get(p.right);
    if (g2 === undefined) continue;
    for (const g1 of resolveClassGids(leftClasses, p.left)) {
      setExplicit(g1, g2, p.value, Boolean(p.exception));
    }
  }

  for (const p of gcPairs) {
    const g1 = glyphIdMap.get(p.left);
    if (g1 === undefined) continue;
    for (const g2 of resolveClassGids(rightClasses, p.right)) {
      setExplicit(g1, g2, p.value, Boolean(p.exception));
    }
  }

  for (const p of ggPairs) {
    const g1 = glyphIdMap.get(p.left);
    const g2 = glyphIdMap.get(p.right);
    if (g1 === undefined || g2 === undefined) continue;
    setExplicit(g1, g2, p.value, Boolean(p.exception));
  }

  const pairsByFirst = new Map<number, { g2: number; value: number }[]>();
  let format1PairCount = 0;

  for (const entry of explicitMap.values()) {
    const c1 = classDef1Map.get(entry.g1) ?? 0;
    const c2 = classDef2Map.get(entry.g2) ?? 0;
    const overridesClassKern = c1 > 0 && c2 > 0 && matrix[c1][c2] !== 0;

    if (entry.value === 0 && !entry.forceZero && !overridesClassKern) {
      continue;
    }

    let list = pairsByFirst.get(entry.g1);
    if (!list) {
      list = [];
      pairsByFirst.set(entry.g1, list);
    }
    list.push({ g2: entry.g2, value: entry.value });
    format1PairCount++;
  }

  // Glyph pairs first: they are exceptions to the class kerning that follows.
  const subtables: Uint8Array[] = [
    ...buildPairPosFormat1(pairsByFirst),
    ...buildPairPosFormat2(classDef1Map, classDef2Map, class1Count, class2Count, matrix),
  ];

  return {
    subtables,
    pairCount: format1PairCount + format2PairCount,
  };
}

type AnchorVary = { x?: number; y?: number } | undefined;

function buildMarkBasePosSubtable(
  anchorClasses: string[],
  markEntries: { gid: number; classIdx: number; anchor: GlyphAnchor; vary: AnchorVary }[],
  baseEntries: { gid: number; anchorsByClass: (GlyphAnchor | null)[]; vary: AnchorVary[] }[]
): Uint8Array {
  const markGids = markEntries.map((m) => m.gid);
  const baseGids = baseEntries.map((b) => b.gid);
  const markClassCount = anchorClasses.length;

  const markCoverage = buildCoverageFormat1(markGids);
  const baseCoverage = buildCoverageFormat1(baseGids);

  // MarkArray
  const markHeaderSize = 2 + markEntries.length * 4;
  const markAnchorsWriter = new BinaryWriter(markEntries.length * 6);
  const markArrayWriter = new BinaryWriter(markHeaderSize + markEntries.length * 6);
  markArrayWriter.uint16(u16(markEntries.length, "MarkArray count"));
  for (const m of markEntries) {
    const anchorOff = markHeaderSize + markAnchorsWriter.length;
    markAnchorsWriter.bytes(buildAnchor(m.anchor.x, m.anchor.y, m.vary));
    markArrayWriter.uint16(m.classIdx);
    markArrayWriter.uint16(u16(anchorOff, "mark anchor offset"));
  }
  markArrayWriter.bytes(markAnchorsWriter.toUint8Array());
  const markArray = markArrayWriter.toUint8Array();

  // BaseArray
  const baseHeaderSize = 2 + baseEntries.length * markClassCount * 2;
  const baseAnchorsWriter = new BinaryWriter(baseEntries.length * markClassCount * 6);
  const baseArrayWriter = new BinaryWriter(baseHeaderSize + baseEntries.length * markClassCount * 6);
  baseArrayWriter.uint16(u16(baseEntries.length, "BaseArray count"));
  for (const b of baseEntries) {
    for (let c = 0; c < markClassCount; c++) {
      const anc = b.anchorsByClass[c];
      if (anc) {
        const anchorOff = baseHeaderSize + baseAnchorsWriter.length;
        baseAnchorsWriter.bytes(buildAnchor(anc.x, anc.y, b.vary[c]));
        baseArrayWriter.uint16(u16(anchorOff, "base anchor offset"));
      } else {
        baseArrayWriter.uint16(0);
      }
    }
  }
  baseArrayWriter.bytes(baseAnchorsWriter.toUint8Array());
  const baseArray = baseArrayWriter.toUint8Array();

  const headerSize = 12;
  const markCoverageOffset = headerSize;
  const baseCoverageOffset = markCoverageOffset + markCoverage.length;
  const markArrayOffset = baseCoverageOffset + baseCoverage.length;
  const baseArrayOffset = markArrayOffset + markArray.length;

  const w = new BinaryWriter(baseArrayOffset + baseArray.length);
  w.uint16(1); // posFormat = 1
  w.uint16(markCoverageOffset);
  w.uint16(u16(baseCoverageOffset, "base coverage offset"));
  w.uint16(markClassCount);
  w.uint16(u16(markArrayOffset, "MarkArray offset"));
  w.uint16(u16(baseArrayOffset, "BaseArray offset"));
  w.bytes(markCoverage);
  w.bytes(baseCoverage);
  w.bytes(markArray);
  w.bytes(baseArray);
  return w.toUint8Array();
}

/**
 * MarkBasePos subtables (`toMarks` false) or MarkMarkPos subtables (`toMarks`
 * true) from anchors, as generateFeatures() writes the mark and mkmk
 * features: an anchor named `_x` makes a glyph a mark of class x; an anchor
 * `x` on a glyph without `_` anchors is a base attachment point, and on a mark
 * glyph it is where other marks of class x attach. Both lookup types share one
 * subtable layout.
 */
function buildMarkSubtables(glyphs: CompiledGlyphInfo[], toMarks = false, variations?: AnchorVariations): Uint8Array[] {
  const nameOf = new Map(glyphs.map((g) => [g.gid, g.name]));
  const varyOf = (gid: number, anchor: GlyphAnchor | null): AnchorVary =>
    anchor && variations ? variations.indices(nameOf.get(gid)!, anchor.name) : undefined;
  const markAnchorsByClass = new Map<string, Map<number, GlyphAnchor>>();
  const baseAnchorsByClass = new Map<string, Map<number, GlyphAnchor>>();

  for (const g of glyphs) {
    if (!g.glyph.anchors || g.glyph.anchors.length === 0) continue;
    const isMark = g.glyph.anchors.some((a) => a.name.startsWith("_"));
    for (const a of g.glyph.anchors) {
      if (a.name.startsWith("_")) {
        const clsName = a.name.slice(1);
        if (!clsName) continue;
        let m = markAnchorsByClass.get(clsName);
        if (!m) {
          m = new Map<number, GlyphAnchor>();
          markAnchorsByClass.set(clsName, m);
        }
        m.set(g.gid, a);
      } else {
        if (isMark !== toMarks) continue;
        let b = baseAnchorsByClass.get(a.name);
        if (!b) {
          b = new Map<number, GlyphAnchor>();
          baseAnchorsByClass.set(a.name, b);
        }
        b.set(g.gid, a);
      }
    }
  }

  // Only keep anchor classes that have both marks and bases
  const activeClasses = Array.from(markAnchorsByClass.keys())
    .filter((cls) => baseAnchorsByClass.has(cls))
    .sort();

  if (activeClasses.length === 0) {
    return [];
  }

  // Partition anchor classes into groups so no mark glyph appears twice in the same subtable
  const classGroups: string[][] = [];
  for (const cls of activeClasses) {
    const marksInCls = markAnchorsByClass.get(cls)!;
    let placed = false;
    for (const group of classGroups) {
      let conflict = false;
      for (const existingCls of group) {
        const existingMarks = markAnchorsByClass.get(existingCls)!;
        for (const gid of marksInCls.keys()) {
          if (existingMarks.has(gid)) {
            conflict = true;
            break;
          }
        }
        if (conflict) break;
      }
      if (!conflict) {
        group.push(cls);
        placed = true;
        break;
      }
    }
    if (!placed) {
      classGroups.push([cls]);
    }
  }

  const subtables: Uint8Array[] = [];
  for (const group of classGroups) {
    const markEntries: { gid: number; classIdx: number; anchor: GlyphAnchor; vary: AnchorVary }[] = [];
    const baseGidSet = new Set<number>();

    for (let classIdx = 0; classIdx < group.length; classIdx++) {
      const cls = group[classIdx];
      for (const [gid, anchor] of markAnchorsByClass.get(cls)!) {
        markEntries.push({ gid, classIdx, anchor, vary: varyOf(gid, anchor) });
      }
      for (const gid of baseAnchorsByClass.get(cls)!.keys()) {
        baseGidSet.add(gid);
      }
    }

    markEntries.sort((a, b) => a.gid - b.gid);
    const sortedBaseGids = Array.from(baseGidSet).sort((a, b) => a - b);
    const baseEntries = sortedBaseGids.map((gid) => {
      const anchorsByClass = group.map((cls) => baseAnchorsByClass.get(cls)!.get(gid) ?? null);
      return { gid, anchorsByClass, vary: anchorsByClass.map((a) => varyOf(gid, a)) };
    });

    // A subtable holds every mark of the group but only as many bases as fit
    // 16-bit offsets; a base missing from one subtable is found in the next.
    const markBytes = 6 + markEntries.reduce((n, m) => n + 6 + anchorSize(m.vary), 0);
    const perBase = (b: (typeof baseEntries)[number]) =>
      2 + group.length * 2 + b.anchorsByClass.reduce((n, a, c) => n + (a === null ? 0 : anchorSize(b.vary[c])), 0);
    for (const bases of splitBySize(baseEntries, perBase, 12 + markBytes + 6)) {
      subtables.push(buildMarkBasePosSubtable(group, markEntries, bases));
    }
  }

  return subtables;
}

function buildLangSys(featureIndices: number[]): Uint8Array {
  const w = new BinaryWriter(6 + featureIndices.length * 2);
  w.uint16(0); // lookupOrderOffset (reserved)
  w.uint16(0xffff); // requiredFeatureIndex (none)
  w.uint16(featureIndices.length);
  for (const idx of featureIndices) {
    w.uint16(idx);
  }
  return w.toUint8Array();
}

function buildScriptTable(featureIndices: number[], langTags: string[]): Uint8Array {
  const sortedLangs = langTags.slice().sort();
  const langSysBytes = buildLangSys(featureIndices);

  const headerSize = 4 + sortedLangs.length * 6;
  const defaultLangSysOffset = headerSize;

  const w = new BinaryWriter(headerSize + langSysBytes.length);
  w.uint16(defaultLangSysOffset);
  w.uint16(sortedLangs.length);
  for (const tag of sortedLangs) {
    w.tag(tag);
    // All language systems enable the same feature set, so they can share the LangSys table
    w.uint16(defaultLangSysOffset);
  }
  w.bytes(langSysBytes);
  return w.toUint8Array();
}

function buildScriptList(featureIndices: number[]): Uint8Array {
  // Scripts sorted alphabetically: DFLT, latn (with AZE, TRK)
  const scripts: { tag: string; data: Uint8Array }[] = [
    { tag: "DFLT", data: buildScriptTable(featureIndices, []) },
    { tag: "latn", data: buildScriptTable(featureIndices, ["AZE ", "TRK "]) },
  ];

  const headerSize = 2 + scripts.length * 6;
  let offset = headerSize;
  const offsets: number[] = [];
  for (const s of scripts) {
    offsets.push(offset);
    offset += s.data.length;
  }

  const w = new BinaryWriter(offset);
  w.uint16(scripts.length);
  for (let i = 0; i < scripts.length; i++) {
    w.tag(scripts[i].tag);
    w.uint16(offsets[i]);
  }
  for (const s of scripts) {
    w.bytes(s.data);
  }
  return w.toUint8Array();
}

function buildFeatureList(features: { tag: string; lookupIndices: number[] }[]): Uint8Array {
  const sorted = features.slice().sort((a, b) => (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0));
  const tables: Uint8Array[] = sorted.map((f) => {
    const fw = new BinaryWriter(4 + f.lookupIndices.length * 2);
    fw.uint16(0); // featureParamsOffset
    fw.uint16(f.lookupIndices.length);
    for (const idx of f.lookupIndices) {
      fw.uint16(idx);
    }
    return fw.toUint8Array();
  });

  const headerSize = 2 + sorted.length * 6;
  let offset = headerSize;
  const offsets: number[] = [];
  for (const t of tables) {
    offsets.push(offset);
    offset += t.length;
  }

  const w = new BinaryWriter(offset);
  w.uint16(sorted.length);
  for (let i = 0; i < sorted.length; i++) {
    w.tag(sorted[i].tag);
    w.uint16(offsets[i]);
  }
  for (const t of tables) {
    w.bytes(t);
  }
  return w.toUint8Array();
}

/** GPOS lookups compiled from feature source, to combine with those built from data. */
export interface FeaturePositioning {
  count: number;
  /** The lookups, encoded to start at index `base` of the lookup list. */
  lookups: (base: number) => LayoutLookup[];
  /** feature tag -> "script/lang" -> lookup indices (into `lookups`). */
  features: Map<string, Map<string, number[]>>;
  /** Language systems the feature source declares; data features use them too. */
  languageSystems: string[];
  /** Lookup flags skip glyphs by GDEF class, so the font needs GDEF glyph classes. */
  needsGlyphClasses: boolean;
  /** Glyph classes the feature source implies; the anchors' classes take precedence. */
  glyphClasses?: Map<number, number>;
  /** The classes come from a GlyphClassDef statement and take precedence over the anchors'. */
  glyphClassesExplicit?: boolean;
  markAttachClasses?: Map<number, number>;
  markFilterSets?: number[][];
}

export function buildOpenTypeTables(
  project: FontProject,
  glyphs: CompiledGlyphInfo[],
  glyphIdMap: Map<string, number>,
  includeKerning: boolean,
  includeMarks: boolean,
  includeMarkToMark = includeMarks,
  fea?: FeaturePositioning,
  anchorVariations?: AnchorVariations
): OpenTypeTablesResult {
  const varStore = includeMarks || includeMarkToMark ? anchorVariations?.varStore : undefined;
  const gdef =
    includeMarks || includeMarkToMark || fea?.needsGlyphClasses
      ? buildGdefTable(glyphs, {
          varStore,
          classes: fea?.glyphClasses,
          explicit: fea?.glyphClassesExplicit,
          markAttach: fea?.markAttachClasses,
          markSets: fea?.markFilterSets,
        })
      : null;

  const lookups: LayoutLookup[] = [];
  const features: { tag: string; lookupIndices: number[] }[] = [];
  let kerningPairs = 0;

  if (includeKerning) {
    const kern = buildKernSubtables(project, glyphIdMap);
    kerningPairs = kern.pairCount;
    if (kern.subtables.length > 0) {
      const lookupIdx = lookups.length;
      lookups.push({ type: 2, flag: 0, subtables: kern.subtables }); // PairPos
      features.push({ tag: "kern", lookupIndices: [lookupIdx] });
    }
  }

  if (includeMarks) {
    const markSubtables = buildMarkSubtables(glyphs, false, anchorVariations);
    if (markSubtables.length > 0) {
      const lookupIdx = lookups.length;
      lookups.push({ type: 4, flag: 0, subtables: markSubtables }); // MarkBasePos
      features.push({ tag: "mark", lookupIndices: [lookupIdx] });
    }
  }

  if (includeMarkToMark) {
    const mkmkSubtables = buildMarkSubtables(glyphs, true, anchorVariations);
    if (mkmkSubtables.length > 0) {
      const lookupIdx = lookups.length;
      lookups.push({ type: 6, flag: 0, subtables: mkmkSubtables }); // MarkMarkPos
      features.push({ tag: "mkmk", lookupIndices: [lookupIdx] });
    }
  }

  if (fea && fea.count > 0) {
    // Positioning from the feature source follows the data lookups, and every
    // feature is registered under the language systems the source declares.
    const featureMap = new Map<string, Map<string, number[]>>();
    for (const f of features) {
      featureMap.set(f.tag, new Map(fea.languageSystems.map((key) => [key, [...f.lookupIndices]])));
    }
    const base = lookups.length;
    for (const [tag, byLangSys] of fea.features) {
      const merged = featureMap.get(tag) ?? new Map<string, number[]>();
      for (const [key, indices] of byLangSys) {
        merged.set(key, [...(merged.get(key) ?? []), ...indices.map((i) => i + base)]);
      }
      featureMap.set(tag, merged);
    }
    lookups.push(...fea.lookups(base));
    return { gdef, gpos: encodeLayoutTable(lookups, featureMap, 9), kerningPairs };
  }

  if (lookups.length === 0) {
    return { gdef, gpos: null, kerningPairs };
  }

  const featureIndices = features.map((_, idx) => idx);
  const scriptList = buildScriptList(featureIndices);
  const featureList = buildFeatureList(features);
  return {
    gdef,
    gpos: assembleLayoutTable(scriptList, featureList, lookups, 9),
    kerningPairs,
  };
}
