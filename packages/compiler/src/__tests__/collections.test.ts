// Font collections (TTC, OTC, WOFF2): fast metadata listing, shared tables, and bounds checks.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import zlib from "node:zlib";
import { compileTTF, listFonts, readFont, readSfntTables } from "../index.js";
import { KNOWN_TAGS } from "../woff2/tags.js";
import { glyph, project, rect } from "./helpers.js";

const brotliDecompress = (data: Uint8Array, maxOutputLength?: number) =>
  new Uint8Array(zlib.brotliDecompressSync(data, maxOutputLength !== undefined ? { maxOutputLength } : undefined));

const pad4 = (n: number) => (n + 3) & ~3;

function encodeBase128(value: number): number[] {
  const bytes: number[] = [];
  let v = value >>> 0;
  bytes.unshift(v & 0x7f);
  v >>>= 7;
  while (v > 0) {
    bytes.unshift((v & 0x7f) | 0x80);
    v >>>= 7;
  }
  return bytes;
}

function encodeU255(value: number): number[] {
  if (value < 253) return [value];
  if (value < 506) return [255, value - 253];
  if (value < 762) return [254, value - 506];
  return [253, (value >> 8) & 0xff, value & 0xff];
}

function tagBytes(tag: string): number[] {
  return [tag.charCodeAt(0), tag.charCodeAt(1), tag.charCodeAt(2), tag.charCodeAt(3)];
}

function u16Bytes(v: number): number[] {
  return [(v >> 8) & 0xff, v & 0xff];
}

