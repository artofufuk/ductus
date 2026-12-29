import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brotliCompressSync, brotliDecompressSync } from "node:zlib";
import { compileOTF, compileTTF, encodeWoff2, readFont, readSfntTables, validateFont } from "../index.js";
import { rebuildWoff2 } from "../read/woff2.js";
import { FEA, needsWoff2Reader, sampleProject } from "./helpers.js";

describe("WOFF2", () => {
  const brotli = (d: Uint8Array) => brotliCompressSync(d);

  it("stores every table losslessly with null transforms", () => {
    const { bytes } = compileTTF(sampleProject(), { features: FEA });
    const woff2 = encodeWoff2(bytes, brotli, { transformGlyf: false });
    const view = new DataView(woff2.buffer, woff2.byteOffset, woff2.byteLength);
    assert.equal(view.getUint32(0), 0x774f4632); // 'wOF2'
    assert.equal(view.getUint32(4), 0x00010000);
    assert.equal(view.getUint32(8), woff2.length);
    assert.equal(woff2.length % 4, 0);
    const numTables = view.getUint16(12);
    const sfnt = readSfntTables(bytes).tables.sort((a, b) => (a.tag < b.tag ? -1 : 1));
    assert.equal(numTables, sfnt.length);

    // Walk the directory and decompress the stream.
    let at = 48;
    const lengths: number[] = [];
    for (let i = 0; i < numTables; i++) {
      const flags = woff2[at++];
      if ((flags & 0x3f) === 63) at += 4;
      if (sfnt[i].tag === "glyf" || sfnt[i].tag === "loca") assert.equal(flags >> 6, 3);
      else assert.equal(flags >> 6, 0);
      let v = 0;
      for (;;) {
        const b = woff2[at++];
        v = v * 128 + (b & 0x7f);
        if (!(b & 0x80)) break;
      }
      lengths.push(v);
    }
    const compressedLength = view.getUint32(20);
    const stream = brotliDecompressSync(woff2.subarray(at, at + compressedLength));
    let offset = 0;
    for (let i = 0; i < numTables; i++) {
      assert.equal(lengths[i], sfnt[i].data.length);
      assert.equal(Buffer.compare(stream.subarray(offset, offset + lengths[i]), Buffer.from(sfnt[i].data)), 0, sfnt[i].tag);
      offset += lengths[i];
    }
    assert.equal(offset, stream.length);
  });

  it("transforms glyf and loca: smaller, with the streams the header announces", () => {
    const { bytes } = compileTTF(sampleProject(), { features: FEA });
    const plain = encodeWoff2(bytes, brotli, { transformGlyf: false });
    const woff2 = encodeWoff2(bytes, brotli);
    assert.ok(woff2.length < plain.length, `${woff2.length} >= ${plain.length}`);
    const view = new DataView(woff2.buffer, woff2.byteOffset, woff2.byteLength);
    const sfnt = readSfntTables(bytes).tables.sort((a, b) => (a.tag < b.tag ? -1 : 1));
    let at = 48;
    const entries: { tag: string; orig: number; length: number }[] = [];
    const base128 = () => {
      let v = 0;
      for (;;) {
        const b = woff2[at++];
        v = v * 128 + (b & 0x7f);
        if (!(b & 0x80)) return v;
      }
    };
    for (const t of sfnt) {
      const flags = woff2[at++];
      const transformed = t.tag === "glyf" || t.tag === "loca" ? flags >> 6 === 0 : flags >> 6 !== 0;
      const orig = base128();
      entries.push({ tag: t.tag, orig, length: transformed ? base128() : orig });
    }
    const glyf = entries.find((e) => e.tag === "glyf")!;
    const loca = entries.find((e) => e.tag === "loca")!;
    assert.equal(loca.length, 0);
    assert.ok(glyf.length < glyf.orig);
    const stream = brotliDecompressSync(woff2.subarray(at, at + view.getUint32(20)));
    let offset = 0;
    for (const e of entries) {
      if (e.tag === "glyf") break;
      offset += e.length;
    }
    const g = new DataView(stream.buffer, stream.byteOffset + offset, glyf.length);
    const numGlyphs = g.getUint16(4);
    const maxp = readSfntTables(bytes).tables.find((t) => t.tag === "maxp")!.data;
    assert.equal(numGlyphs, (maxp[4] << 8) | maxp[5]);
    let total = 36;
    for (let i = 0; i < 7; i++) total += g.getUint32(8 + i * 4);
    assert.equal(total, glyf.length);
    assert.equal(g.getUint32(8), numGlyphs * 2); // one int16 contour count per glyph
  });

  it("decodes with fontTools to the same tables and outlines", needsWoff2Reader, () => {
    const { bytes } = compileTTF(sampleProject(), { features: FEA });
    const dir = mkdtempSync(join(tmpdir(), "ductus-woff2-"));
    try {
      writeFileSync(join(dir, "a.ttf"), bytes);
      writeFileSync(join(dir, "a.woff2"), encodeWoff2(bytes, brotli));
      const script = `
import sys
from fontTools.ttLib import TTFont
ttf = TTFont(sys.argv[1])
woff2 = TTFont(sys.argv[2])
assert woff2.flavor == "woff2"
assert sorted(woff2.keys()) == sorted(ttf.keys())
for tag in ttf.reader.keys():
    if tag not in ("glyf", "loca", "head"):
        assert woff2.reader[tag] == ttf.reader[tag], tag
assert woff2["head"].flags == ttf["head"].flags | (1 << 11)
glyf_a, glyf_b = ttf["glyf"], woff2["glyf"]
for name in ttf.getGlyphOrder():
    a, b = glyf_a[name], glyf_b[name]
    a.expand(glyf_a)
    b.expand(glyf_b)
    assert a.numberOfContours == b.numberOfContours, name
    if a.numberOfContours == 0:
        continue
    assert (a.xMin, a.yMin, a.xMax, a.yMax) == (b.xMin, b.yMin, b.xMax, b.yMax), name
    if a.isComposite():
        assert [(c.glyphName, c.x, c.y) for c in a.components] == [(c.glyphName, c.x, c.y) for c in b.components], name
    else:
        assert list(a.coordinates) == list(b.coordinates), name
        assert list(a.endPtsOfContours) == list(b.endPtsOfContours), name
        assert [f & 1 for f in a.flags] == [f & 1 for f in b.flags], name
print("WOFF2_OK")
`;
      const out = execFileSync("python3", ["-c", script, join(dir, "a.ttf"), join(dir, "a.woff2")], {
        encoding: "utf8",
      });
      assert.match(out, /WOFF2_OK/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("transforms hmtx and round-trips byte-identically, falling back when an lsb differs from xMin", () => {
    const { bytes } = compileTTF(sampleProject(), { features: FEA });
    const origTables = readSfntTables(bytes).tables;
    const origHmtx = origTables.find((t) => t.tag === "hmtx")!.data;
    const origHhea = origTables.find((t) => t.tag === "hhea")!.data;
    const longCount = new DataView(origHhea.buffer, origHhea.byteOffset, origHhea.byteLength).getUint16(34);
    assert.equal(longCount, 3);
    assert.equal(origHmtx.length, 3 * 4 + 13 * 2);

    const woff2 = encodeWoff2(bytes, brotli);
    const rebuilt = rebuildWoff2(woff2, (d) => new Uint8Array(brotliDecompressSync(d)));
    assert.deepEqual(rebuilt.get("hmtx"), origHmtx);

    const hmtxEntry = (encoded: Uint8Array) => {
      const sorted = [...origTables].sort((a, b) => (a.tag < b.tag ? -1 : 1));
      let at = 48;
      const base128 = () => {
        let v = 0;
        for (;;) {
          const b = encoded[at++];
          v = v * 128 + (b & 0x7f);
          if (!(b & 0x80)) return v;
        }
      };
      for (const t of sorted) {
        const flags = encoded[at++];
        const version = flags >> 6;
        const orig = base128();
        const isTransformed = t.tag === "glyf" || t.tag === "loca" ? version === 0 : version !== 0;
        const stored = isTransformed ? base128() : orig;
        if (t.tag === "hmtx") return { version, stored };
      }
      return { version: -1, stored: -1 };
    };

    const full = hmtxEntry(woff2);
    assert.equal(full.version, 1);
    assert.ok(full.stored < origHmtx.length, `${full.stored} >= ${origHmtx.length}`);

    // Perturb one proportional LSB so only the monospaced LSB tail stays omitted (partial transform).
    const partial = bytes.slice();
    const hmtxTable = origTables.find((t) => t.tag === "hmtx")!;
    const hmtxAt = hmtxTable.data.byteOffset - bytes.byteOffset;
    const partialView = new DataView(partial.buffer, partial.byteOffset + hmtxAt, hmtxTable.data.length);
    partialView.setInt16(6, partialView.getInt16(6) + 17);
    const partialWoff2 = encodeWoff2(partial, brotli);
    assert.equal(hmtxEntry(partialWoff2).version, 1);
    const partialRebuilt = rebuildWoff2(partialWoff2, (d) => new Uint8Array(brotliDecompressSync(d)));
    assert.deepEqual(partialRebuilt.get("hmtx"), partial.subarray(hmtxAt, hmtxAt + origHmtx.length));

    // Perturb a monospaced tail LSB too; fallback must keep hmtx untransformed.
    const both = partial.slice();
    const bothView = new DataView(both.buffer, both.byteOffset + hmtxAt, hmtxTable.data.length);
    bothView.setInt16(longCount * 4, bothView.getInt16(longCount * 4) + 19);
    const fallbackWoff2 = encodeWoff2(both, brotli);
    assert.equal(hmtxEntry(fallbackWoff2).version, 0);
    const fallbackRebuilt = rebuildWoff2(fallbackWoff2, (d) => new Uint8Array(brotliDecompressSync(d)));
    assert.deepEqual(fallbackRebuilt.get("hmtx"), both.subarray(hmtxAt, hmtxAt + origHmtx.length));
  });

  it("compacts trailing identical advance widths for monospace fonts across TTF, OTF and WOFF2", () => {
    const base = sampleProject();
    const glyphs = Object.fromEntries(
      Object.entries(base.glyphs).map(([name, g]) => [name, { ...g, advanceWidth: 600 }])
    );
    glyphs[".notdef"] = {
      name: ".notdef",
      unicode: null,
      status: "approved",
      advanceWidth: 600,
      contours: [],
      anchors: [],
      components: [],
    };
    glyphs["space"] = {
      name: "space",
      unicode: 0x20,
      status: "approved",
      advanceWidth: 600,
      contours: [],
      anchors: [],
      components: [],
    };
    const mono = { ...base, glyphs };

    for (const [label, result] of [
      ["ttf", compileTTF(mono)],
      ["otf", compileOTF(mono)],
    ] as const) {
      assert.deepEqual(validateFont(result.bytes).errors, [], label);
      const { tables } = readSfntTables(result.bytes);
      const hhea = tables.find((t) => t.tag === "hhea")!.data;
      const hmtx = tables.find((t) => t.tag === "hmtx")!.data;
      const maxp = tables.find((t) => t.tag === "maxp")!.data;
      const longCount = new DataView(hhea.buffer, hhea.byteOffset, hhea.byteLength).getUint16(34);
      const numGlyphs = new DataView(maxp.buffer, maxp.byteOffset, maxp.byteLength).getUint16(4);
      assert.equal(longCount, 1, label);
      assert.equal(hmtx.length, 4 + (numGlyphs - 1) * 2, label);

      const roundTripped = readFont(result.bytes).project;
      for (const glyph of Object.values(roundTripped.glyphs)) {
        assert.equal(glyph.advanceWidth, 600, `${label}: ${glyph.name}`);
      }

      if (label === "ttf") {
        const woff2 = encodeWoff2(result.bytes, brotli);
        const rebuilt = rebuildWoff2(woff2, (d) => new Uint8Array(brotliDecompressSync(d)));
        assert.deepEqual(rebuilt.get("hmtx"), hmtx);
      }
    }
  });

  it("rejects input that is not an sfnt", () => {
    assert.throws(() => encodeWoff2(new Uint8Array(8), brotli), /sfnt/);
    assert.throws(() => encodeWoff2(Uint8Array.of(0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1, 2, 3, 4, 0, 0, 0, 0, 0, 0, 0, 99, 0, 0, 0, 4), brotli), /outside/);
  });
});
