// Layout tables larger than 16-bit offsets can address: subtable splitting and
// Extension lookups (GPOS type 9, GSUB type 7).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { GlyphData } from "@ductus/shared";
import { compileOTF, compileTTF, readSfntTables } from "../index.js";
import { resolveOrderedGlyphs } from "../glyphs/order.js";
import { assembleLayoutTable, splitBySize, u16 } from "../otl/layout.js";
import { glyph, needsFontTools, project, rect, rng } from "./helpers.js";

const GLYPHS = 600;
const name = (i: number) => `g${String(i).padStart(3, "0")}`;

/** Glyph ID of g000, g001, ... in the compiled font. */
function glyphIds(p: Parameters<typeof resolveOrderedGlyphs>[0]): number[] {
  const order = resolveOrderedGlyphs(p).map((g) => g.name);
  return Array.from({ length: GLYPHS }, (_, i) => order.indexOf(name(i)));
}

function bigProject() {
  const glyphs: GlyphData[] = [glyph(".notdef", null, [rect(50, 0, 450, 700)])];
  for (let i = 0; i < GLYPHS; i++) glyphs.push(glyph(name(i), 0xe000 + i, [rect(50, 0, 400 + (i % 50), 700)]));
  const p = project(glyphs);
  const r = rng(7);

  // 200 x 200 kerning classes of two glyphs each: a 80 KB class matrix.
  const left: Record<string, string[]> = {};
  const right: Record<string, string[]> = {};
  for (let c = 0; c < 200; c++) {
    left[`@MMK_L_${c}`] = [name(c * 2), name(c * 2 + 1)];
    right[`@MMK_R_${c}`] = [name(c * 2 + 1), name((c * 2 + 2) % 400)];
  }
  p.kerningClasses = { left, right };
  p.kerning = [];
  for (let a = 0; a < 200; a++) {
    for (let b = 0; b < 200; b++) {
      const v = Math.floor(r() * 41) - 20;
      if (v !== 0) p.kerning.push({ left: `@MMK_L_${a}`, right: `@MMK_R_${b}`, value: v });
    }
  }
  // 20,000 glyph pairs: about 80 KB of PairSets.
  const seen = new Set<string>();
  while (seen.size < 20000) {
    const a = Math.floor(r() * GLYPHS);
    const b = Math.floor(r() * GLYPHS);
    const key = `${a},${b}`;
    if (seen.has(key)) continue;
    seen.add(key);
    p.kerning.push({ left: name(a), right: name(b), value: 21 + Math.floor(r() * 50) });
  }
  return p;
}

/** Kerning a ductus project defines for a glyph pair: glyph pairs win over class pairs. */
function expectedKern(p: ReturnType<typeof bigProject>) {
  const glyphPairs = new Map<string, number>();
  const classPairs = new Map<string, number>();
  for (const k of p.kerning) {
    if (k.left.startsWith("@")) classPairs.set(`${k.left}|${k.right}`, k.value);
    else glyphPairs.set(`${k.left}|${k.right}`, k.value);
  }
  const leftOf = new Map<string, string>();
  const rightOf = new Map<string, string>();
  for (const [cls, members] of Object.entries(p.kerningClasses.left)) for (const m of members) if (!leftOf.has(m)) leftOf.set(m, cls);
  for (const [cls, members] of Object.entries(p.kerningClasses.right)) for (const m of members) if (!rightOf.has(m)) rightOf.set(m, cls);
  return (a: string, b: string): number =>
    glyphPairs.get(`${a}|${b}`) ?? classPairs.get(`${leftOf.get(a)}|${rightOf.get(b)}`) ?? 0;
}

// --- a small independent GPOS reader ---------------------------------------