function u32Bytes(v: number): number[] {
  return [(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff];
}

function tableMap(sfnt: Uint8Array): Map<string, Uint8Array> {
  return new Map(readSfntTables(sfnt).tables.map(({ tag, data }) => [tag, data]));
}

/** Builds a TrueType Collection (.ttc) where identical Uint8Array table references are stored once. */
function buildTtc(fontTablesList: Map<string, Uint8Array>[], extraTrailingBytes = 0): Uint8Array {
  const numFonts = fontTablesList.length;
  const headerSize = 12 + numFonts * 4;
  let cursor = headerSize;
  const fontOffsets: number[] = [];
  for (const tables of fontTablesList) {
    fontOffsets.push(cursor);
    cursor += 12 + tables.size * 16;
  }
  const uniqueTables = new Map<Uint8Array, number>();
  const dataChunks: Uint8Array[] = [];
  for (const tables of fontTablesList) {
    for (const data of tables.values()) {
      if (uniqueTables.has(data)) continue;
      uniqueTables.set(data, cursor);
      const paddedLen = pad4(data.length);
      const chunk = new Uint8Array(paddedLen);
      chunk.set(data);
      dataChunks.push(chunk);
      cursor += paddedLen;
    }
  }
  const totalSize = cursor + extraTrailingBytes;
  const out = new Uint8Array(totalSize);
  const view = new DataView(out.buffer);
  // ttcf header v1.0
  out.set([0x74, 0x74, 0x63, 0x66], 0);
  view.setUint32(4, 0x00010000);
  view.setUint32(8, numFonts);
  for (let i = 0; i < numFonts; i++) {
    view.setUint32(12 + i * 4, fontOffsets[i]);
    const tables = fontTablesList[i];
    const dir = fontOffsets[i];
    view.setUint32(dir, 0x00010000);
    view.setUint16(dir + 4, tables.size);
    let entry = dir + 12;
    const sorted = [...tables.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    for (const [tag, data] of sorted) {
      out.set(tagBytes(tag), entry);
      view.setUint32(entry + 4, 0);
      view.setUint32(entry + 8, uniqueTables.get(data)!);
      view.setUint32(entry + 12, data.length);
      entry += 16;
    }
  }
  for (const [data, offset] of uniqueTables) {
    out.set(data, offset);
  }
  return out;
}

/** Builds a WOFF2 collection storing untransformed tables (version 3 for glyf/loca, 0 for others), sharing identical table refs. */
function buildWoff2Collection(fontTablesList: Map<string, Uint8Array>[]): Uint8Array {
  const uniqueIndex = new Map<Uint8Array, { index: number; tag: string; data: Uint8Array }>();
  const uniqueList: { tag: string; data: Uint8Array }[] = [];
  const fontTableIndices: number[][] = [];
  for (const tables of fontTablesList) {
    const indices: number[] = [];
    for (const [tag, data] of tables) {
      let existing = uniqueIndex.get(data);
      if (!existing || existing.tag !== tag) {
        const index = uniqueList.length;
        existing = { index, tag, data };
        uniqueIndex.set(data, existing);
        uniqueList.push({ tag, data });
      }
      indices.push(existing.index);
    }
    fontTableIndices.push(indices);
  }

  const rawStreamLen = uniqueList.reduce((sum, item) => sum + item.data.length, 0);
  const rawStream = new Uint8Array(rawStreamLen);
  let offset = 0;
  for (const item of uniqueList) {
    rawStream.set(item.data, offset);
    offset += item.data.length;
  }
  const compressed = new Uint8Array(zlib.brotliCompressSync(rawStream));

  const dirBytes: number[] = [];
  for (const { tag, data } of uniqueList) {
    const known = KNOWN_TAGS.indexOf(tag);
    const version = tag === "glyf" || tag === "loca" ? 3 : 0;
    if (known >= 0) {
      dirBytes.push((version << 6) | known);
    } else {
      dirBytes.push((version << 6) | 63, ...tagBytes(tag));
    }
    dirBytes.push(...encodeBase128(data.length));
  }

  const collectionBytes: number[] = [
    ...u32Bytes(0x00010000),
    ...encodeU255(fontTablesList.length),
  ];
  for (const indices of fontTableIndices) {
    collectionBytes.push(...encodeU255(indices.length), ...u32Bytes(0x00010000));
    for (const idx of indices) collectionBytes.push(...encodeU255(idx));
  }

  const totalLength = 48 + dirBytes.length + collectionBytes.length + compressed.length;
  const header = [
    0x77, 0x4f, 0x46, 0x32, // wOF2
    ...u32Bytes(0x74746366), // flavor = ttcf
    ...u32Bytes(totalLength),
    ...u16Bytes(uniqueList.length),
    ...u16Bytes(0), // reserved
    ...u32Bytes(rawStreamLen),
    ...u32Bytes(compressed.length),
    ...new Array(24).fill(0),
  ];
  const out = new Uint8Array(totalLength);
  out.set(header, 0);
  out.set(dirBytes, 48);
  out.set(collectionBytes, 48 + dirBytes.length);
  out.set(compressed, 48 + dirBytes.length + collectionBytes.length);
  return out;
}

function makeFourFontTables(): Map<string, Uint8Array>[] {
  const baseFont = compileTTF({
    ...project([glyph("A", 0x41, [rect(20, 0, 420, 700)], { advanceWidth: 500 })]),
    familyName: "SharedFam",
    styleName: "Regular",
    weightClass: 400,
  }).bytes;
  const base = tableMap(baseFont);
  const sharedGlyf = base.get("glyf")!;
  const sharedLoca = base.get("loca")!;

  const makeVariant = (familyName: string, styleName: string, weightClass: number, advanceWidth: number) => {
    const sfnt = compileTTF({
      ...project([glyph("A", 0x41, [rect(20, 0, 420, 700)], { advanceWidth })]),
      familyName,
      styleName,
      weightClass,
    }).bytes;
    const map = tableMap(sfnt);
    // Explicitly share exact glyf and loca table byte objects with font #0.
    map.set("glyf", sharedGlyf);
    map.set("loca", sharedLoca);
    return map;
  };

  const independent = tableMap(
    compileTTF({
      ...project([
        glyph("A", 0x41, [rect(40, 0, 600, 700)], { advanceWidth: 720 }),
        glyph("B", 0x42, [rect(40, 0, 500, 700)], { advanceWidth: 640 }),
        glyph("C", 0x43, [rect(40, 0, 480, 700)], { advanceWidth: 600 }),
      ]),
      familyName: "SoloFam",
      styleName: "Black",
      weightClass: 900,
    }).bytes
  );

  return [
    base,
    makeVariant("SharedFam", "Medium", 500, 540),
    makeVariant("SharedFam", "Bold", 700, 580),
    independent,
  ];
}

describe("TTC, OTC, and WOFF2 collections", () => {
  it("lists and opens all four fonts in a TTC where three share glyf/loca and one is independent", () => {
    const tablesList = makeFourFontTables();
    const ttc = buildTtc(tablesList);
    const faces = listFonts(ttc);
    assert.deepEqual(
      faces.map(({ index, family, style, weight, glyphCount, isVariable }) => ({ index, family, style, weight, glyphCount, isVariable })),
      [
        { index: 0, family: "SharedFam", style: "Regular", weight: 400, glyphCount: 3, isVariable: false },
        { index: 1, family: "SharedFam", style: "Medium", weight: 500, glyphCount: 3, isVariable: false },
        { index: 2, family: "SharedFam", style: "Bold", weight: 700, glyphCount: 3, isVariable: false },
        { index: 3, family: "SoloFam", style: "Black", weight: 900, glyphCount: 5, isVariable: false },
      ]
    );

    const omitted = readFont(ttc);
    assert.equal(omitted.project.familyName, "SharedFam");
    assert.equal(omitted.project.styleName, "Regular");
    assert.ok(omitted.warnings.some((w) => w.includes("collection of 4 fonts") && w.includes("SoloFam Black")));

    const expected = [
      { family: "SharedFam", style: "Regular", widthA: 500, count: 3 },
      { family: "SharedFam", style: "Medium", widthA: 540, count: 3 },
      { family: "SharedFam", style: "Bold", widthA: 580, count: 3 },
      { family: "SoloFam", style: "Black", widthA: 720, count: 5 },
    ];
    for (let i = 0; i < expected.length; i++) {
      const opened = readFont(ttc, { fontIndex: i });
      assert.equal(opened.project.familyName, expected[i].family);
      assert.equal(opened.project.styleName, expected[i].style);
      assert.equal(opened.project.glyphs.A.advanceWidth, expected[i].widthA);
      assert.equal(Object.keys(opened.project.glyphs).length, expected[i].count);
    }
  });

  it("lists and opens all four fonts in a WOFF2 collection with shared glyf/loca", () => {
    const tablesList = makeFourFontTables();
    const woff2 = buildWoff2Collection(tablesList);
    const faces = listFonts(woff2, { brotliDecompress });
    assert.equal(faces.length, 4);
    assert.deepEqual(
      faces.map((f) => [f.family, f.style, f.weight, f.glyphCount]),
      [
        ["SharedFam", "Regular", 400, 3],
        ["SharedFam", "Medium", 500, 3],
        ["SharedFam", "Bold", 700, 3],
        ["SoloFam", "Black", 900, 5],
      ]
    );
    const solo = readFont(woff2, { brotliDecompress, fontIndex: 3 });
    assert.equal(solo.project.familyName, "SoloFam");
    assert.equal(solo.project.glyphs.A.advanceWidth, 720);
    assert.equal(Object.keys(solo.project.glyphs).length, 5);
  });

  it("lists fonts in a 100 MB TTC in under 50 ms", () => {
    const tablesList = makeFourFontTables();
    const base = buildTtc(tablesList);
    const pad = Math.max(0, 100 * 1024 * 1024 - base.length);
    const huge = buildTtc(tablesList, pad);
    assert.ok(huge.length >= 100 * 1024 * 1024);
    const start = performance.now();
    const faces = listFonts(huge);
    const elapsed = performance.now() - start;
    assert.equal(faces.length, 4);
    assert.ok(elapsed < 50, `listFonts took ${elapsed.toFixed(1)} ms (limit 50 ms)`);
  });

  it("rejects empty, oversized, out-of-bounds, nested, and truncated collections with font indices", () => {
    const empty = new Uint8Array(16);
    empty.set([0x74, 0x74, 0x63, 0x66], 0);
    new DataView(empty.buffer).setUint32(8, 0);
    assert.throws(() => listFonts(empty), /empty/i);

    const tooMany = new Uint8Array(16);
    tooMany.set([0x74, 0x74, 0x63, 0x66], 0);
    new DataView(tooMany.buffer).setUint32(8, 10000);
    assert.throws(() => listFonts(tooMany), /too many fonts/i);

    const outOfBounds = new Uint8Array(20);
    outOfBounds.set([0x74, 0x74, 0x63, 0x66], 0);
    new DataView(outOfBounds.buffer).setUint32(8, 1);
    new DataView(outOfBounds.buffer).setUint32(12, 9999);
    assert.throws(() => readFont(outOfBounds), /\[font #0\]/);

    const nested = new Uint8Array(40);
    nested.set([0x74, 0x74, 0x63, 0x66], 0);
    const nv = new DataView(nested.buffer);
    nv.setUint32(8, 1);
    nv.setUint32(12, 20);
    nested.set([0x74, 0x74, 0x63, 0x66], 20);
    assert.throws(() => readFont(nested), /nested collection \[font #0\]/i);

    // Build valid 2-font TTC and corrupt font #1's table offset past EOF.
    const [f0, f1] = makeFourFontTables();
    const valid = buildTtc([f0, f1]);
    const corrupted = valid.slice();
    const cv = new DataView(corrupted.buffer);
    const font1Dir = cv.getUint32(16);
    cv.setUint32(font1Dir + 12 + 8, corrupted.length + 50);
    assert.throws(() => readFont(corrupted, { fontIndex: 1 }), /\[font #1\]/);
  });
});
