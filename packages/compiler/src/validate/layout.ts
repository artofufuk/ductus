/** GDEF, GSUB and GPOS. */
import { EXTENSION_TYPE } from "../otl/features.js";
import { withinBounds, type Validation, type View } from "./context.js";

type LayoutTag = "GSUB" | "GPOS";

/** The table being checked and its bytes. */
interface Table {
  tag: LayoutTag | "GDEF";
  t: View;
  /** Coverages checked already; lookups often share them. */
  coverages: Set<number>;
}

interface LayoutTable extends Table {
  tag: LayoutTag;
  lookupCount: number;
}

/** The sorted glyph ranges of a coverage or class definition: start, end and a value each. */
function checkRanges(v: Validation, { tag, t }: Table, at: number, count: number, what: string): void {
  let previousEnd = -1;
  for (let i = 0; i < count; i++) {
    const start = t.u16(at + i * 6);
    const end = t.u16(at + i * 6 + 2);
    if (start > end || start <= previousEnd) return v.error(tag, `${what} ranges are not sorted`);
    if (!v.checkGlyph(tag, `${what}:`, end)) return;
    previousEnd = end;
  }
}

function checkCoverage(v: Validation, table: Table, at: number): void {
  const { tag, t, coverages } = table;
  if (coverages.has(at)) return;
  coverages.add(at);
  const what = `coverage at ${at}`;
  const format = t.u16(at);
  const count = t.u16(at + 2);
  v.tick(count);
  if (format === 2) return checkRanges(v, table, at + 4, count, what);
  if (format !== 1) return v.error(tag, `${what} has unknown format ${format}`);
  let previous = -1;
  for (let i = 0; i < count; i++) {
    const gid = t.u16(at + 4 + i * 2);
    if (gid <= previous) return v.error(tag, `${what} is not sorted`);
    if (!v.checkGlyph(tag, `${what}:`, gid)) return;
    previous = gid;
  }
}

function checkClassDef(v: Validation, table: Table, at: number): void {
  const { tag, t } = table;
  const what = `class definition at ${at}`;
  const format = t.u16(at);
  if (format === 2) {
    const count = t.u16(at + 2);
    v.tick(count);
    return checkRanges(v, table, at + 4, count, what);
  }
  if (format !== 1) return v.error(tag, `${what} has unknown format ${format}`);
  const first = t.u16(at + 2);
  const count = t.u16(at + 4);
  t.u16(at + 4 + count * 2); // the last class
  if (count > 0) v.checkGlyph(tag, `${what}:`, first + count - 1);
}

export function checkGdef(v: Validation): void {
  const t = v.tables.get("GDEF");
  if (!t) return;
  const table: Table = { tag: "GDEF", t, coverages: new Set() };
  const major = t.u16(0);
  const minor = t.u16(2);
  if (major !== 1) return v.error("GDEF", `majorVersion ${major} is not 1`);
  /** Whether there is a subtable at `offset`; 0 means that there is none. */
  const present = (offset: number, what: string) => {
    if (offset < t.length) return offset !== 0;
    v.error("GDEF", `${what} offset ${offset} is outside the table`);
    return false;
  };
  const [glyphClasses, attachList, ligatureCarets, attachClasses] = [t.u16(4), t.u16(6), t.u16(8), t.u16(10)];
  if (present(glyphClasses, "GlyphClassDef")) checkClassDef(v, table, glyphClasses);
  if (present(attachList, "AttachList")) checkAttachList(v, table, attachList);
  present(ligatureCarets, "LigCaretList");
  if (present(attachClasses, "MarkAttachClassDef")) checkClassDef(v, table, attachClasses);
  if (minor >= 2) {
    const sets = t.u16(12);
    const count = present(sets, "MarkGlyphSetsDef") ? t.u16(sets + 2) : 0;
    for (let i = 0; i < count; i++) {
      const at = sets + t.u32(sets + 4 + i * 4);
      if (at >= t.length) v.error("GDEF", `mark glyph set ${i} offset is outside the table`);
      else checkCoverage(v, table, at);
    }
  }
  if (minor >= 3) present(t.u32(14), "ItemVariationStore");
}

