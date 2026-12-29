/** Kerning that differs between the masters of a variable font. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import type { FontProject } from "@ductus/shared";
import { compileVariableTTF, readFont, readSfntTables } from "../index.js";
import { glyph, needsHarfBuzz, project, rect } from "./helpers.js";

function sample(): FontProject {
  const names: [string, number][] = [["A", 0x41], ["Aacute", 0xc1], ["V", 0x56], ["W", 0x57], ["T", 0x54], ["o", 0x6f]];
  const font = project(names.map(([name, cp]) => glyph(name, cp, [rect(50, 0, 550, 700)], { layers: Object.fromEntries(["m", "b"].map((id) => [id, { advanceWidth: 600, contours: [rect(40, 0, 560, 700)], anchors: [], components: [] }])) })));
  font.axes = [{ tag: "wght", name: "Weight", min: 100, default: 100, max: 900 }];
  font.kerningClasses = { left: { "@MMK_L_A": ["A", "Aacute"] }, right: { "@MMK_R_V": ["V", "W"] } };
  font.kerning = [
    { left: "@MMK_L_A", right: "@MMK_R_V", value: -40 },
    { left: "T", right: "o", value: -60 },
  ];
  font.masters = [
    { id: "t", name: "Thin", location: { wght: 100 }, metrics: font.metrics },
    // Has no kerning of its own, and lies between the others
    { id: "m", name: "Medium", location: { wght: 500 }, metrics: font.metrics },
    {
      id: "b",
      name: "Black",
      location: { wght: 900 },
      metrics: font.metrics,
      kerning: [
        { left: "@MMK_L_A", right: "@MMK_R_V", value: -100 },
        { left: "A", right: "W", value: -20, exception: true },
        { left: "T", right: "o", value: -60 },
        { left: "o", right: "V", value: 30 },
      ],
    },
  ];
  return font;
}

describe("kerning between masters", () => {
  it("comes back from the font for every master", () => {
    const { bytes, report } = compileVariableTTF(sample());
    assert.equal(report.validation?.ok, true);
    const { project: read } = readFont(bytes);
    const value = (kerning: FontProject["kerning"], left: string, right: string) => {
      const names = (side: "left" | "right", name: string) => [name, ...Object.keys(read.kerningClasses[side]).filter((own) => read.kerningClasses[side][own].includes(name))];
      return names("left", left).flatMap((l) => names("right", right).flatMap((r) => kerning.filter((pair) => pair.left === l && pair.right === r)))[0]?.value ?? 0;
    };
    const table = (kerning: FontProject["kerning"]) => [["A", "V"], ["Aacute", "W"], ["A", "W"], ["T", "o"], ["o", "V"]].map(([l, r]) => value(kerning, l, r));
    assert.deepEqual(table(read.kerning), [-40, -40, -40, -60, 0]);
    const black = read.masters.find(({ location }) => location.wght === 900)!;
    assert.deepEqual(table(black.kerning!), [-100, -100, -20, -60, 30]);
  });

  it("is what HarfBuzz sets the text with", needsHarfBuzz, () => {
    const file = join(tmpdir(), `ductus-kern-${process.pid}.ttf`);
    writeFileSync(file, compileVariableTTF(sample()).bytes);
    const script = `import sys,json,uharfbuzz as hb
face=hb.Face(hb.Blob.from_file_path(sys.argv[1]));out=[]
for w in (100,500,900):
  f=hb.Font(face);f.set_variations({"wght":w});row=[]
  for t in ("AV","\\u00c1W","AW","To","oV"):
    b=hb.Buffer();b.add_str(t);b.guess_segment_properties();hb.shape(f,b);row.append(b.glyph_positions[0].x_advance-600)
  out.append(row)
print(json.dumps(out))`;
    const advances = JSON.parse(execFileSync("python3", ["-c", script, file], { encoding: "utf8" }));
    rmSync(file);
    assert.deepEqual(advances, [[-40, -40, -40, -60, 0], [-70, -70, -30, -60, 15], [-100, -100, -20, -60, 30]]);
  });

  it("writes the VariationIndex offsets of PairPosFormat1 from the start of each PairSet, as OpenType wants", () => {
    const { bytes } = compileVariableTTF(sample());
    const gpos = readSfntTables(bytes).tables.find(({ tag }) => tag === "GPOS")!.data;
    const view = new DataView(gpos.buffer, gpos.byteOffset, gpos.byteLength);
    const lookupList = view.getUint16(8);
    const lookupCount = view.getUint16(lookupList);
    let checked = 0;
    for (let l = 0; l < lookupCount; l++) {
      const lookup = lookupList + view.getUint16(lookupList + 2 + l * 2);
      if (view.getUint16(lookup) !== 2) continue;
      for (let s = 0; s < view.getUint16(lookup + 4); s++) {
        const sub = lookup + view.getUint16(lookup + 6 + s * 2);
        if (view.getUint16(sub) !== 1) continue;
        const f1 = view.getUint16(sub + 4);
        if ((f1 & 0x40) === 0) continue;
        const setCount = view.getUint16(sub + 8);
        for (let i = 0; i < setCount; i++) {
          const pairSet = sub + view.getUint16(sub + 10 + i * 2);
          const devOff = view.getUint16(pairSet + 6);
          assert.ok(devOff > 0);
          assert.equal(view.getUint16(pairSet + devOff + 4), 0x8000);
          checked++;
        }
      }
    }
    assert.ok(checked > 0);
  });

  it("is limited to what a font can hold in every master", () => {
    const font = sample();
    font.masters[2].kerning![2].value = 99999;
    const { report } = compileVariableTTF(font);
    assert.equal(report.validation?.ok, true);
    assert.ok(report.warnings.some((warning) => /T o 99999/.test(warning)));
  });
});
