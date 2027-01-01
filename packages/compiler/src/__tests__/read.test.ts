/** Reading finished fonts: what was compiled comes back, in every container, and damaged files say so. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import zlib from "node:zlib";
import type { FontProject, GlyphContour } from "@ductus/shared";
import { compileOTF, compileTTF, compileVariableOTF, compileVariableTTF, encodeWoff2, readFont, readSfntTables, validateFont } from "../index.js";
import { cffOutlines } from "../read/cff.js";
import { fontTables } from "../read/container.js";
import { isKerning } from "../read/positioning.js";
import { OutOfBounds, View } from "../validate/context.js";
import { ellipse, glyph, project, rect } from "./helpers.js";

const decoders = {
  inflate: (data: Uint8Array, maxOutputLength?: number) =>
    new Uint8Array(zlib.inflateSync(data, maxOutputLength !== undefined ? { maxOutputLength } : undefined)),
  brotliDecompress: (data: Uint8Array, maxOutputLength?: number) =>
    new Uint8Array(zlib.brotliDecompressSync(data, maxOutputLength !== undefined ? { maxOutputLength } : undefined)),
};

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

  it("reads positioning that is neither kerning nor anchors as rules, and writes the same font from them", () => {
    const code = `languagesystem DFLT dflt;
languagesystem deva dflt;
markClass acutecomb <anchor 0 500> @over;
lookup raise { pos o <0 40 0 0>; } raise;
feature dist { script deva; pos A' lookup raise o' V; pos A o <-20 0 -20 0>; } dist;
feature abvm { script deva; pos base A <anchor 300 700> mark @over; } abvm;
feature curs { script deva; lookupflag RightToLeft IgnoreMarks; pos cursive o <anchor 0 10> <anchor 500 20>; } curs;
feature mark { script deva; pos ligature f_i <anchor 90 700> mark @over ligComponent <anchor NULL>; } mark;
table GDEF { GlyphClassDef [A o], [f_i], [acutecomb V],; } GDEF;`;
    const font = sample();
    const first = readFont(compileTTF(font, { features: code, includeKerning: false, includeMarks: false }).bytes);
    assert.deepEqual(first.warnings, []);
    const { rawFeaHeader = "", features } = first.project;
    for (const rule of [/pos cursive o <anchor 0 10> <anchor 500 20>;/, /pos base A <anchor 300 700> mark @\w+;/, /pos A' lookup pos_\d+ o' V;|pos A' o' lookup|pos A' lookup/, /lookupflag RightToLeft IgnoreMarks;/])
      assert.match(rawFeaHeader, rule);
    assert.equal(first.project.glyphs.A.category, "base");
    assert.equal(first.project.glyphs.o.category, "base");
    assert.equal(first.project.glyphs.f_i.category, "ligature");
    assert.equal(first.project.glyphs.V.category, "mark");
    assert.equal(first.project.glyphs.acutecomb.category, "mark");
    assert.deepEqual(first.project.glyphs.f_i.anchors.map((a) => [a.name, a.x, a.y]), [["top_1", 90, 700]]);
    assert.deepEqual(features.filter((f) => f.enabled).map(({ tag }) => tag).sort(), ["abvm", "curs", "dist"]);
    assert.equal(features.find((f) => f.tag === "mkmk")?.enabled, false);
    const again = (source: FontProject) => {
      const own = source.features.map(({ tag, code: rules }) => `feature ${tag} { ${rules} } ${tag};`).join("\n");
      const all = `languagesystem DFLT dflt;\nlanguagesystem deva dflt;\n${source.rawFeaHeader}\n${own}`;
      const { bytes, report } = compileTTF(source, { features: all, includeKerning: false, includeMarks: false });
      assert.deepEqual([report.unsupportedFeatures, report.validation?.ok], [[], true]);
      return readFont(bytes).project;
    };
    // The numbers of lookups change once, as marks go last; then nothing does
    const second = again(first.project);
    const third = again(second);
    assert.deepEqual([third.rawFeaHeader, third.features], [second.rawFeaHeader, second.features]);
    const plain = (text = "") => text.split("\n").map((line) => line.replace(/_\d+/g, "").trim()).sort();
    assert.deepEqual(plain(second.rawFeaHeader), plain(rawFeaHeader));
  });

  it("puts many rules of a context into one table, in their order", () => {
    const letters = Array.from({ length: 24 }, (_, i) => glyph(`l${i}`, 0x4e00 + i, [rect(0, 0, 300, 500)]));
    const rules = Array.from({ length: 20 }, (_, i) => `sub l${i}' lookup turn [l20 l21] l22;`);
    const code = `lookup turn { ${Array.from({ length: 20 }, (_, i) => `sub l${i} by l23;`).join(" ")} } turn;\nfeature calt { ignore sub l3' l20 l22; ${rules.join(" ")} } calt;`;
    const { bytes, report } = compileTTF(project(letters), { features: code });
    assert.deepEqual([report.unsupportedFeatures, report.validation?.ok], [[], true]);
    const { rawFeaHeader = "" } = readFont(bytes).project;
    assert.ok(rawFeaHeader.indexOf("ignore sub l3'") >= 0 && rawFeaHeader.indexOf("ignore sub l3'") < rawFeaHeader.indexOf("sub l3' lookup"));
    assert.equal(rawFeaHeader.match(/^ {2}sub l\d+' lookup/gm)?.length, 20);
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

  it("computes with nothing that a damaged font does not hold", () => {
    const isSound = (value: unknown): boolean =>
      typeof value === "number" ? Number.isFinite(value) : typeof value !== "object" || value === null || Object.values(value).every(isSound);
    const { bytes } = compileOTF(project([glyph("A", 0x41, [rect(50, 0, 550, 700)]), glyph("o", 0x6f, [ellipse(250, 250, 200, 260)])]));
    const outlines = readSfntTables(bytes).tables.find(({ tag }) => tag === "CFF ")!.data;
    let unreadable = 0;
    // Other operators, for which there are too few numbers
    for (let at = outlines.byteOffset - bytes.byteOffset, end = at + outlines.length; at < end; at++) {
      for (const operator of [12, 24, 25]) {
        const changed = bytes.slice();
        changed[at] = operator;
        try {
          const { project: read, warnings } = readFont(changed);
          assert.ok(isSound(read), `byte ${at} as ${operator}`);
          if (warnings.some((warning) => warning.startsWith("Outlines that could not be read"))) unreadable++;
        } catch (error) {
          assert.match((error as Error).message, /damaged|not/);
        }
      }
    }
    assert.ok(unreadable > 20, `${unreadable} say so`);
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

describe("license fields", () => {
  it("come back as they were written, and stay out where nothing was said", () => {
    const font = { ...sample(), embedding: 4, panose: [2, 11, 6, 4, 2, 2, 2, 2, 2, 4] };
    for (const bytes of [compileTTF(font).bytes, compileOTF(font).bytes]) {
      const back = readFont(bytes).project;
      assert.deepEqual([back.embedding, back.panose], [4, font.panose]);
    }
    const plain = readFont(compileTTF(sample()).bytes).project;
    assert.deepEqual([plain.embedding, plain.panose], [undefined, undefined]);
  });

  it("an exception of 0 stands against the kerning of the classes", () => {
    const font: FontProject = {
      ...sample(),
      kerningClasses: { left: { "@MMK_L_A": ["A", "V"] }, right: { "@MMK_R_o": ["o"] } },
      kerning: [{ left: "@MMK_L_A", right: "@MMK_R_o", value: -50 }, { left: "V", right: "o", value: 0, exception: true }],
    };
    const { project: back } = readFont(compileTTF(font).bytes);
    const classed = back.kerning.find(({ left, right }) => back.kerningClasses.left[left]?.includes("V") && back.kerningClasses.right[right]?.includes("o"));
    const single = back.kerning.find(({ left, right }) => left === "V" && right === "o");
    assert.deepEqual([classed?.value, single?.value], [-50, 0]);
  });

  it("rejects out-of-bounds WOFF directories and oversized tables", () => {
    const badWoff = new Uint8Array(44);
    new DataView(badWoff.buffer).setUint32(0, 0x774f4646);
    new DataView(badWoff.buffer).setUint16(12, 5);
    assert.throws(() => readFont(badWoff));

    // A WOFF table claiming more than 512 MB reports size, not damage.
    const hugeWoff = new Uint8Array(64);
    const hv = new DataView(hugeWoff.buffer);
    hv.setUint32(0, 0x774f4646);
    hv.setUint16(12, 1);
    hv.setUint32(44, 0x68656164); // head
    hv.setUint32(48, 64);
    hv.setUint32(52, 0);
    hv.setUint32(56, 513 * 1024 * 1024);
    assert.throws(() => fontTables(hugeWoff, decoders), /512 MB.*TTF or OTF/);

    // A WOFF stream whose inflated bytes exceed its declared length fails fast as damaged.
    const inflated = zlib.deflateSync(new Uint8Array(4096));
    const bombWoff = new Uint8Array(64 + inflated.length);
    const bv = new DataView(bombWoff.buffer);
    bv.setUint32(0, 0x774f4646);
    bv.setUint16(12, 1);
    bv.setUint32(44, 0x68656164);
    bv.setUint32(48, 64);
    bv.setUint32(52, inflated.length);
    bv.setUint32(56, 1024);
    bombWoff.set(inflated, 64);
    assert.throws(() => fontTables(bombWoff, decoders), /damaged/);
  });

  it("stops WOFF2 streams that exceed the directory length and accepts directories over 64 MB", () => {
    const extra = new Uint8Array(1024 * 1024);
    const bombStream = new Uint8Array(zlib.brotliCompressSync(extra));
    const base128 = (n: number): number[] => {
      const out = [n & 0x7f];
      let v = Math.floor(n / 128);
      while (v > 0) {
        out.unshift((v & 0x7f) | 0x80);
        v = Math.floor(v / 128);
      }
      return out;
    };
    const makeWoff2 = (declaredLength: number, stream: Uint8Array): Uint8Array => {
      const dir = [0, ...base128(declaredLength)]; // tag 0 = cmap (null transform)
      const len = (48 + dir.length + stream.length + 3) & ~3;
      const out = new Uint8Array(len);
      const v = new DataView(out.buffer);
      v.setUint32(0, 0x774f4632);
      v.setUint32(4, 0x00010000);
      v.setUint32(8, len);
      v.setUint16(12, 1);
      v.setUint32(20, stream.length);
      out.set(dir, 48);
      out.set(stream, 48 + dir.length);
      return out;
    };
    let passedLimit = -1;
    const bomb = makeWoff2(128, bombStream);
    assert.throws(
      () =>
        fontTables(bomb, {
          brotliDecompress: (data, maxOutputLength) => {
            passedLimit = maxOutputLength ?? -1;
            return decoders.brotliDecompress(data, maxOutputLength);
          },
        }),
      /damaged/
    );
    assert.equal(passedLimit, 128);

    // A directory declaring 80 MB (> 64 MB, <= 512 MB) is allowed through to the decoder.
    const big = makeWoff2(80 * 1024 * 1024, new Uint8Array([1, 2, 3]));
    let seenLimit = 0;
    assert.throws(
      () =>
        fontTables(big, {
          brotliDecompress: (_data, maxOutputLength) => {
            seenLimit = maxOutputLength ?? 0;
            return new Uint8Array(0);
          },
        }),
      /damaged/
    );
    assert.equal(seenLimit, 80 * 1024 * 1024);

    // Over 512 MB is rejected with a clear message pointing at TTF/OTF.
    const tooBig = makeWoff2(513 * 1024 * 1024, new Uint8Array([1, 2, 3]));
    assert.throws(() => fontTables(tooBig, decoders), /512 MB.*TTF or OTF/);
  });

  it("reads MVAR per-master vertical metrics back from variable TTF and OTF", () => {
    const font = sample();
    const boldMetrics = { ...font.metrics, ascender: 860, descender: -240, lineGap: 40, capHeight: 740, xHeight: 540 };
    font.axes = [{ tag: "wght", name: "Weight", min: 400, default: 400, max: 700 }];
    font.masters = [
      { id: "r", name: "Regular", location: { wght: 400 }, metrics: font.metrics },
      { id: "b", name: "Bold", location: { wght: 700 }, metrics: boldMetrics },
    ];
    font.activeMasterId = "r";
    for (const g of Object.values(font.glyphs)) {
      g.layers = { b: { advanceWidth: g.advanceWidth + 30, contours: g.contours, anchors: g.anchors, components: g.components } };
    }
    for (const bytes of [compileVariableTTF(font).bytes, compileVariableOTF(font).bytes]) {
      const { project: read } = readFont(bytes);
      const bold = read.masters.find((m) => m.location.wght === 700)!;
      assert.deepEqual(
        [bold.metrics.ascender, bold.metrics.descender, bold.metrics.lineGap, bold.metrics.capHeight, bold.metrics.xHeight],
        [860, -240, 40, 740, 540]
      );
    }
  });

  it("preserves separate hhea, OS/2 typographic, Win metrics, and USE_TYPO_METRICS", () => {
    const font = sample();
    font.metrics = {
      ...font.metrics,
      ascender: 750,
      descender: -250,
      lineGap: 0,
      lines: {
        hhea: { ascender: 984, descender: -273, lineGap: 0 },
        win: { ascent: 1000, descent: 300 },
        useTypo: false,
      },
    };
    for (const bytes of [compileTTF(font).bytes, compileOTF(font).bytes]) {
      const { project: back } = readFont(bytes);
      assert.deepEqual(back.metrics.ascender, 750);
      assert.deepEqual(back.metrics.descender, -250);
      assert.deepEqual(back.metrics.lineGap, 0);
      assert.deepEqual(back.metrics.lines, {
        hhea: { ascender: 984, descender: -273, lineGap: 0 },
        win: { ascent: 1000, descent: 300 },
        useTypo: false,
      });
    }
  });

  it("expands preserved win ascent when outlines exceed it", () => {
    const font = sample();
    font.metrics = {
      ...font.metrics,
      ascender: 750,
      descender: -250,
      lineGap: 0,
      lines: { win: { ascent: 400, descent: 100 } },
    };
    const { project: back } = readFont(compileTTF(font).bytes);
    assert.ok((back.metrics.lines?.win?.ascent ?? 0) >= 700);
  });

  it("keeps the colors and the kerning of fonts that are large, and not damaged", () => {
    const layers = ["#ff0000", "#00ff00", "#0000ff"].map((fill, k) => ({ ...rect(k * 20, 0, 300 + k * 20, 300), fill }));
    const colored = readFont(compileTTF(project(Array.from({ length: 7000 }, (_, i) => glyph(`e${i}`, 0x20000 + i, layers)))).bytes);
    assert.deepEqual(colored.warnings, []);
    assert.ok(Object.values(colored.project.glyphs).every(({ unicode, contours }) => (unicode ?? 0) < 0x20000 || new Set(contours.map(({ fill }) => fill)).size === 3));

    // From right to left a pair has two numbers, which are looked at one by one
    const count = 520;
    const letters = project(Array.from({ length: count }, (_, i) => glyph(`a${i}`, 0x620 + i, [rect(0, 0, 100, 100)])));
    const classes = (side: string) => Object.fromEntries(Array.from({ length: count }, (_, i) => [`@MMK_${side}_${i}`, [`a${i}`]]));
    letters.kerningClasses = { left: classes("L"), right: classes("R") };
    letters.kerning = Array.from({ length: count * count }, (_, i) => ({ left: `@MMK_L_${Math.floor(i / count)}`, right: `@MMK_R_${i % count}`, value: -10 - (i % 50) }));
    assert.equal(readFont(compileTTF(letters).bytes).project.kerning.length, count * count);
  });

  it("handles malformed counts, zero-length kern subtables, and seeded byte mutations quickly", () => {
    // Seeded mutation fuzz over TTF, OTF, variable TTF, and WOFF2.
    const ttf = compileTTF(sample()).bytes;
    const otf = compileOTF(sample()).bytes;
    const vf = sample();
    vf.axes = [{ tag: "wght", name: "Weight", min: 400, default: 400, max: 700 }];
    vf.masters = [400, 700].map((wght) => ({ id: `w${wght}`, name: `W${wght}`, location: { wght }, metrics: vf.metrics }));
    for (const g of Object.values(vf.glyphs)) g.layers = { w700: { advanceWidth: g.advanceWidth, contours: g.contours, anchors: g.anchors, components: g.components } };
    const vttf = compileVariableTTF(vf).bytes;
    const woff2 = encodeWoff2(ttf, (data) => new Uint8Array(zlib.brotliCompressSync(data)));
    const bases = [ttf, otf, vttf, woff2];
    let seed = 20260501;
    const rand = (max: number) => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed % max;
    };
    const start = performance.now();
    for (let i = 0; i < 300; i++) {
      const base = bases[i % bases.length];
      const copy = base.slice();
      const mutations = 1 + rand(6);
      const limit = Math.min(copy.length, i % 2 === 0 ? 3000 : copy.length);
      for (let m = 0; m < mutations; m++) copy[rand(limit)] = rand(256);
      try {
        readFont(copy, decoders);
      } catch {
        // Damaged input is expected to throw cleanly.
      }
    }
    assert.ok(performance.now() - start < 10_000, `fuzz took too long: ${performance.now() - start}ms`);

    // Explicit CFF2 32-bit huge INDEX count bomb.
    const badCff2 = new Uint8Array(16);
    badCff2[0] = 2; // major
    badCff2[2] = 5; // headerSize
    new DataView(badCff2.buffer).setUint32(5, 0xffffffff);
    badCff2[9] = 1; // valid offSize
    assert.throws(() => cffOutlines(new View(new DataView(badCff2.buffer), 0, badCff2.length), true), OutOfBounds);

    // Explicit isKerning 65535 x 65535 class pair bomb check.
    const fakePair = new Uint8Array(16);
    const pv = new DataView(fakePair.buffer);
    pv.setUint16(0, 2); // format 2
    pv.setUint16(4, 0x0005); // XPlacement | XAdvance
    pv.setUint16(6, 0x0001);
    pv.setUint16(12, 0xffff);
    pv.setUint16(14, 0xffff);
    const pairView = new View(pv, 0, fakePair.length);
    assert.equal(isKerning({ type: 2, flag: 0, markSet: -1, subtables: [pairView] }), false);

    // NaN / negative bounds checks in View.
    assert.equal(pairView.has(0, -1), false);
    assert.throws(() => pairView.part(NaN, 4), OutOfBounds);
    assert.throws(() => pairView.checkCount(0, 100, 1), OutOfBounds);
  });

  it("round-trips mark-to-ligature anchors (MarkLigPos type 5) including variable anchors", () => {
    const font = sample();
    font.glyphs.f_i = glyph("f_i", null, [rect(0, 0, 400, 700)], {
      advanceWidth: 420,
      anchors: [
        { name: "top_1", x: 100, y: 710 },
        { name: "top_2", x: 320, y: 710 },
      ],
    });
    font.glyphs.lam_alef_ar = glyph("lam_alef-ar", null, [rect(0, 0, 500, 700)], {
      advanceWidth: 520,
      anchors: [{ name: "top_2", x: 380, y: 720 }],
    });
    const staticOut = compileTTF(font);
    assert.equal(staticOut.report.validation?.ok, true);
    const { project: back } = readFont(staticOut.bytes);
    assert.deepEqual(
      back.glyphs.f_i.anchors.map((a) => [a.name, a.x, a.y]),
      [["top_1", 100, 710], ["top_2", 320, 710]]
    );
    assert.deepEqual(
      back.glyphs["lam_alef-ar"].anchors.map((a) => [a.name, a.x, a.y]),
      [["top_2", 380, 720]]
    );

    // Variable font ligature anchor deltas round-trip.
    font.axes = [{ tag: "wght", name: "Weight", min: 400, default: 400, max: 700 }];
    font.masters = [400, 700].map((wght) => ({ id: `w${wght}`, name: `W${wght}`, location: { wght }, metrics: font.metrics }));
    for (const g of Object.values(font.glyphs)) {
      g.layers = {
        w700: {
          advanceWidth: g.advanceWidth,
          contours: g.name === "A" ? [rect(50, 0, 580, 700)] : g.contours,
          anchors: g.name === "f_i"
            ? [{ name: "top_1", x: 120, y: 740 }, { name: "top_2", x: 360, y: 740 }]
            : g.anchors,
          components: g.components,
        },
      };
    }
    const vfOut = compileVariableTTF(font);
    assert.equal(vfOut.report.validation?.ok, true);
    const { project: vfBack } = readFont(vfOut.bytes);
    const bold = vfBack.masters.find((m) => m.location.wght === 700)!;
    assert.deepEqual(
      vfBack.glyphs.f_i.layers![bold.id].anchors.map((a) => [a.name, a.x, a.y]),
      [["top_1", 120, 740], ["top_2", 360, 740]]
    );
  });

  it("round-trips cmap format 14 variation sequences, warns on invalid entries, validates, and scales to 10,000 sequences", () => {
    const base = glyph("uni845B", 0x845b, [rect(0, 0, 500, 700)]);
    const alt = glyph("uni845B.v1", null, [rect(0, 0, 520, 720)]);
    const auto = glyph("uni845B_uE0102", null, [rect(0, 0, 480, 680)]);
    const hidden = glyph("uni845B.hidden", null, [rect(0, 0, 400, 600)], { export: false });
    const font = project([base, alt, auto, hidden]);
    font.variationSequences = [
      { base: 0x845b, selector: 0xe0100 },
      { base: 0x845b, selector: 0xe0101, glyph: "uni845B.v1" },
      { base: 0x845b, selector: 0xe0101, glyph: "uni845B.v1" }, // duplicate
      { base: 0x845b, selector: 0xe0103, glyph: "missing" }, // missing
      { base: 0x845b, selector: 0xe0104, glyph: "uni845B.hidden" }, // unexported
    ];
    const compiled = compileTTF(font);
    assert.equal(compiled.report.validation?.ok, true);
    assert.ok(compiled.report.warnings.some((w) => w.includes("more than once")));
    assert.ok(compiled.report.warnings.some((w) => w.includes("missing")));
    assert.ok(compiled.report.warnings.some((w) => w.includes("uni845B.hidden")));
    const { project: back } = readFont(compiled.bytes);
    assert.deepEqual(back.variationSequences, [
      { base: 0x845b, selector: 0xe0100 },
      { base: 0x845b, selector: 0xe0101, glyph: "uni845B.v1" },
      { base: 0x845b, selector: 0xe0102, glyph: "uni845B_uE0102" },
    ]);

    // Validator catches corrupt format 14 table.
    const corrupt = compiled.bytes.slice();
    const sfnt = new DataView(corrupt.buffer, corrupt.byteOffset, corrupt.byteLength);
    const numTables = sfnt.getUint16(4);
    for (let t = 0; t < numTables; t++) {
      const recAt = 12 + t * 16;
      const tag = String.fromCharCode(sfnt.getUint8(recAt), sfnt.getUint8(recAt + 1), sfnt.getUint8(recAt + 2), sfnt.getUint8(recAt + 3));
      if (tag !== "cmap") continue;
      const cmapOffset = sfnt.getUint32(recAt + 8);
      const cmapLength = sfnt.getUint32(recAt + 12);
      const cmapView = new DataView(corrupt.buffer, corrupt.byteOffset + cmapOffset, cmapLength);
      const recCount = cmapView.getUint16(2);
      for (let i = 0; i < recCount; i++) {
        if (cmapView.getUint16(4 + i * 8) === 0 && cmapView.getUint16(6 + i * 8) === 5) {
          const f14At = cmapView.getUint32(8 + i * 8);
          cmapView.setUint32(f14At + 2, 5); // truncated length
        }
      }
    }
    assert.equal(validateFont(corrupt).ok, false);

    // 10,000 sequences compile and read back quickly.
    const manyGlyphs = [alt, ...Array.from({ length: 500 }, (_, i) => glyph(`han${i}`, 0x4e00 + i, base.contours))];
    const many = project(manyGlyphs);
    many.variationSequences = Array.from({ length: 10_000 }, (_, i) => ({
      base: 0x4e00 + (i % 500),
      selector: 0xe0100 + Math.floor(i / 500),
      glyph: i % 2 === 0 ? "uni845B.v1" : null,
    }));
    const t0 = performance.now();
    const big = compileTTF(many);
    const bigRead = readFont(big.bytes);
    const elapsed = performance.now() - t0;
    const cmapBytes = readSfntTables(big.bytes).tables.find((t) => t.tag === "cmap")!.data.length;
    assert.equal(big.report.validation?.ok, true);
    assert.equal(bigRead.project.variationSequences?.length, 10_000);
    assert.ok(elapsed < 5000, `10k UVS round-trip took ${elapsed}ms`);
    console.log(`UVS 10k metrics: cmap=${cmapBytes} bytes, round-trip=${Math.round(elapsed)}ms`);
  });

  it("round-trips vertical kerning (vkrn) and MVAR vertical metrics across variable fonts", () => {
    const font = project([
      glyph("uni4E00", 0x4e00, [rect(50, 200, 950, 300)], { advanceWidth: 1000 }),
      glyph("uni4E8C", 0x4e8c, [rect(50, 100, 950, 400)], { advanceWidth: 1000 }),
    ]);
    font.verticalText = true;
    font.metrics.lines = { vhea: { ascender: 500, descender: -500, lineGap: 0 } };
    font.verticalKerning = [{ left: "uni4E00", right: "uni4E8C", value: -50, exception: true }];
    font.axes = [{ tag: "wght", name: "Weight", min: 400, default: 400, max: 700 }];
    const boldMetrics = { ...font.metrics, lines: { vhea: { ascender: 600, descender: -400, lineGap: 40 } } };
    font.masters = [
      { id: "w400", name: "Regular", location: { wght: 400 }, metrics: font.metrics },
      { id: "w700", name: "Bold", location: { wght: 700 }, metrics: boldMetrics, verticalKerning: [{ left: "uni4E00", right: "uni4E8C", value: -120, exception: true }] },
    ];
    for (const g of Object.values(font.glyphs)) {
      g.layers = {
        w700: { advanceWidth: g.advanceWidth, contours: g.name === "uni4E00" ? [rect(50, 180, 950, 320)] : g.contours, anchors: [], components: [] },
      };
    }
    const compiled = compileVariableTTF(font);
    assert.equal(compiled.report.validation?.ok, true);
    const { project: back } = readFont(compiled.bytes);
    assert.deepEqual(back.verticalKerning, [{ left: "uni4E00", right: "uni4E8C", value: -50, exception: true }]);
    const bold = back.masters.find((m) => m.location.wght === 700)!;
    assert.deepEqual(bold.verticalKerning, [{ left: "uni4E00", right: "uni4E8C", value: -120, exception: true }]);
    assert.deepEqual(back.metrics.lines?.vhea, { ascender: 500, descender: -500, lineGap: 0 });
    assert.deepEqual(bold.metrics.lines?.vhea, { ascender: 600, descender: -400, lineGap: 40 });
  });

  it("emits and round-trips explicit GDEF glyph categories including base combining characters and components", () => {
    const font = project([
      glyph("macroncomb", 0x0304, [rect(100, 650, 900, 720)], { advanceWidth: 1024, category: "base" }),
      glyph("dotbelow.low", null, [rect(200, -180, 320, -60)], { advanceWidth: 0, category: "mark" }),
      glyph("f_i", null, [rect(50, 0, 500, 700)], { advanceWidth: 550, category: "ligature" }),
      glyph("part.stem", null, [rect(0, 0, 80, 700)], { advanceWidth: 0, category: "component" }),
    ]);
    const compiled = compileTTF(font);
    const tables = readSfntTables(compiled.bytes);
    assert.ok(tables.tables.some((t) => t.tag === "GDEF"), "expected GDEF table when explicit categories exist");
    const { project: back } = readFont(compiled.bytes);
    assert.equal(back.glyphs.macroncomb.category, "base");
    assert.equal(back.glyphs["dotbelow.low"].category, "mark");
    assert.equal(back.glyphs.f_i.category, "ligature");
    assert.equal(back.glyphs["part.stem"].category, "component");
    assert.equal(back.glyphs.macroncomb.advanceWidth, 1024);

    // Explicit table GDEF in feature code wins over glyph.category
    const overridden = compileTTF(font, { features: "table GDEF {\n  GlyphClassDef , , [macroncomb], ;\n} GDEF;" });
    const { project: overriddenBack } = readFont(overridden.bytes);
    assert.equal(overriddenBack.glyphs.macroncomb.category, "mark");
  });

  it("round-trips underline, strikeout, sub/superscript, familyClass, OS/2 ranges, and MVAR deltas", () => {
    const baseMetrics = {
      unitsPerEm: 2048,
      ascender: 1600,
      descender: -400,
      capHeight: 1400,
      xHeight: 1000,
      baseline: 0,
      italicAngle: 0,
      lineGap: 0,
      underlinePosition: -67,
      underlineThickness: 150,
      strikeoutSize: 140,
      strikeoutPosition: 671,
      subscriptXSize: 1300,
      subscriptYSize: 1200,
      subscriptXOffset: 10,
      subscriptYOffset: 140,
      superscriptXSize: 1433,
      superscriptYSize: 1200,
      superscriptXOffset: 0,
      superscriptYOffset: 700,
    };
    const boldMetrics = { ...baseMetrics, underlinePosition: -120, underlineThickness: 200 };
    const font = project([
      glyph("A", 0x41, [rect(50, 0, 950, 1400)], {
        advanceWidth: 1000,
        layers: { w700: { advanceWidth: 1100, contours: [rect(50, 0, 1050, 1400)], anchors: [] } },
      }),
      glyph("Omega", 0x03a9, [rect(50, 0, 950, 1400)], {
        advanceWidth: 1000,
        layers: { w700: { advanceWidth: 1100, contours: [rect(50, 0, 1050, 1400)], anchors: [] } },
      }),
    ]);
    font.metrics = baseMetrics;
    font.familyClass = 2053;
    font.codePageRanges = [0, 62, 63];
    font.unicodeRanges = [0, 7];
    font.axes = [{ tag: "wght", name: "Weight", min: 400, default: 400, max: 700 }];
    font.masters = [
      { id: "w400", name: "Regular", location: { wght: 400 }, metrics: baseMetrics },
      { id: "w700", name: "Bold", location: { wght: 700 }, metrics: boldMetrics },
    ];
    const compiled = compileVariableTTF(font);
    const { project: back } = readFont(compiled.bytes);
    assert.equal(back.metrics.underlinePosition, -67);
    assert.equal(back.metrics.underlineThickness, 150);
    assert.equal(back.metrics.strikeoutSize, 140);
    assert.equal(back.metrics.strikeoutPosition, 671);
    assert.equal(back.metrics.superscriptXSize, 1433);
    assert.equal(back.familyClass, 2053);
    assert.deepEqual(back.codePageRanges, [0, 62, 63]);
    assert.deepEqual(back.unicodeRanges, [0, 7]);
    const bold = back.masters.find((m) => m.location.wght === 700)!;
    assert.equal(bold.metrics.underlinePosition, -120);
    assert.equal(bold.metrics.underlineThickness, 200);

    // Without explicit codePageRanges, one stray Greek letter (Omega) must not claim Greek code page (bit 3).
    const auto = project([glyph("A", 0x41, [rect(50, 0, 550, 700)]), glyph("Omega", 0x03a9, [rect(50, 0, 550, 700)])]);
    const autoBack = readFont(compileTTF(auto).bytes).project;
    assert.ok(!autoBack.codePageRanges?.includes(3));
  });

  it("round-trips localized names in format 0, format 1 langTag, and variable axis/instance labels", () => {
    const font = project([
      glyph("A", 0x41, [rect(50, 0, 550, 700)], {
        layers: { w700: { advanceWidth: 650, contours: [rect(50, 0, 600, 700)], anchors: [] } },
      }),
    ]);
    font.localizedNames = [
      { nameID: 1, language: "ja", value: "IPAゴシック" },
      { nameID: 1, language: "zh-Hans", value: "文泉驿正黑" },
      { nameID: 1, language: "tr", value: "Kesit Şık" },
      { nameID: 1, language: "tok", value: "sitelen pona" },
    ];
    font.axes = [{ tag: "wght", name: "Weight", localizedNames: { ja: "太さ" }, min: 400, default: 400, max: 700 }];
    font.instances = [{ name: "Bold", localizedNames: { ja: "ボールド" }, location: { wght: 700 } }];
    font.masters = [
      { id: "w400", name: "Regular", location: { wght: 400 }, metrics: font.metrics },
      { id: "w700", name: "Bold", location: { wght: 700 }, metrics: font.metrics },
    ];
    const compiled = compileVariableTTF(font);
    const nameData = readSfntTables(compiled.bytes).tables.find((t) => t.tag === "name")!.data;
    const nameView = new DataView(nameData.buffer, nameData.byteOffset, nameData.byteLength);
    assert.equal(nameView.getUint16(0), 1, "custom BCP-47 tag requires format 1 name table");
    const { project: back } = readFont(compiled.bytes);
    const hasName = (lang: string, value: string) => back.localizedNames?.some((n) => n.nameID === 1 && n.language === lang && n.value === value);
    assert.ok(hasName("ja", "IPAゴシック"));
    assert.ok(hasName("zh-Hans", "文泉驿正黑"));
    assert.ok(hasName("tr", "Kesit Şık"));
    assert.ok(hasName("tok", "sitelen pona"));
    assert.equal(back.axes[0].localizedNames?.ja, "太さ");
    assert.equal(back.instances?.[0].localizedNames?.ja, "ボールド");
  });

  it("keeps script-scoped and conflicting mkmk lookups as FEA instead of flattening into anchors", () => {
    const font = project([
      glyph("A", 0x41, [rect(50, 0, 550, 700)]),
      glyph("circumflexcomb", 0x0302, [rect(100, 720, 300, 820)], { advanceWidth: 0, category: "mark" }),
      glyph("gravecomb", 0x0300, [rect(100, 840, 300, 940)], { advanceWidth: 0, category: "mark" }),
    ]);
    const fea = [
      "languagesystem DFLT dflt;",
      "languagesystem latn dflt;",
      "markClass gravecomb <anchor 0 840> @TOP;",
      "feature mkmk {",
      "  script DFLT;",
      "  pos mark circumflexcomb <anchor -403 306> mark @TOP;",
      "  script latn;",
      "  language dflt exclude_dflt;",
      "  pos mark circumflexcomb <anchor -162 424> mark @TOP;",
      "} mkmk;",
    ].join("\n");
    const compiled = compileTTF(font, { features: fea, includeKerning: false, includeMarks: false });
    assert.deepEqual(compiled.report.unsupportedFeatures, []);
    const { project: back } = readFont(compiled.bytes);
    const header = back.rawFeaHeader ?? "";
    assert.match(header, /feature mkmk/);
    assert.match(header, /-403 306/);
    assert.match(header, /-162 424/);
    assert.equal(back.features.find((f) => f.tag === "mkmk")?.enabled, false);
  });
});