function checkAttachList(v: Validation, table: Table, at: number): void {
  const { tag, t } = table;
  const coverage = at + t.u16(at);
  const count = t.u16(at + 2);
  v.tick(count);
  if (coverage >= t.length) return v.error(tag, `AttachList coverage offset is outside the table`);
  checkCoverage(v, table, coverage);
  for (let i = 0; i < count; i++) {
    const pointAt = at + t.u16(at + 4 + i * 2);
    if (pointAt >= t.length) return v.error(tag, `AttachPoint ${i} offset is outside the table`);
    const pointCount = t.u16(pointAt);
    v.tick(pointCount);
    if (pointAt + 2 + pointCount * 2 > t.length) return v.error(tag, `AttachPoint ${i} runs past the end of the table`);
  }
}

export function checkLayout(v: Validation, tag: LayoutTag): void {
  const t = v.tables.get(tag);
  if (!t) return;
  const major = t.u16(0);
  const minor = t.u16(2);
  if (major !== 1 || minor > 1) return v.error(tag, `version ${major}.${minor} is not 1.0 or 1.1`);
  const [scripts, features, lookups] = [t.u16(4), t.u16(6), t.u16(8)];
  for (const [at, what] of [[scripts, "ScriptList"], [features, "FeatureList"], [lookups, "LookupList"]] as const) {
    if (at === 0 || at >= t.length) return v.error(tag, `${what} offset ${at} is outside the table`);
  }
  if (minor === 1 && t.u32(10) >= t.length) v.error(tag, `FeatureVariations offset ${t.u32(10)} is outside the table`);

  const scriptCount = t.u16(scripts);
  for (let i = 0; i < scriptCount; i++) {
    if (scripts + t.u16(scripts + i * 6 + 6) >= t.length) v.error(tag, `script ${i} offset is outside the table`);
  }
  const table: LayoutTable = { tag, t, coverages: new Set(), lookupCount: t.u16(lookups) };
  const featureCount = t.u16(features);
  for (let i = 0; i < featureCount; i++) {
    const feature = features + t.u16(features + i * 6 + 6);
    checkLookupIndices(v, table, `feature ${i}`, feature + 4, t.u16(feature + 2), 2);
  }
  for (let i = 0; i < table.lookupCount; i++) checkLookup(v, table, i, lookups + t.u16(lookups + 2 + i * 2));
}

/** Lookup indices `stride` bytes apart. */
function checkLookupIndices(v: Validation, { tag, t, lookupCount }: LayoutTable, what: string, at: number, count: number, stride: number): void {
  for (let i = 0; i < count; i++) {
    const index = t.u16(at + i * stride);
    if (index >= lookupCount) v.error(tag, `${what} refers to lookup ${index}, only ${lookupCount} exist`);
  }
}

const HIGHEST_TYPE = { GSUB: 8, GPOS: 9 } as const;
const USE_MARK_FILTERING_SET = 0x10;

function checkLookup(v: Validation, table: LayoutTable, index: number, at: number): void {
  const { tag, t } = table;
  const type = t.u16(at);
  const flag = t.u16(at + 2);
  const count = t.u16(at + 4);
  if (type === 0 || type > HIGHEST_TYPE[tag]) return v.error(tag, `lookup ${index} has unknown type ${type}`);
  if (flag & USE_MARK_FILTERING_SET) t.u16(at + 6 + count * 2);
  for (let k = 0; k < count; k++) {
    v.tick();
    let subtable = { type, at: at + t.u16(at + 6 + k * 2) };
    if (type === EXTENSION_TYPE[tag]) {
      const extension = subtable.at;
      if (t.u16(extension) !== 1) {
        v.error(tag, `lookup ${index} extension subtable has format ${t.u16(extension)}`);
        continue;
      }
      subtable = { type: t.u16(extension + 2), at: extension + t.u32(extension + 4) };
      if (subtable.type === type) {
        v.error(tag, `lookup ${index} extension points to another extension`);
        continue;
      }
    }
    if (subtable.at >= t.length) {
      v.error(tag, `lookup ${index} subtable ${k} offset is outside the table`);
      continue;
    }
    withinBounds(
      () => checkSubtable(v, table, subtable.type, subtable.at),
      () => v.error(tag, `lookup ${index} subtable ${k} runs past the end of the table`)
    );
  }
}

const CONTEXT_TYPE = { GSUB: 5, GPOS: 7 } as const;
const CHAINING_TYPE = { GSUB: 6, GPOS: 8 } as const;

