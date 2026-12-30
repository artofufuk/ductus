/** Projects as files: everything comes back, and what is not whole is never opened. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { FontProject, GlyphData } from "@ductus/shared";
import { GLYPHS_PER_PART, isPacked, isProjectFile, onArtboard, PROJECT_FORMAT, ProjectFileError, projectFileLines, readProjectFile, unpackProject, packProject } from "../index.js";
import { drained } from "../import/opened.js";
import { makeBaseProject, makeGlyph, rectCCW, rectCW } from "./helpers.js";

const bytesOf = (lines: Iterable<string>) => new TextEncoder().encode([...lines].join(""));
const read = (bytes: Uint8Array) => drained(readProjectFile(bytes)).project;
const plain = (project: FontProject) => JSON.parse(JSON.stringify(project)) as FontProject;

/** A font with something in every field that somebody can edit. */
function fullProject(): FontProject {
  const layer = { advanceWidth: 640, contours: [rectCCW(10, 0, 300, 700)], anchors: [{ name: "top", x: 150, y: 710 }], components: [], verticalOrigin: 880 };
  const glyphs: GlyphData[] = [
    makeGlyph("Ş", 0x15e, 600, [rectCCW(0, 0, 500, 700), rectCW(100, 100, 400, 600)], {
      character: "Ş",
      layers: { bold: layer },
      anchors: [{ name: "top", x: 250, y: 700 }, { name: "bottom", x: 250, y: 0 }],
      leftMetricsKey: "=S",
      label: 8,
      note: "Kedi dili “Ş”\nikinci satır",
      nudges: [{ size: 12, at: 500, by: 1 }],
      advanceHeight: 1000,
      reviews: [{ id: "r1", comments: [{ author: "Ada", at: "2026-12-30T10:00:00.000Z", text: "Alt kıvrım çok kalın 🙂" }, { author: "Deniz", at: "2026-12-30T11:00:00.000Z", text: "Düzelttim" }], resolved: { author: "Ada", at: "2026-12-30T12:00:00.000Z" } }],
    }),
    makeGlyph("f_i", null, 520, [], { components: [{ baseGlyph: "Ş", xOffset: 10, yOffset: -3, xScale: 0.5 }] }),
    makeGlyph("ink", 0xe001, 300, [{ ...rectCCW(0, 0, 9.25, 10), fill: "#ff0000" }], { export: false }),
  ];
  const base = makeBaseProject(Object.fromEntries(glyphs.map((glyph) => [glyph.name, glyph])));
  const [regular] = base.masters;
  return {
    ...base,
    familyName: "Kesit Şık",
    axes: [{ tag: "wght", name: "Weight", min: 400, default: 400, max: 700, map: [[0, 0], [0.5, 0.3], [1, 1]] }],
    masters: [{ ...regular, location: { wght: 400 }, hinting: { zones: [{ position: 0, overshoot: -10 }], verticalStems: [80] } }, { ...regular, id: "bold", name: "Bold", location: { wght: 700 }, kerning: [{ left: "Ş", right: "f_i", value: -33 }] }],
    instances: [{ name: "Medium", location: { wght: 500 } }],
    kerning: [{ left: "@MMK_L_S", right: "f_i", value: -20 }, { left: "Ş", right: "f_i", value: 5, exception: true }],
    kerningClasses: { left: { "@MMK_L_S": ["Ş"] }, right: {} },
    features: [{ tag: "liga", title: "Ligatures", enabled: true, autoGenerate: false, code: "sub f i by f_i;" }],
    rawFeaHeader: "# merhaba",
    designer: "Ada",
    license: "OFL",
  };
}

describe("a project file", () => {
  it("keeps everything that somebody can edit", () => {
    const project = fullProject();
    assert.deepEqual(plain(read(bytesOf(projectFileLines(project, "0.3.1")))), plain(project));
  });

  it("is the same file again when nothing has changed, also after it was opened", () => {
    const first = bytesOf(projectFileLines(fullProject(), "0.3.1"));
    assert.deepEqual(bytesOf(projectFileLines(read(first), "0.3.1")), first);
  });

  it("leaves out where the letters stand in a document, and leaves the font in the panel alone", () => {
    const project = fullProject();
    const [regular, bold] = project.masters;
    const [packedGlyph] = Object.values(unpackProject(packProject(project))!.glyphs);
    assert.ok(isPacked(packedGlyph));
    const drawn = { ...project, activeMasterId: "bold", artboardMasterId: "bold", masters: [{ ...regular, moreLayers: ["Sketch"] }, bold], glyphs: { ...project.glyphs, f_i: onArtboard(project.glyphs.f_i), Ş: Object.assign(packedGlyph, { sourceDrawing: onArtboard(packedGlyph).sourceDrawing }) } };
    assert.deepEqual(plain(read(bytesOf(projectFileLines(drawn, "0.3.1")))), plain(project));
    assert.ok(drawn.glyphs.f_i.sourceDrawing && drawn.glyphs.Ş.sourceDrawing && isPacked(drawn.glyphs.Ş));
  });

  it("has no long line however many letters there are", () => {
    const names = Array.from({ length: GLYPHS_PER_PART * 3 + 1 }, (_, i) => `g${i}`);
    const project = makeBaseProject(Object.fromEntries(names.map((name, i) => [name, makeGlyph(name, 0xe000 + i, i, [rectCCW(0, 0, i + 1, 10)])])));
    const lines = [...projectFileLines(project, "0.3.1")];
    assert.deepEqual(lines.map((line) => line.split(" ")[0]), ["ductus-project", "font", "glyphs", "glyphs", "glyphs", "glyphs", "end"]);
    assert.ok(lines.every((line) => line.endsWith("\n") && line.indexOf("\n") === line.length - 1));
    assert.deepEqual(Object.keys(read(bytesOf(lines)).glyphs), names);
  });

  it("opens an empty font and a glyph with the name of something else", () => {
    const project = makeBaseProject({});
    Object.defineProperty(project.glyphs, "__proto__", { value: makeGlyph("__proto__", null, 5, []), enumerable: true, configurable: true, writable: true });
    const back = read(bytesOf(projectFileLines(project, "")));
    assert.deepEqual(Object.keys(back.glyphs), ["__proto__"]);
    assert.equal(Object.getPrototypeOf(back.glyphs), Object.prototype);
    assert.deepEqual(read(bytesOf(projectFileLines(makeBaseProject({}), ""))).glyphs, {});
  });
});

