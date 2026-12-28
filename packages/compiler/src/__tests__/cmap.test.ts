import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { GlyphData } from "@ductus/shared";
import { compileTTF, readSfntTables } from "../index.js";
import { resolveOrderedGlyphs } from "../glyphs/order.js";
import { glyph, needsFontTools, project, rect, rng } from "./helpers.js";

/** A font whose glyphs map `codepoints`, inserted in shuffled order. */
function fontFor(codepoints: number[], seed: number) {
  const r = rng(seed);
  const shuffled = codepoints.slice();
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  const glyphs: GlyphData[] = [glyph(".notdef", null, [rect(50, 0, 450, 700)])];
  for (const cp of shuffled) glyphs.push(glyph(`u${cp.toString(16).toUpperCase()}`, cp, []));
  const p = project(glyphs);
  p.kerning = [];
  const order = resolveOrderedGlyphs(p).map((g) => g.name);
  const expected = new Map(codepoints.map((cp) => [cp, order.indexOf(`u${cp.toString(16).toUpperCase()}`)]));
  return { p, expected };
}

/** cmap subtables by (platform, encoding), read independently of the writer. */
function readCmap(font: Uint8Array) {
  const cmap = readSfntTables(font).tables.find((t) => t.tag === "cmap")!.data;
  const v = new DataView(cmap.buffer, cmap.byteOffset, cmap.byteLength);
  const records = new Map<string, number>();
  for (let i = 0; i < v.getUint16(2); i++) {
    records.set(`${v.getUint16(4 + i * 8)}/${v.getUint16(6 + i * 8)}`, v.getUint32(8 + i * 8));
  }
  const format4 = (at: number, cp: number): number => {
    assert.equal(v.getUint16(at), 4);
    const segCount = v.getUint16(at + 6) / 2;
    const ends = at + 14;
    const starts = ends + segCount * 2 + 2;
    const deltas = starts + segCount * 2;
    const rangeOffsets = deltas + segCount * 2;
    for (let i = 0; i < segCount; i++) {
      if (cp > v.getUint16(ends + i * 2)) continue;
      const start = v.getUint16(starts + i * 2);
      if (cp < start) return 0;
      const delta = v.getUint16(deltas + i * 2);
      const ro = v.getUint16(rangeOffsets + i * 2);
      if (ro === 0) return (cp + delta) & 0xffff;
      const g = v.getUint16(rangeOffsets + i * 2 + ro + (cp - start) * 2);
      return g === 0 ? 0 : (g + delta) & 0xffff;
    }
    return 0;
  };
  const format12 = (at: number, cp: number): number => {
    assert.equal(v.getUint16(at), 12);
    const groups = v.getUint32(at + 12);
    for (let i = 0; i < groups; i++) {
      const g = at + 16 + i * 12;
      const start = v.getUint32(g);
      if (cp >= start && cp <= v.getUint32(g + 4)) return v.getUint32(g + 8) + cp - start;
    }
    return 0;
  };
  const f4 = records.get("3/1")!;
  return {
    records,
    format4Length: v.getUint16(f4 + 2),
    lookup4: (cp: number) => format4(f4, cp),
    lookup12: records.has("3/10") ? (cp: number) => format12(records.get("3/10")!, cp) : null,
  };
}

describe("cmap", () => {
  it("maps 11,172 Hangul syllables drawn in any order through format 4", () => {
    const codepoints = [0x41, 0x42, 0x61, 0xe9, ...Array.from({ length: 11172 }, (_, i) => 0xac00 + i)];
    const { p, expected } = fontFor(codepoints, 3);
    const { bytes, report } = compileTTF(p);
    assert.deepEqual(report.warnings, []);
    const cmap = readCmap(bytes);
    assert.equal(cmap.lookup12, null);
    assert.ok(cmap.format4Length < 0x10000);
    for (const [cp, gid] of expected) assert.equal(cmap.lookup4(cp), gid, cp.toString(16));
    assert.equal(cmap.lookup4(0x43), 0);
    assert.equal(cmap.lookup4(0xd7a4), 0);
  });

  it("rejects UTF-16 surrogates from cmap with warnings", () => {
    const glyphs: GlyphData[] = [
      glyph(".notdef", null, [rect(50, 0, 450, 700)]),
      glyph("A", 0x41, [rect(50, 0, 450, 700)]),
      glyph("lowsurr", 0xd800, []),
      glyph("highsurr", 0xdfff, []),
    ];
    const p = project(glyphs);
    p.kerning = [];
    const { bytes, report } = compileTTF(p);
    assert.equal(report.warnings.filter((w) => /not a Unicode code point/.test(w)).length, 2);
    const cmap = readCmap(bytes);
    assert.ok(cmap.lookup4(0x41) > 0);
    assert.equal(cmap.lookup4(0xd800), 0);
    assert.equal(cmap.lookup4(0xdfff), 0);
  });

  it("keeps format 4 valid and adds format 12 when the BMP does not fit 64 KB", () => {
    const codepoints = Array.from({ length: 9000 }, (_, i) => 0x4e00 + i * 2);
    const { p, expected } = fontFor(codepoints, 4);
    const { bytes, report } = compileTTF(p);
    assert.equal(report.warnings.length, 1);
    assert.match(report.warnings[0], /format 12 lists all/);
    const cmap = readCmap(bytes);
    assert.ok(cmap.lookup12);
    assert.deepEqual([...cmap.records.keys()], ["0/3", "0/4", "3/1", "3/10"]);
    let inFormat4 = 0;
    for (const [cp, gid] of expected) {
      assert.equal(cmap.lookup12!(cp), gid, cp.toString(16));
      const g4 = cmap.lookup4(cp);
      assert.ok(g4 === 0 || g4 === gid, cp.toString(16));
      if (g4 !== 0) inFormat4++;
    }
    assert.ok(inFormat4 > 8000, `${inFormat4} code points in format 4`);
  });

  it("is read by fontTools with every code point mapped", needsFontTools, () => {
    const dir = mkdtempSync(join(tmpdir(), "ductus-cmap-"));
    try {
      const cases = [
        fontFor([0x41, ...Array.from({ length: 11172 }, (_, i) => 0xac00 + i)], 5),
        fontFor(Array.from({ length: 9000 }, (_, i) => 0x4e00 + i * 2), 6),
      ];
      cases.forEach(({ p, expected }, i) => {
        writeFileSync(join(dir, `${i}.ttf`), compileTTF(p).bytes);
        const order = resolveOrderedGlyphs(p).map((g) => g.name);
        writeFileSync(join(dir, `${i}.json`), JSON.stringify([...expected].map(([cp, gid]) => [cp, order[gid]])));
      });
      const script = `
import sys, os, json
from fontTools.ttLib import TTFont
d = sys.argv[1]
for i in range(2):
    font = TTFont(os.path.join(d, f"{i}.ttf"))
    for st in font["cmap"].tables:
        st.cmap  # decompile every subtable
    best = font.getBestCmap()
    want = {cp: name for cp, name in json.load(open(os.path.join(d, f"{i}.json")))}
    want[0x20] = "space"  # synthesized by the compiler
    assert best == want, (i, len(best), len(want))
print("CMAP_OK")
`;
      const out = execFileSync("python3", ["-c", script, dir], { encoding: "utf8" });
      assert.match(out, /CMAP_OK/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
