import type { FontProject, GlyphAnchor } from "@ductus/shared";
import { BinaryWriter } from "./binary.js";
import type { CompiledGlyphInfo } from "./glyf.js";

export interface OpenTypeTablesResult {
  gdef: Uint8Array | null;
  gpos: Uint8Array | null;
  kerningPairs: number;
}

function buildCoverageFormat1(sortedGids: number[]): Uint8Array {
  const w = new BinaryWriter(4 + sortedGids.length * 2);
  w.uint16(1); // coverageFormat = 1
  w.uint16(sortedGids.length);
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
  w.uint16(ranges.length);
  for (const r of ranges) {
    w.uint16(r.start);
    w.uint16(r.end);
    w.uint16(r.cls);
  }
  return w.toUint8Array();
}

function buildAnchorFormat1(x: number, y: number): Uint8Array {
  const w = new BinaryWriter(6);
  w.uint16(1); // anchorFormat = 1
  w.int16(Math.round(x));
  w.int16(Math.round(y));
  return w.toUint8Array();
}

function buildGdefTable(glyphs: CompiledGlyphInfo[]): Uint8Array | null {
  const classMap = new Map<number, number>();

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

  if (classMap.size === 0) {
    return null;
  }

  const classDef = buildClassDefFormat2(classMap);
  const w = new BinaryWriter(12 + classDef.length);
  w.uint16(1); // majorVersion
  w.uint16(0); // minorVersion
  w.uint16(12); // glyphClassDefOffset
  w.uint16(0); // attachListOffset
  w.uint16(0); // ligCaretListOffset
  w.uint16(0); // markAttachClassDefOffset
  w.bytes(classDef);
  return w.toUint8Array();
}

function buildPairPosFormat1(
  pairsByFirst: Map<number, { g2: number; value: number }[]>
): Uint8Array | null {
  if (pairsByFirst.size === 0) return null;

  const firstGids = Array.from(pairsByFirst.keys()).sort((a, b) => a - b);
  const coverage = buildCoverageFormat1(firstGids);

  const pairSets: Uint8Array[] = [];
  for (const g1 of firstGids) {
    const list = pairsByFirst.get(g1)!.slice().sort((a, b) => a.g2 - b.g2);
    const ps = new BinaryWriter(2 + list.length * 4);
    ps.uint16(list.length);
    for (const item of list) {
      ps.uint16(item.g2);
      ps.int16(item.value);
    }
    pairSets.push(ps.toUint8Array());
  }

  const headerSize = 10 + firstGids.length * 2;
  const coverageOffset = headerSize;
  let nextOffset = coverageOffset + coverage.length;

  const pairSetOffsets: number[] = [];
  for (const ps of pairSets) {
    pairSetOffsets.push(nextOffset);
    nextOffset += ps.length;
  }

  const w = new BinaryWriter(nextOffset);
  w.uint16(1); // posFormat = 1
  w.uint16(coverageOffset);
  w.uint16(0x0004); // valueFormat1 = X_ADVANCE
  w.uint16(0x0000); // valueFormat2 = none
  w.uint16(firstGids.length);
  for (const off of pairSetOffsets) {
    w.uint16(off);
  }
  w.bytes(coverage);
  for (const ps of pairSets) {
    w.bytes(ps);
  }
  return w.toUint8Array();
}

