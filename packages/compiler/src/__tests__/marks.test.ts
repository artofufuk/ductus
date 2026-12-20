// Mark attachment from anchors: mark (MarkBasePos) and mkmk (MarkMarkPos).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { GlyphAnchor } from "@ductus/shared";
import { compileOTF, compileTTF, readSfntTables } from "../index.js";
import { glyph, needsFontTools, project, rect } from "./helpers.js";

const anchor = (name: string, x: number, y: number): GlyphAnchor => ({ name, x, y });

function markProject() {
  const p = project([
    glyph(".notdef", null, [rect(50, 0, 450, 700)]),
    glyph("a", 0x61, [rect(50, 0, 450, 500)], { anchors: [anchor("top", 250, 520), anchor("bottom", 250, 0)] }),
    glyph("o", 0x6f, [rect(40, 0, 460, 500)], { anchors: [anchor("top", 260, 530)] }),
    glyph("acutecomb", 0x301, [rect(-100, 550, 50, 700)], {
      advanceWidth: 0,
      anchors: [anchor("_top", -20, 540), anchor("top", -10, 720)],
    }),
    glyph("gravecomb", 0x300, [rect(-120, 560, 30, 700)], {
      advanceWidth: 0,
      anchors: [anchor("_top", -40, 550), anchor("top", -30, 730)],
    }),
    glyph("dotbelowcomb", 0x323, [rect(-60, -150, 20, -60)], { advanceWidth: 0, anchors: [anchor("_bottom", -20, -10)] }),
  ]);
  p.kerning = [{ left: "a", right: "o", value: -20 }];
  return p;
}

function lookupTypes(font: Uint8Array): number[] {
  const gpos = readSfntTables(font).tables.find((t) => t.tag === "GPOS")!.data;
  const v = new DataView(gpos.buffer, gpos.byteOffset, gpos.byteLength);
  const list = v.getUint16(8);
  return Array.from({ length: v.getUint16(list) }, (_, i) => v.getUint16(list + v.getUint16(list + 2 + i * 2)));
}

describe("mark attachment", () => {
  it("builds kern, mark and mkmk lookups, and mkmk follows includeMarkToMark", () => {
    const p = markProject();
    assert.deepEqual(lookupTypes(compileTTF(p).bytes), [2, 4, 6]);
    assert.deepEqual(lookupTypes(compileOTF(p).bytes), [2, 4, 6]);
    assert.deepEqual(lookupTypes(compileTTF(p, { includeMarkToMark: false }).bytes), [2, 4]);
    assert.deepEqual(lookupTypes(compileTTF(p, { includeMarks: false }).bytes), [2]);
    assert.deepEqual(lookupTypes(compileTTF(p, { includeMarks: false, includeMarkToMark: true }).bytes), [2, 6]);
  });

  it("stacks marks where the anchors say, as HarfBuzz shapes it", needsFontTools, () => {
    const dir = mkdtempSync(join(tmpdir(), "ductus-marks-"));
    try {
      writeFileSync(join(dir, "a.ttf"), compileTTF(markProject()).bytes);
      writeFileSync(join(dir, "a.otf"), compileOTF(markProject()).bytes);
      const script = `
import sys, os
from fontTools.ttLib import TTFont
d = sys.argv[1]
for f in ("a.ttf", "a.otf"):
    font = TTFont(os.path.join(d, f))
    gdef = font["GDEF"].table.GlyphClassDef.classDefs
    assert gdef["acutecomb"] == 3 and gdef["a"] == 1, gdef
    kinds = [l.LookupType for l in font["GPOS"].table.LookupList.Lookup]
    assert kinds == [2, 4, 6], kinds
    try:
        import uharfbuzz as hb
    except ImportError:
        continue
    face = hb.Face(hb.Blob.from_file_path(os.path.join(d, f)))
    hbfont = hb.Font(face)
    def shape(text):
        buf = hb.Buffer()
        buf.add_str(text)
        buf.guess_segment_properties()
        hb.shape(hbfont, buf)
        return [(p.x_offset, p.y_offset) for p in buf.glyph_positions]
    # a: top (250, 520); acute: _top (-20, 540), top (-10, 720); grave: _top (-40, 550)
    pos = shape("a\\u0301\\u0300")
    acute = (250 - (-20) - 600, 520 - 540)  # minus a's advance: the mark follows the base
    assert pos[1] == acute, pos
    assert pos[2] == (acute[0] + (-10) - (-40), acute[1] + 720 - 550), pos
    # o: top (260, 530); the grave goes straight on the base
    pos = shape("o\\u0300")
    assert pos[1] == (260 - (-40) - 600, 530 - 550), pos
    # bottom class on a, independent of top
    pos = shape("a\\u0323")
    assert pos[1] == (250 - (-20) - 600, 0 - (-10)), pos
print("MARKS_OK")
`;
      const out = execFileSync("python3", ["-c", script, dir], { encoding: "utf8" });
      assert.match(out, /MARKS_OK/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
