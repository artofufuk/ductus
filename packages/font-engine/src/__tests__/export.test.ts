/** Fonts written with the built-in compiler. */
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { compileAllFormats, compileStaticFont } from "../node/index.js";
import { makeBaseProject, makeGlyph, rectCCW } from "./helpers.js";

describe("compileAllFormats with the built-in compiler", () => {
  it("reports why masters cannot be merged instead of handing the variable font to another compiler", async () => {
    const box = [rectCCW(50, 0, 450, 700)];
    const project = makeBaseProject({ ".notdef": makeGlyph(".notdef", null, 500, box), a: makeGlyph("a", 0x61, 500, box) });
    project.axes = [];
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "ductus-novf-"));
    try {
      const [r] = await compileAllFormats(project, dir, ["variable-ttf"]);
      assert.equal(r.ok, false);
      assert.equal(r.compiler, "ductus");
      assert.match(r.error ?? "", /no design axes/);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it("writes TTF, OTF and WOFF2 without Python and reports feature statements it skipped", async () => {
    const box = [rectCCW(50, 0, 450, 700)];
    const project = makeBaseProject({
      ".notdef": makeGlyph(".notdef", null, 500, box),
      a: makeGlyph("a", 0x61, 500, box),
      b: makeGlyph("b", 0x62, 500, box),
      "a.alt": makeGlyph("a.alt", null, 500, box)
    });
    project.features = [
      { tag: "calt", title: "Contextual", enabled: true, autoGenerate: false, code: "sub a' b by a.alt;\nsub b' a from [a.alt];" }
    ];
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "ductus-builtin-"));
    try {
      // External compilers are off unless the caller opts in.
      const results = await compileAllFormats(project, dir, ["ttf", "otf", "woff2"]);
      const magic: Record<string, number> = { ttf: 0x00010000, otf: 0x4f54544f, woff2: 0x774f4632 };
      for (const fmt of ["ttf", "otf", "woff2"]) {
        const r = results.find((x) => x.format === fmt);
        assert.ok(r?.ok, `${fmt}: ${r?.error ?? ""}`);
        assert.equal(r.compiler, "ductus");
        assert.ok(
          (r.warnings ?? []).some((w) => /skipped feature statements: .*sub b' a from \[a\.alt\]/.test(w) && !/sub a' b/.test(w)),
          `${fmt} warnings: ${JSON.stringify(r.warnings)}`
        );
        const bytes = await fs.readFile(r.outputPath);
        assert.equal(bytes.readUInt32BE(0), magic[fmt], fmt);
      }
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it("exports a subset in every compiled format and reports what it left out", async () => {
    const box = [rectCCW(50, 0, 450, 700)];
    const project = makeBaseProject({
      ".notdef": makeGlyph(".notdef", null, 500, box),
      f: makeGlyph("f", 0x66, 500, box),
      i: makeGlyph("i", 0x69, 500, box),
      l: makeGlyph("l", 0x6c, 500, box),
      f_i: makeGlyph("f_i", null, 500, box),
      f_l: makeGlyph("f_l", null, 500, box)
    });
    project.kerning = [{ left: "f", right: "l", value: -20 }];
    const subset = { codepoints: [0x66, 0x69, 0x4e2d] };
    const ttf = compileStaticFont(project, "ttf", { subset });
    assert.deepEqual(ttf.report.subset?.glyphs, [".notdef", "space", "f", "i", "f_i"]);
    assert.deepEqual(ttf.report.subset?.unmappedCodepoints, [0x4e2d]);
    assert.equal(ttf.report.kerningPairs, 0);
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "ductus-subset-"));
    try {
      const results = await compileAllFormats(project, dir, ["ttf", "otf", "woff2"], { subset, externalForUnsupportedFeatures: true });
      for (const r of results) {
        assert.ok(r.ok, `${r.format}: ${r.error ?? ""}`);
        assert.equal(r.compiler, "ductus");
        assert.ok((r.warnings ?? []).some((w) => w.includes("U+4E2D")), `${r.format} warnings`);
      }
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});

describe("compileStaticFont", () => {
  const gposLookupTypes = (font: Uint8Array): number[] => {
    const view = new DataView(font.buffer, font.byteOffset, font.byteLength);
    for (let i = 0; i < view.getUint16(4); i++) {
      const rec = 12 + i * 16;
      if (view.getUint32(rec) !== 0x47504f53) continue; // 'GPOS'
      const gpos = view.getUint32(rec + 8);
      const list = gpos + view.getUint16(gpos + 8);
      return Array.from({ length: view.getUint16(list) }, (_, k) => view.getUint16(list + view.getUint16(list + 2 + k * 2)));
    }
    return [];
  };

  it("follows the kern, mark and mkmk switches and compiles hand-written positioning", () => {
    const box = [rectCCW(50, 0, 450, 700)];
    const project = makeBaseProject({
      ".notdef": makeGlyph(".notdef", null, 500, box),
      A: makeGlyph("A", 0x41, 600, box, { anchors: [{ name: "top", x: 300, y: 720 }] }),
      V: makeGlyph("V", 0x56, 600, box),
      acutecomb: makeGlyph("acutecomb", 0x301, 0, box, {
        anchors: [
          { name: "_top", x: 0, y: 700 },
          { name: "top", x: 0, y: 900 }
        ]
      })
    });
    project.kerning = [{ left: "A", right: "V", value: -50 }];
    assert.deepEqual(gposLookupTypes(compileStaticFont(project, "ttf").bytes), [2, 4, 6]);

    const feature = (tag: string, enabled: boolean, code = "") => ({ tag, title: tag, enabled, autoGenerate: true, code });
    project.features = [feature("kern", false), feature("mkmk", false)];
    assert.deepEqual(gposLookupTypes(compileStaticFont(project, "otf").bytes), [4]);

    // A hand-written kern replaces the kerning data: mark, mkmk, then its pair lookup.
    project.features = [{ tag: "kern", title: "kern", enabled: true, autoGenerate: false, code: "pos A V -80;" }];
    for (const format of ["ttf", "otf"] as const) {
      const { bytes, report } = compileStaticFont(project, format);
      assert.deepEqual(report.unsupportedFeatures, []);
      assert.equal(report.positioningLookups, 1);
      assert.deepEqual(gposLookupTypes(bytes), [4, 6, 2]);
    }

    // Positioning the compiler cannot build is still reported.
    project.features = [{ tag: "dist", title: "dist", enabled: true, autoGenerate: false, code: "pos A' V 10;" }];
    assert.deepEqual(
      compileStaticFont(project, "ttf").report.unsupportedFeatures.map((u) => u.replace(/^line \d+: /, "")),
      ["pos A' V 10;"]
    );
  });
});