function buildPairPosFormat2(
  classDef1Map: Map<number, number>,
  classDef2Map: Map<number, number>,
  class1Count: number,
  class2Count: number,
  matrix: number[][]
): Uint8Array | null {
  if (classDef1Map.size === 0 || class1Count <= 1 || class2Count <= 1) {
    return null;
  }

  const covGids = Array.from(classDef1Map.keys()).sort((a, b) => a - b);
  const coverage = buildCoverageFormat1(covGids);
  const classDef1 = buildClassDefFormat2(classDef1Map);
  const classDef2 = buildClassDefFormat2(classDef2Map);

  const matrixBytes = class1Count * class2Count * 2;
  const headerSize = 16;
  const coverageOffset = headerSize + matrixBytes;
  const classDef1Offset = coverageOffset + coverage.length;
  const classDef2Offset = classDef1Offset + classDef1.length;

  const w = new BinaryWriter(classDef2Offset + classDef2.length);
  w.uint16(2); // posFormat = 2
  w.uint16(coverageOffset);
  w.uint16(0x0004); // valueFormat1 = X_ADVANCE
  w.uint16(0x0000); // valueFormat2 = none
  w.uint16(classDef1Offset);
  w.uint16(classDef2Offset);
  w.uint16(class1Count);
  w.uint16(class2Count);

  for (let c1 = 0; c1 < class1Count; c1++) {
    for (let c2 = 0; c2 < class2Count; c2++) {
      w.int16(matrix[c1][c2]);
    }
  }

  w.bytes(coverage);
  w.bytes(classDef1);
  w.bytes(classDef2);
  return w.toUint8Array();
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

  const subtables: Uint8Array[] = [];
  const fmt1 = buildPairPosFormat1(pairsByFirst);
  if (fmt1) subtables.push(fmt1);

  const fmt2 = buildPairPosFormat2(
    classDef1Map,
    classDef2Map,
    class1Count,
    class2Count,
    matrix
  );
  if (fmt2) subtables.push(fmt2);

  return {
    subtables,
    pairCount: format1PairCount + format2PairCount,
  };
}

