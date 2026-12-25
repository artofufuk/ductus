/** Reading finished fonts: what was compiled comes back, in every container, and damaged files say so. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import zlib from "node:zlib";
import type { FontProject, GlyphContour } from "@ductus/shared";
import { compileOTF, compileTTF, compileVariableTTF, encodeWoff2, readFont } from "../index.js";
import { ellipse, glyph, project, rect } from "./helpers.js";

const decoders = { brotliDecompress: (data: Uint8Array) => new Uint8Array(zlib.brotliDecompressSync(data)) };

function sample(): FontProject {
  const font = project([
    glyph("A", 0x41, [rect(50, 0, 550, 700)], { anchors: [{ name: "top", x: 300, y: 700 }], unicodes: [0x391] }),
    glyph("V", 0x56, [rect(40, 0, 500, 700)], { advanceWidth: 540 }),
    glyph("o", 0x6f, [ellipse(250, 250, 200, 260)], { advanceWidth: 500, anchors: [{ name: "top", x: 250, y: 510 }] }),
    glyph("acutecomb", 0x301, [rect(-60, 520, 60, 640)], { advanceWidth: 0, anchors: [{ name: "_top", x: 0, y: 500 }, { name: "top", x: 0, y: 660 }] }),
    glyph("o.ss01", null, [ellipse(250, 250, 220, 220)], { advanceWidth: 520 }),
    glyph("f_i", null, [rect(0, 0, 300, 700)], { advanceWidth: 320 }),
    glyph("Aacute", 0xc1, [], {
      components: [
        { baseGlyph: "A", xOffset: 0, yOffset: 0 },
        { baseGlyph: "acutecomb", xOffset: 300, yOffset: 200, xScale: 0.5, yScale: 0.5, xyScale: 0.25, yxScale: -0.25 },
      ],
    }),
  ]);
  font.kerningClasses = { left: { "@MMK_L_A": ["A", "Aacute"] }, right: { "@MMK_R_o": ["o", "o.ss01"] } };
  font.kerning = [
    { left: "@MMK_L_A", right: "@MMK_R_o", value: -30 },
    { left: "A", right: "V", value: -80 },
    { left: "Aacute", right: "o", value: 0, exception: true },
  ];
  font.designer = "Ayşe Ünal";
  return font;
}

const FEATURES = `languagesystem DFLT dflt;
languagesystem latn dflt;
languagesystem latn TRK;
lookup swash { sub o by o.ss01; } swash;
feature ss01 { lookup swash; } ss01;
feature calt { sub A o' lookup swash V; ignore sub V o'; } calt;
feature liga { sub A V by f_i; script latn; language TRK exclude_dflt; } liga;
feature salt { sub o from [o.ss01 A]; } salt;
`;

const extent = (contours: GlyphContour[]) => {
  const xs = contours.flatMap(({ nodes }) => nodes.map(({ x }) => x));
  const ys = contours.flatMap(({ nodes }) => nodes.map(({ y }) => y));
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)].map(Math.round);
};

const kern = ({ kerning, kerningClasses }: FontProject, left: string, right: string) => {
  const sides = [[left, ...Object.keys(kerningClasses.left).filter((name) => kerningClasses.left[name].includes(left))], [right, ...Object.keys(kerningClasses.right).filter((name) => kerningClasses.right[name].includes(right))]];
  const found = sides[0].flatMap((l) => sides[1].flatMap((r) => kerning.filter((pair) => pair.left === l && pair.right === r)));
  return found[0]?.value ?? 0;
};

describe("reading fonts", () => {
  const ttf = compileTTF(sample(), { features: FEATURES }).bytes;
  const compress = (data: Uint8Array) => new Uint8Array(zlib.brotliCompressSync(data));
  const files = {
    ttf,
    otf: compileOTF(sample(), { features: FEATURES }).bytes,
    woff2: encodeWoff2(ttf, compress),
    "woff2 without transforms": encodeWoff2(ttf, compress, { transformGlyf: false }),
  };

  for (const [name, bytes] of Object.entries(files)) {
    it(`gets glyphs, metrics, kerning, anchors and names back from ${name}`, () => {
      const { project: read, warnings } = readFont(bytes, decoders);
      assert.deepEqual(warnings, []);
      const { glyphs } = read;
      assert.deepEqual([read.familyName, read.styleName, read.designer], ["Formats Test", "Regular", "Ayşe Ünal"]);
      assert.deepEqual([read.metrics.ascender, read.metrics.descender, read.metrics.capHeight, read.metrics.xHeight], [800, -200, 700, 500]);
      assert.deepEqual([glyphs.A.unicode, glyphs.A.unicodes, glyphs.V.advanceWidth, glyphs["o.ss01"].unicode], [0x41, [0x391], 540, null]);
      assert.deepEqual(extent(glyphs.A.contours), [50, 0, 550, 700]);
      assert.deepEqual(extent(glyphs.o.contours), [50, -10, 450, 510]);
      assert.deepEqual([kern(read, "A", "o"), kern(read, "A", "V"), kern(read, "Aacute", "o.ss01"), kern(read, "Aacute", "o"), kern(read, "o", "V")], [-30, -80, -30, 0, 0]);
      const anchors = Object.fromEntries(glyphs.acutecomb.anchors.map(({ name, y }) => [name, y]));
      assert.deepEqual(anchors, { _top: 500, top: 660 });
      assert.deepEqual(glyphs.o.anchors, [{ name: "top", x: 250, y: 510 }]);
    });

    it(`gets the substitutions of ${name} back as code that compiles to the same`, () => {
      const { project: read } = readFont(bytes, decoders);
      assert.deepEqual(read.features.map(({ tag }) => tag).sort(), ["calt", "liga", "salt", "ss01"]);
      const code = `languagesystem DFLT dflt;\nlanguagesystem latn dflt;\n${read.rawFeaHeader}\n${read.features.map(({ tag, code: own }) => `feature ${tag} {\n${own}\n} ${tag};`).join("\n")}`;
      const again = compileTTF(read, { features: code });
      assert.deepEqual([again.report.unsupportedFeatures, again.report.warnings, again.report.validation?.ok], [[], [], true]);
      const { project: twice } = readFont(again.bytes);
      assert.equal(twice.rawFeaHeader, read.rawFeaHeader);
      assert.deepEqual(twice.features, read.features);
      assert.match(read.rawFeaHeader ?? "", /ignore sub V o';/);
    });
  }

  it("keeps the components of TrueType fonts, turned ones included", () => {
    const { components } = readFont(ttf).project.glyphs.Aacute;
    assert.deepEqual(components, [
      { baseGlyph: "A", xOffset: 0, yOffset: 0 },
      { baseGlyph: "acutecomb", xOffset: 300, yOffset: 200, xScale: 0.5, yScale: 0.5, xyScale: 0.25, yxScale: -0.25 },
    ]);
  });

  it("makes a master of every place that a variable font has outlines for", () => {
    const font = sample();
    const wide = (contours: GlyphContour[], by: number) =>
      contours.map(({ closed, nodes }) => ({ closed, nodes: nodes.map((n) => ({ ...n, x: n.x * by, inX: n.inX * by, outX: n.outX * by })) }));
    const layer = (name: string, by: number) => ({
      advanceWidth: Math.round(font.glyphs[name].advanceWidth * by),
      contours: wide(font.glyphs[name].contours, by),
      anchors: font.glyphs[name].anchors,
      components: font.glyphs[name].components,
    });
    font.axes = [{ tag: "wght", name: "Weight", min: 100, default: 400, max: 900, map: [[-1, -1], [0, 0], [0.6, 0.4], [1, 1]] }];
    font.masters = [
      { id: "r", name: "Regular", location: { wght: 400 }, metrics: font.metrics },
      { id: "t", name: "Thin", location: { wght: 100 }, metrics: font.metrics },
      { id: "m", name: "Bold", location: { wght: 700 }, metrics: font.metrics },
      { id: "b", name: "Black", location: { wght: 900 }, metrics: font.metrics },
    ];
    font.instances = [{ name: "Bold", location: { wght: 700 } }];
    for (const name of Object.keys(font.glyphs)) font.glyphs[name].layers = { t: layer(name, 0.5), m: layer(name, 1.5), b: layer(name, 2) };
    const { project: read, warnings } = readFont(compileVariableTTF(font).bytes);
    assert.deepEqual(warnings, []);
    assert.deepEqual(read.axes, [{ tag: "wght", name: "Weight", min: 100, default: 400, max: 900, map: [[-1, -1], [0, 0], [9830 / 16384, 6554 / 16384], [1, 1]] }]);
    assert.deepEqual(read.masters.map(({ location }) => Math.round(location.wght)).sort((a, b) => a - b), [100, 400, 700, 900]);
    const bold = read.masters.find(({ location }) => Math.round(location.wght) === 700)!;
    assert.equal(bold.name, "Bold");
    assert.equal(read.glyphs.V.layers![bold.id].advanceWidth, 810);
    assert.deepEqual(extent(read.glyphs.V.layers![bold.id].contours), [60, 0, 750, 700]);
  });

  it("compiles masters in which a point is halfway between its neighbors in only one", () => {
    const curve = (x: number): GlyphContour => {
      const node = (px: number, py: number, inX: number, inY: number, outX: number, outY: number) => ({ x: px, y: py, inX, inY, outX, outY, degree: 2 as const });
      return { closed: true, nodes: [node(0, 0, 0, 0, 100, 0), node(x, 100, 100, 0, 300, 200), node(300, 300, 300, 200, 0, 300)] };
    };
    const font = project([glyph("a", 0x61, [curve(200)], { layers: { b: { advanceWidth: 700, contours: [curve(180)], anchors: [] } } })]);
    font.axes = [{ tag: "wght", name: "Weight", min: 100, default: 100, max: 900 }];
    font.masters = [
      { id: "a", name: "Thin", location: { wght: 100 }, metrics: font.metrics },
      { id: "b", name: "Black", location: { wght: 900 }, metrics: font.metrics },
    ];
    assert.equal(compileVariableTTF(font).report.validation?.ok, true);
  });

  it("says what is wrong with files that are no fonts, or damaged ones", () => {
    assert.throws(() => readFont(new Uint8Array(3)), /not a font file/);
    assert.throws(() => readFont(new TextEncoder().encode("<!doctype html><html></html>")), /not a font file/);
    assert.throws(() => readFont(files.woff2), /Brotli/);
    let failed = 0;
    for (let cut = 40; cut < files.otf.length; cut += 97) {
      try {
        readFont(files.otf.subarray(0, cut));
      } catch (error) {
        failed++;
        assert.ok(error instanceof Error && error.constructor === Error && error.message.length > 10, String(error));
      }
    }
    assert.ok(failed > 5);
  });

  it("never fails in an unexpected way on bytes that were changed", () => {
    let seed = 7;
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (const font of [files.ttf, files.otf]) {
      for (let run = 0; run < 150; run++) {
        const bytes = font.slice();
        for (let i = 0; i < 4; i++) bytes[random(bytes.length)] = random(256);
        try {
          readFont(bytes);
        } catch (error) {
          assert.equal((error as Error).constructor, Error, String((error as Error).stack));
        }
      }
    }
  });
});