describe("a project file that is not whole", () => {
  const whole = bytesOf(projectFileLines(fullProject(), "0.3.1"));
  const refuses = (bytes: Uint8Array, reason: RegExp) => assert.throws(() => read(bytes), (error) => error instanceof ProjectFileError && reason.test(error.message));

  it("is refused wherever it was cut off", () => {
    for (let length = 0; length < whole.length; length++) assert.throws(() => read(whole.subarray(0, length)), ProjectFileError, `${length} of ${whole.length} bytes`);
  });

  it("is refused when any byte is another one", () => {
    for (let at = 0; at < whole.length; at += 7) {
      const other = whole.slice();
      other[at] ^= 1;
      // The header alone may say something else that is right, too
      if (at < whole.indexOf(10)) continue;
      assert.throws(() => read(other), ProjectFileError, `byte ${at}`);
    }
  });

  it("is refused when a section is missing, twice there or in another place", () => {
    const [head, font, glyphs, end] = projectFileLines(fullProject(), "0.3.1");
    for (const lines of [[head, font, end], [head, font, glyphs, glyphs, end], [head, glyphs, font, end], [head, font, font, glyphs, end], [head, font, glyphs], [head, end], [head, font, glyphs, end, "more\n"]]) refuses(bytesOf(lines), /damaged/);
  });

  it("says which file it is, and which version is needed", () => {
    refuses(new TextEncoder().encode("<!doctype html>"), /not a Ductus project/);
    refuses(new Uint8Array(), /not a Ductus project/);
    assert.ok(!isProjectFile(new Uint8Array([1, 2, 3])));
    const [head, ...rest] = projectFileLines(fullProject(), "9.0.0");
    refuses(bytesOf([head.replace(`"format":${PROJECT_FORMAT}`, `"format":${PROJECT_FORMAT + 1}`), ...rest]), /later version of Ductus \(9\.0\.0\)/);
  });

  it("is refused when it is whole and no font", () => {
    const project = fullProject();
    const bad = (change: (font: Record<string, any>) => void) => {
      const other = plain(project) as unknown as Record<string, any>;
      change(other);
      return bytesOf(projectFileLines(other as unknown as FontProject, ""));
    };
    refuses(bad((font) => (font.metrics.ascender = "high")), /no font/);
    refuses(bad((font) => (font.metrics.unitsPerEm = 0)), /no font/);
    refuses(bad((font) => (font.kerning[0].value = null)), /no font/);
    refuses(bad((font) => (font.schemaVersion = "2.0")), /no font/);
    refuses(bad((font) => (font.kerningClasses.left = null)), /no font/);
    refuses(bad((font) => (font.glyphs.ink.advanceWidth = null)), /letters that Ductus cannot read/);
    refuses(bad((font) => (font.glyphs.ink.contours[0].nodes[0].x = "left")), /letters that Ductus cannot read/);
  });

  it("rejects invalid UTF-8, a null end section, and missing header space as ProjectFileError", () => {
    const encoder = new TextEncoder();
    assert.equal(isProjectFile(encoder.encode("ductus-projectX{}")), false);
    refuses(encoder.encode("ductus-projectX{}\n"), /not a Ductus project/);
    const badUtf8 = new Uint8Array([...encoder.encode("ductus-project "), 0xff, 0xfe, 0x0a]);
    refuses(badUtf8, /damaged/);
    const [head, font, glyphs] = projectFileLines(fullProject(), "0.3.1");
    const crcTable = Uint32Array.from({ length: 256 }, (_, i) => {
      let v = i;
      for (let b = 0; b < 8; b++) v = v & 1 ? 0xedb88320 ^ (v >>> 1) : v >>> 1;
      return v;
    });
    const crc32 = (s: string) => {
      const b = encoder.encode(s);
      let v = 0xffffffff;
      for (let i = 0; i < b.length; i++) v = crcTable[(v ^ b[i]) & 0xff] ^ (v >>> 8);
      return ((v ^ 0xffffffff) >>> 0).toString(16).padStart(8, "0");
    };
    refuses(bytesOf([head, font, glyphs, `end ${crc32("null")} null\n`]), /damaged/);
  });

  it("preserves vertical metrics, vertical kerning, and variation sequences", () => {
    const base = fullProject();
    const project: FontProject = {
      ...base,
      metrics: { ...base.metrics, lines: { vhea: { ascender: 500, descender: -500, lineGap: 0 } } },
      verticalKerning: [{ left: "Ş", right: "f_i", value: -25 }],
      verticalKerningClasses: { left: { "@MMK_L_S": ["Ş"] }, right: {} },
      variationSequences: [{ base: 0x15e, selector: 0xfe0e, glyph: "Ş" }],
    };
    assert.deepEqual(plain(read(bytesOf(projectFileLines(project, "0.3.1")))), plain(project));
  });
});