function buildMarkBasePosSubtable(
  anchorClasses: string[],
  markEntries: { gid: number; classIdx: number; anchor: GlyphAnchor }[],
  baseEntries: { gid: number; anchorsByClass: (GlyphAnchor | null)[] }[]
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
  markArrayWriter.uint16(markEntries.length);
  for (const m of markEntries) {
    const anchorOff = markHeaderSize + markAnchorsWriter.length;
    markAnchorsWriter.bytes(buildAnchorFormat1(m.anchor.x, m.anchor.y));
    markArrayWriter.uint16(m.classIdx);
    markArrayWriter.uint16(anchorOff);
  }
  markArrayWriter.bytes(markAnchorsWriter.toUint8Array());
  const markArray = markArrayWriter.toUint8Array();

  // BaseArray
  const baseHeaderSize = 2 + baseEntries.length * markClassCount * 2;
  const baseAnchorsWriter = new BinaryWriter(baseEntries.length * markClassCount * 6);
  const baseArrayWriter = new BinaryWriter(baseHeaderSize + baseEntries.length * markClassCount * 6);
  baseArrayWriter.uint16(baseEntries.length);
  for (const b of baseEntries) {
    for (let c = 0; c < markClassCount; c++) {
      const anc = b.anchorsByClass[c];
      if (anc) {
        const anchorOff = baseHeaderSize + baseAnchorsWriter.length;
        baseAnchorsWriter.bytes(buildAnchorFormat1(anc.x, anc.y));
        baseArrayWriter.uint16(anchorOff);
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
  w.uint16(baseCoverageOffset);
  w.uint16(markClassCount);
  w.uint16(markArrayOffset);
  w.uint16(baseArrayOffset);
  w.bytes(markCoverage);
  w.bytes(baseCoverage);
  w.bytes(markArray);
  w.bytes(baseArray);
  return w.toUint8Array();
}

function buildMarkSubtables(glyphs: CompiledGlyphInfo[]): Uint8Array[] {
  const markAnchorsByClass = new Map<string, Map<number, GlyphAnchor>>();
  const baseAnchorsByClass = new Map<string, Map<number, GlyphAnchor>>();

  for (const g of glyphs) {
    if (!g.glyph.anchors || g.glyph.anchors.length === 0) continue;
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
    const markEntries: { gid: number; classIdx: number; anchor: GlyphAnchor }[] = [];
    const baseGidSet = new Set<number>();

    for (let classIdx = 0; classIdx < group.length; classIdx++) {
      const cls = group[classIdx];
      for (const [gid, anchor] of markAnchorsByClass.get(cls)!) {
        markEntries.push({ gid, classIdx, anchor });
      }
      for (const gid of baseAnchorsByClass.get(cls)!.keys()) {
        baseGidSet.add(gid);
      }
    }

    markEntries.sort((a, b) => a.gid - b.gid);
    const sortedBaseGids = Array.from(baseGidSet).sort((a, b) => a - b);
    const baseEntries = sortedBaseGids.map((gid) => ({
      gid,
      anchorsByClass: group.map((cls) => baseAnchorsByClass.get(cls)!.get(gid) ?? null),
    }));

    subtables.push(buildMarkBasePosSubtable(group, markEntries, baseEntries));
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

function buildLookup(lookupType: number, lookupFlag: number, subtables: Uint8Array[]): Uint8Array {
  const headerSize = 6 + subtables.length * 2;
  let offset = headerSize;
  const offsets: number[] = [];
  for (const st of subtables) {
    offsets.push(offset);
    offset += st.length;
  }

  const w = new BinaryWriter(offset);
  w.uint16(lookupType);
  w.uint16(lookupFlag);
  w.uint16(subtables.length);
  for (const off of offsets) {
    w.uint16(off);
  }
  for (const st of subtables) {
    w.bytes(st);
  }
  return w.toUint8Array();
}

function buildLookupList(lookups: Uint8Array[]): Uint8Array {
  const headerSize = 2 + lookups.length * 2;
  let offset = headerSize;
  const offsets: number[] = [];
  for (const lk of lookups) {
    offsets.push(offset);
    offset += lk.length;
  }

  const w = new BinaryWriter(offset);
  w.uint16(lookups.length);
  for (const off of offsets) {
    w.uint16(off);
  }
  for (const lk of lookups) {
    w.bytes(lk);
  }
  return w.toUint8Array();
}

export function buildOpenTypeTables(
  project: FontProject,
  glyphs: CompiledGlyphInfo[],
  glyphIdMap: Map<string, number>,
  includeKerning: boolean,
  includeMarks: boolean
): OpenTypeTablesResult {
  const gdef = includeMarks ? buildGdefTable(glyphs) : null;

  const lookups: Uint8Array[] = [];
  const features: { tag: string; lookupIndices: number[] }[] = [];
  let kerningPairs = 0;

  if (includeKerning) {
    const kern = buildKernSubtables(project, glyphIdMap);
    kerningPairs = kern.pairCount;
    if (kern.subtables.length > 0) {
      const lookupIdx = lookups.length;
      lookups.push(buildLookup(2, 0, kern.subtables)); // LookupType 2 = PairPos
      features.push({ tag: "kern", lookupIndices: [lookupIdx] });
    }
  }

  if (includeMarks) {
    const markSubtables = buildMarkSubtables(glyphs);
    if (markSubtables.length > 0) {
      const lookupIdx = lookups.length;
      lookups.push(buildLookup(4, 0, markSubtables)); // LookupType 4 = MarkBasePos
      features.push({ tag: "mark", lookupIndices: [lookupIdx] });
    }
  }

  if (lookups.length === 0) {
    return { gdef, gpos: null, kerningPairs };
  }

  const featureIndices = features.map((_, idx) => idx);
  const scriptList = buildScriptList(featureIndices);
  const featureList = buildFeatureList(features);
  const lookupList = buildLookupList(lookups);

  const headerSize = 10;
  const scriptListOffset = headerSize;
  const featureListOffset = scriptListOffset + scriptList.length;
  const lookupListOffset = featureListOffset + featureList.length;

  const w = new BinaryWriter(lookupListOffset + lookupList.length);
  w.uint16(1); // majorVersion
  w.uint16(0); // minorVersion
  w.uint16(scriptListOffset);
  w.uint16(featureListOffset);
  w.uint16(lookupListOffset);
  w.bytes(scriptList);
  w.bytes(featureList);
  w.bytes(lookupList);

  return {
    gdef,
    gpos: w.toUint8Array(),
    kerningPairs,
  };
}
