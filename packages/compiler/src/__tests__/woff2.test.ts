import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brotliCompressSync, brotliDecompressSync } from "node:zlib";
import { compileTTF, encodeWoff2, readSfntTables } from "../index.js";
import { FEA, needsFontTools, sampleProject } from "./helpers.js";

describe("WOFF2", () => {
  const brotli = (d: Uint8Array) => brotliCompressSync(d);

  it("stores every table losslessly with null transforms", () => {
    const { bytes } = compileTTF(sampleProject(), { features: FEA });
    const woff2 = encodeWoff2(bytes, brotli);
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

  it("decodes with fontTools to the same tables", needsFontTools, () => {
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
    assert woff2.reader[tag] == ttf.reader[tag], tag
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

  it("rejects input that is not an sfnt", () => {
    assert.throws(() => encodeWoff2(new Uint8Array(8), brotli), /sfnt/);
    assert.throws(() => encodeWoff2(Uint8Array.of(0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1, 2, 3, 4, 0, 0, 0, 0, 0, 0, 0, 99, 0, 0, 0, 4), brotli), /outside/);
  });
});