function checkSubtable(v: Validation, table: LayoutTable, type: number, at: number): void {
  const { tag, t } = table;
  if (type === CONTEXT_TYPE[tag]) return checkContext(v, table, at);
  if (type === CHAINING_TYPE[tag]) return checkChaining(v, table, at);
  checkCoverage(v, table, at + t.u16(at + 2));
  if (tag === "GSUB") return checkSubstitution(v, table, type, at);
  if (type === 2 && t.u16(at) === 2) {
    checkClassDef(v, table, at + t.u16(at + 8));
    checkClassDef(v, table, at + t.u16(at + 10));
  } else if (type >= 4 && type <= 6) {
    checkCoverage(v, table, at + t.u16(at + 4));
  }
}

/** A list of coverage offsets with its count in front; returns the offset after it. */
function checkCoverageList(v: Validation, table: LayoutTable, subtable: number, at: number): number {
  const count = table.t.u16(at);
  for (let i = 0; i < count; i++) checkCoverage(v, table, subtable + table.t.u16(at + 2 + i * 2));
  return at + 2 + count * 2;
}

function checkCalls(v: Validation, table: LayoutTable, at: number, count: number): void {
  checkLookupIndices(v, table, "contextual subtable", at + 2, count, 4);
}

function checkContext(v: Validation, table: LayoutTable, at: number): void {
  const { tag, t } = table;
  const format = t.u16(at);
  if (format === 3) {
    const count = t.u16(at + 2);
    for (let i = 0; i < count; i++) checkCoverage(v, table, at + t.u16(at + 6 + i * 2));
    return checkCalls(v, table, at + 6 + count * 2, t.u16(at + 4));
  }
  if (format !== 1 && format !== 2) return v.error(tag, `contextual subtable has unknown format ${format}`);
  checkCoverage(v, table, at + t.u16(at + 2));
  if (format === 2) checkClassDef(v, table, at + t.u16(at + 4));
}

function checkChaining(v: Validation, table: LayoutTable, at: number): void {
  const { tag, t } = table;
  const format = t.u16(at);
  if (format === 3) {
    let next = at + 2;
    for (let part = 0; part < 3; part++) next = checkCoverageList(v, table, at, next); // backtrack, input, lookahead
    return checkCalls(v, table, next + 2, t.u16(next));
  }
  if (format !== 1 && format !== 2) return v.error(tag, `contextual subtable has unknown format ${format}`);
  checkCoverage(v, table, at + t.u16(at + 2));
  for (const field of format === 2 ? [4, 6, 8] : []) {
    const classes = t.u16(at + field);
    if (classes !== 0) checkClassDef(v, table, at + classes);
  }
}

function checkSubstitution(v: Validation, table: LayoutTable, type: number, at: number): void {
  const { t } = table;
  const format = t.u16(at);
  const glyphs = (start: number, count: number, what: string) => {
    v.tick(count);
    for (let i = 0; i < count; i++) if (!v.checkGlyph("GSUB", what, t.u16(start + i * 2))) return;
  };
  /** Subtables behind a count and offsets at `list`, which count from `base`. */
  const each = (list: number, base: number, check: (at: number) => void) => {
    const count = t.u16(list);
    for (let i = 0; i < count; i++) check(base + t.u16(list + 2 + i * 2));
  };
  switch (type) {
    case 1:
      if (format === 2) glyphs(at + 6, t.u16(at + 4), "single substitution output");
      else if (format !== 1) v.error("GSUB", `single substitution has unknown format ${format}`);
      return;
    case 2:
    case 3:
      return each(at + 4, at, (sequence) => glyphs(sequence + 2, t.u16(sequence), type === 2 ? "multiple substitution output" : "alternate"));
    case 4:
      return each(at + 4, at, (set) =>
        each(set, set, (ligature) => {
          v.checkGlyph("GSUB", "ligature output", t.u16(ligature));
          glyphs(ligature + 4, Math.max(0, t.u16(ligature + 2) - 1), "ligature component");
        })
      );
    case 8: {
      let next = at + 4;
      for (let part = 0; part < 2; part++) next = checkCoverageList(v, table, at, next); // backtrack, lookahead
      return glyphs(next + 2, t.u16(next), "reverse chaining substitute");
    }
  }
}