function coverageIndex(v: DataView, at: number, g: number): number {
  const format = v.getUint16(at);
  const count = v.getUint16(at + 2);
  if (format === 1) {
    for (let i = 0; i < count; i++) if (v.getUint16(at + 4 + i * 2) === g) return i;
    return -1;
  }
  assert.equal(format, 2);
  for (let i = 0; i < count; i++) {
    const r = at + 4 + i * 6;
    const start = v.getUint16(r);
    if (g >= start && g <= v.getUint16(r + 2)) return v.getUint16(r + 4) + g - start;
  }
  return -1;
}

function classOf(v: DataView, at: number, g: number): number {
  const format = v.getUint16(at);
  if (format === 1) {
    const start = v.getUint16(at + 2);
    const count = v.getUint16(at + 4);
    return g >= start && g < start + count ? v.getUint16(at + 6 + (g - start) * 2) : 0;
  }
  assert.equal(format, 2);
  const count = v.getUint16(at + 2);
  for (let i = 0; i < count; i++) {
    const r = at + 4 + i * 6;
    if (g >= v.getUint16(r) && g <= v.getUint16(r + 2)) return v.getUint16(r + 4);
  }
  return 0;
}

/** Subtables of every lookup, with Extension subtables resolved. */
function lookupSubtables(v: DataView): { type: number; extension: boolean; subtables: number[] }[] {
  const list = v.getUint16(8);
  const count = v.getUint16(list);
  const out = [];
  for (let i = 0; i < count; i++) {
    const lk = list + v.getUint16(list + 2 + i * 2);
    const lookupType = v.getUint16(lk);
    const extension = lookupType === 9 || lookupType === 7;
    let type = lookupType;
    const n = v.getUint16(lk + 4);
    const subtables: number[] = [];
    for (let j = 0; j < n; j++) {
      let st = lk + v.getUint16(lk + 6 + j * 2);
      if (extension) {
        assert.equal(v.getUint16(st), 1);
        type = v.getUint16(st + 2);
        st += v.getUint32(st + 4);
        assert.ok(st < v.byteLength);
      }
      subtables.push(st);
    }
    out.push({ type, extension, subtables });
  }
  return out;
}

/** X advance adjustment for a glyph pair, applying PairPos subtables in order. */
function readKern(v: DataView, pairPos: number[], g1: number, g2: number): number {
  for (const st of pairPos) {
    const format = v.getUint16(st);
    assert.equal(v.getUint16(st + 4), 4); // valueFormat1 X_ADVANCE
    assert.equal(v.getUint16(st + 6), 0);
    const index = coverageIndex(v, st + v.getUint16(st + 2), g1);
    if (index < 0) continue;
    if (format === 1) {
      const set = st + v.getUint16(st + 10 + index * 2);
      const n = v.getUint16(set);
      for (let i = 0; i < n; i++) if (v.getUint16(set + 2 + i * 4) === g2) return v.getInt16(set + 4 + i * 4);
      continue; // not in this subtable: the next one is tried
    }
    assert.equal(format, 2);
    const c1 = classOf(v, st + v.getUint16(st + 8), g1);
    const c2 = classOf(v, st + v.getUint16(st + 10), g2);
    const class2Count = v.getUint16(st + 14);
    return v.getInt16(st + 16 + (c1 * class2Count + c2) * 2);
  }
  return 0;
}

/** Ligature substitution in order of subtables: the ligature for `seq`, or -1. */
function readLigature(v: DataView, subtables: number[], seq: number[]): number {
  for (const st of subtables) {
    assert.equal(v.getUint16(st), 1);
    const index = coverageIndex(v, st + v.getUint16(st + 2), seq[0]);
    if (index < 0) continue;
    const set = st + v.getUint16(st + 6 + index * 2);
    const n = v.getUint16(set);
    for (let i = 0; i < n; i++) {
      const lig = set + v.getUint16(set + 2 + i * 2);
      const count = v.getUint16(lig + 2);
      if (count !== seq.length) continue;
      let match = true;
      for (let c = 1; c < count; c++) if (v.getUint16(lig + 4 + (c - 1) * 2) !== seq[c]) match = false;
      if (match) return v.getUint16(lig);
    }
  }
  return -1;
}

/** 12,000 ligatures (about 100 KB) and 5 class-to-class single substitution features. */
function bigFea(): { fea: string; ligatures: [number, number, number][] } {
  const lines = ["languagesystem DFLT dflt;", "languagesystem latn dflt;"];
  const ligatures: [number, number, number][] = [];
  lines.push("feature liga {");
  for (let a = 0; a < GLYPHS; a++) {
    for (let k = 0; k < 20; k++) {
      const b = (a + k + 1) % GLYPHS;
      const out = (a * 7 + k) % GLYPHS;
      ligatures.push([a, b, out]);
      lines.push(`  sub ${name(a)} ${name(b)} by ${name(out)};`);
    }
  }
  lines.push("} liga;");
  const all = Array.from({ length: GLYPHS }, (_, i) => name(i));
  for (let f = 1; f <= 5; f++) {
    const tag = `ss${String(f).padStart(2, "0")}`;
    const shifted = all.map((_, i) => name((i + f) % GLYPHS));
    lines.push(`feature ${tag} {`, `  sub [${all.join(" ")}] by [${shifted.join(" ")}];`, `} ${tag};`);
  }
  return { fea: lines.join("\n"), ligatures };
}

describe("large layout tables", () => {
  it("splitBySize keeps groups within the limit and order unchanged", () => {
    const items = Array.from({ length: 100 }, (_, i) => i);
    const groups = splitBySize(items, (i) => 10 + (i % 7), 4, 200);
    assert.deepEqual(groups.flat(), items);
    for (const g of groups) assert.ok(4 + g.reduce((n, i) => n + 10 + (i % 7), 0) <= 200 || g.length === 1);
    assert.deepEqual(splitBySize([500], () => 500, 0, 100), [[500]]);
    assert.throws(() => u16(65536, "x"), /does not fit/);
    assert.throws(() => u16(-1, "x"), /does not fit/);
    assert.equal(u16(65535, "x"), 65535);
  });

  it("uses Extension lookups only when plain offsets do not fit", () => {
    const small = assembleLayoutTable(new Uint8Array(8), new Uint8Array(4), [{ type: 2, flag: 0, subtables: [new Uint8Array(100)] }], 9);
    const v1 = new DataView(small.buffer, small.byteOffset, small.byteLength);
    assert.equal(lookupSubtables(v1)[0].extension, false);

    const big = assembleLayoutTable(
      new Uint8Array(8),
      new Uint8Array(4),
      [
        {
          type: 2,
          flag: 0,
          subtables: [new Uint8Array(40000).fill(1), new Uint8Array(40000).fill(2), new Uint8Array(40000).fill(3)],
        },
      ],
      9
    );
    const v2 = new DataView(big.buffer, big.byteOffset, big.byteLength);
    const [lk] = lookupSubtables(v2);
    assert.equal(lk.extension, true);
    assert.equal(lk.type, 2);
    assert.equal(big[lk.subtables[0]], 1);
    assert.equal(big[lk.subtables[1]], 2);
    assert.equal(big[lk.subtables[2]], 3);
    assert.equal(big[lk.subtables[1] - 1], 1);
    assert.equal(big.length, 10 + 8 + 4 + 2 + 2 + 6 + 3 * 10 + 120000);
  });

  it("writes a lookup's mark filtering set after its subtable offsets, plain or as Extension", () => {
    for (const size of [100, 40000]) {
      const table = assembleLayoutTable(
        new Uint8Array(8),
        new Uint8Array(4),
        [
          { type: 2, flag: 0x18, markFilteringSet: 7, subtables: [new Uint8Array(size).fill(1), new Uint8Array(size).fill(2)] },
          { type: 2, flag: 0, subtables: [new Uint8Array(size).fill(3)] },
        ],
        9
      );
      const v = new DataView(table.buffer, table.byteOffset, table.byteLength);
      const lookups = lookupSubtables(v);
      assert.equal(lookups[0].extension, size > 100);
      assert.deepEqual(lookups.flatMap((lk) => lk.subtables.map((st) => table[st])), [1, 2, 3]);
      const list = v.getUint16(8);
      const first = list + v.getUint16(list + 2);
      assert.equal(v.getUint16(first + 2), 0x18);
      assert.equal(v.getUint16(first + 6 + 2 * 2), 7);
    }
  });

  it("kerns 20,000 glyph pairs and a 200 x 200 class matrix exactly as defined", () => {
    const p = bigProject();
    const { bytes, report } = compileTTF(p);
    assert.deepEqual(report.warnings, []);
    const gpos = readSfntTables(bytes).tables.find((t) => t.tag === "GPOS")!.data;
    assert.ok(gpos.length > 0x10000, `GPOS is ${gpos.length} bytes`);
    const v = new DataView(gpos.buffer, gpos.byteOffset, gpos.byteLength);
    const lookups = lookupSubtables(v);
    const kern = lookups.find((l) => l.type === 2)!;
    assert.equal(kern.extension, true);
    assert.ok(kern.subtables.length >= 4, `${kern.subtables.length} PairPos subtables`);

    const expected = expectedKern(p);
    const gid = glyphIds(p);
    const r = rng(99);
    for (let i = 0; i < 5000; i++) {
      const a = Math.floor(r() * GLYPHS);
      const b = Math.floor(r() * GLYPHS);
      assert.equal(readKern(v, kern.subtables, gid[a], gid[b]), expected(name(a), name(b)), `${name(a)} ${name(b)}`);
    }
    for (const k of p.kerning.slice(-200)) {
      const a = Number(k.left.slice(1));
      const b = Number(k.right.slice(1));
      assert.equal(readKern(v, kern.subtables, gid[a], gid[b]), k.value);
    }
  });

  it("splits 12,000 ligatures across subtables behind Extension lookups", () => {
    const p = bigProject();
    p.kerning = [];
    const { fea, ligatures } = bigFea();
    const { bytes, report } = compileTTF(p, { features: fea });
    assert.deepEqual(report.unsupportedFeatures, []);
    assert.deepEqual(report.warnings, []);
    assert.equal(report.substitutionLookups, 6);
    const gsub = readSfntTables(bytes).tables.find((t) => t.tag === "GSUB")!.data;
    assert.ok(gsub.length > 0x10000, `GSUB is ${gsub.length} bytes`);
    const v = new DataView(gsub.buffer, gsub.byteOffset, gsub.byteLength);
    const lookups = lookupSubtables(v);
    assert.ok(lookups.every((l) => l.extension));
    const liga = lookups.find((l) => l.type === 4)!;
    assert.ok(liga.subtables.length >= 2, `${liga.subtables.length} ligature subtables`);
    const gid = glyphIds(p);
    for (const [a, b, out] of ligatures) assert.equal(readLigature(v, liga.subtables, [gid[a], gid[b]]), gid[out]);
    assert.equal(readLigature(v, liga.subtables, [gid[0], gid[0]]), -1);
  });

  it("matches fontTools feaLib's substitutions for the large feature file", needsFontTools, () => {
    const p = bigProject();
    p.kerning = [];
    const { fea } = bigFea();
    const dir = mkdtempSync(join(tmpdir(), "ductus-layout-"));
    try {
      writeFileSync(join(dir, "a.ttf"), compileTTF(p, { features: fea }).bytes);
      writeFileSync(join(dir, "a.fea"), fea);
      const script = `
import sys, os
from fontTools.ttLib import TTFont
from fontTools.feaLib.builder import addOpenTypeFeaturesFromString
d = sys.argv[1]
ours = TTFont(os.path.join(d, "a.ttf"))
theirs = TTFont(os.path.join(d, "a.ttf"))
del theirs["GSUB"]
addOpenTypeFeaturesFromString(theirs, open(os.path.join(d, "a.fea")).read(), tables=["GSUB"])

def rules(font):
    gsub = font["GSUB"].table
    out = {}
    for rec in gsub.FeatureList.FeatureRecord:
        for li in rec.Feature.LookupListIndex:
            lookup = gsub.LookupList.Lookup[li]
            for st in lookup.SubTable:
                kind = lookup.LookupType
                if kind == 7:
                    kind, st = st.ExtensionLookupType, st.ExtSubTable
                if kind == 1:
                    for k, v in st.mapping.items():
                        out.setdefault((rec.FeatureTag, li, k), v)
                elif kind == 4:
                    for first, ligs in st.ligatures.items():
                        for lig in ligs:
                            out.setdefault((rec.FeatureTag, li, first) + tuple(lig.Component), lig.LigGlyph)
    return out

def systems(font):
    gsub = font["GSUB"].table
    res = set()
    for sr in gsub.ScriptList.ScriptRecord:
        langs = [("dflt", sr.Script.DefaultLangSys)] + [(l.LangSysTag, l.LangSys) for l in sr.Script.LangSysRecord]
        for tag, ls in langs:
            feats = tuple(sorted((gsub.FeatureList.FeatureRecord[i].FeatureTag, tuple(gsub.FeatureList.FeatureRecord[i].Feature.LookupListIndex)) for i in ls.FeatureIndex))
            res.add((sr.ScriptTag, tag, feats))
    return res

a, b = rules(ours), rules(theirs)
assert len(a) == 12000 + 5 * 600, len(a)
assert a == b, len(set(a.items()) ^ set(b.items()))
assert systems(ours) == systems(theirs)
print("GSUB_OK")
`;
      const out = execFileSync("python3", ["-c", script, dir], { encoding: "utf8", maxBuffer: 1 << 24 });
      assert.match(out, /GSUB_OK/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("is read by fontTools and shaped by HarfBuzz with the same kerning", needsFontTools, () => {
    const p = bigProject();
    const expected = expectedKern(p);
    const r = rng(5);
    const samples: [number, number, number][] = [];
    for (let i = 0; i < 400; i++) {
      const a = Math.floor(r() * GLYPHS);
      const b = Math.floor(r() * GLYPHS);
      samples.push([0xe000 + a, 0xe000 + b, 600 + expected(name(a), name(b))]);
    }
    // Pairs that only the glyph-pair subtables define, and pairs from the class matrix.
    for (const k of p.kerning.slice(-100)) {
      const a = Number(k.left.slice(1));
      const b = Number(k.right.slice(1));
      samples.push([0xe000 + a, 0xe000 + b, 600 + k.value]);
    }
    const dir = mkdtempSync(join(tmpdir(), "ductus-layout-"));
    try {
      writeFileSync(join(dir, "a.ttf"), compileTTF(p).bytes);
      writeFileSync(join(dir, "a.otf"), compileOTF(p).bytes);
      writeFileSync(join(dir, "samples.json"), JSON.stringify(samples));
      const script = `
import sys, json, os
from fontTools.ttLib import TTFont
d = sys.argv[1]
samples = json.load(open(os.path.join(d, "samples.json")))
for f in ("a.ttf", "a.otf"):
    font = TTFont(os.path.join(d, f))
    gpos = font["GPOS"].table
    for lookup in gpos.LookupList.Lookup:
        for st in lookup.SubTable:
            pass
    try:
        import uharfbuzz as hb
    except ImportError:
        continue
    blob = hb.Blob.from_file_path(os.path.join(d, f))
    hbfont = hb.Font(hb.Face(blob))
    for a, b, advance in samples:
        buf = hb.Buffer()
        buf.add_str(chr(a) + chr(b))
        buf.guess_segment_properties()
        hb.shape(hbfont, buf, {"kern": True})
        got = buf.glyph_positions[0].x_advance
        assert got == advance, (f, hex(a), hex(b), got, advance)
print("LAYOUT_OK")
`;
      const out = execFileSync("python3", ["-c", script, dir], { encoding: "utf8" });
      assert.match(out, /LAYOUT_OK/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
