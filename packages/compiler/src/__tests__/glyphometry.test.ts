// Cross-checks compiled fonts with artofufuk/glyphometry, an independent C++20
// reader with exact rational arithmetic. Set GLYPHOMETRY_BUILD_DIR to a
// glyphometry CMake build directory (with glyphometry-glyph-info) to run it:
//
//   cmake -S ../glyphometry -B ../glyphometry/build -DGLYPHOMETRY_BUILD_CLI=ON
//   cmake --build ../glyphometry/build --target glyphometry_glyph_info glyphometry_layout_info glyphometry_shape glyphometry_cli
//   GLYPHOMETRY_BUILD_DIR=../glyphometry/build npm test --workspace=@ductus/compiler
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { FontProject, GlyphContour, GlyphData, GlyphNode } from "@ductus/shared";
import { compileOTF, compileTTF, compileVariableTTF, readSfntTables } from "../index.js";
import { resolveOrderedGlyphs } from "../glyphs/order.js";
import { needsFontTools, variableProject } from "./helpers.js";

const buildDir = process.env.GLYPHOMETRY_BUILD_DIR ? resolve(process.env.GLYPHOMETRY_BUILD_DIR) : "";
const glyphInfo = buildDir ? join(buildDir, "glyphometry-glyph-info") : "";
const available = glyphInfo !== "" && existsSync(glyphInfo);
const options = available ? {} : { skip: "set GLYPHOMETRY_BUILD_DIR to a glyphometry build with glyphometry-glyph-info" };
const layoutInfo = buildDir ? join(buildDir, "glyphometry-layout-info") : "";
const layoutOptions =
  layoutInfo !== "" && existsSync(layoutInfo)
    ? {}
    : { skip: "set GLYPHOMETRY_BUILD_DIR to a glyphometry build with glyphometry-layout-info" };

const cli = buildDir ? join(buildDir, "glyphometry") : "";
const variableOptions =
  cli === "" || !existsSync(cli)
    ? { skip: "set GLYPHOMETRY_BUILD_DIR to a glyphometry build with the glyphometry command" }
    : needsFontTools.skip
      ? { skip: "python3 with fontTools is not installed" }
      : {};

function line(x: number, y: number): GlyphNode {
  return { x, y, inX: x, inY: y, outX: x, outY: y, degree: 1 };
}
function rect(x0: number, y0: number, x1: number, y1: number, ccw = true): GlyphContour {
  const nodes = [line(x0, y0), line(x1, y0), line(x1, y1), line(x0, y1)];
  return { closed: true, nodes: ccw ? nodes : [nodes[0], nodes[3], nodes[2], nodes[1]] };
}
const K = 0.5522847498;
function ellipse(cx: number, cy: number, rx: number, ry: number, ccw = true): GlyphContour {
  const nodes: GlyphNode[] = [
    { x: cx + rx, y: cy, inX: cx + rx, inY: cy - ry * K, outX: cx + rx, outY: cy + ry * K, degree: 3 },
    { x: cx, y: cy + ry, inX: cx + rx * K, inY: cy + ry, outX: cx - rx * K, outY: cy + ry, degree: 3 },
    { x: cx - rx, y: cy, inX: cx - rx, inY: cy + ry * K, outX: cx - rx, outY: cy - ry * K, degree: 3 },
    { x: cx, y: cy - ry, inX: cx - rx * K, inY: cy - ry, outX: cx + rx * K, outY: cy - ry, degree: 3 },
  ];
  if (ccw) return { closed: true, nodes };
  const rev = nodes.slice().reverse().map((n) => ({ ...n, inX: n.outX, inY: n.outY, outX: n.inX, outY: n.inY }));
  return { closed: true, nodes: rev };
}

function g(name: string, unicode: number, contours: GlyphContour[]): GlyphData {
  return { name, unicode, status: "draft", advanceWidth: 700, contours, anchors: [], components: [] };
}

function project(): FontProject {
  const metrics = { unitsPerEm: 1000, ascender: 800, descender: -200, capHeight: 700, xHeight: 500, baseline: 0, italicAngle: 0, lineGap: 0 };
  const quad: GlyphContour = {
    closed: true,
    nodes: [
      { x: 500, y: 0, inX: 500, inY: 0, outX: 250, outY: 400, degree: 2 },
      { x: 0, y: 0, inX: 0, inY: 0, outX: 0, outY: 0, degree: 1 },
    ],
  };
  const glyphs = [
    g("O", 0x4f, [ellipse(350, 350, 300, 360.4), ellipse(350, 350, 200, 250, false)]),
    g("D", 0x44, [rect(50, 0, 600, 700), rect(150, 100, 500, 600, false)]),
    g("Q", 0x51, [quad]),
    g("e", 0x65, [ellipse(250, 250, 233.3, 250.7)]),
  ];
  return {
    schemaVersion: "1.0",
    id: "gm",
    familyName: "Glyphometry Check",
    styleName: "Regular",
    postscriptName: "GlyphometryCheck-Regular",
    versionMajor: 1,
    versionMinor: 0,
    metrics,
    axes: [],
    masters: [{ id: "m0", name: "Regular", location: {}, metrics }],
    activeMasterId: "m0",
    glyphs: Object.fromEntries(glyphs.map((x) => [x.name, x])),
    kerning: [],
    kerningClasses: { left: {}, right: {} },
    features: [],
  };
}

function rational(text: string): number {
  const [n, d] = text.split("/");
  return d === undefined ? Number(n) : Number(n) / Number(d);
}

interface GlyphReport {
  name: string;
  directions: string | null;
  bounds: [number, number, number, number] | null;
}

function inspect(font: string, gid: number): GlyphReport {
  const out = execFileSync(glyphInfo, [font, String(gid)]).toString();
  const name = /^glyph \d+ \((.*)\), /m.exec(out)?.[1] ?? "";
  const dir = /^directions: (\w+)/m.exec(out)?.[1] ?? null;
  const b = /^bounds \(exact\): x (\S+) \.\. (\S+), y (\S+) \.\. (\S+)$/m.exec(out);
  return {
    name,
    directions: dir,
    bounds: b ? [rational(b[1]), rational(b[3]), rational(b[2]), rational(b[4])] : null,
  };
}

function hmtx(font: Uint8Array): { lsb: number[]; glyphs: number } {
  const { tables } = readSfntTables(font);
  const data = tables.find((t) => t.tag === "hmtx")!.data;
  const hhea = tables.find((t) => t.tag === "hhea")!.data;
  const maxp = tables.find((t) => t.tag === "maxp")!.data;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const hheaView = new DataView(hhea.buffer, hhea.byteOffset, hhea.byteLength);
  const maxpView = new DataView(maxp.buffer, maxp.byteOffset, maxp.byteLength);
  const longCount = hheaView.getUint16(34);
  const glyphCount = maxpView.getUint16(4);
  const lsb: number[] = [];
  for (let gid = 0; gid < glyphCount; gid++) {
    lsb.push(gid < longCount ? view.getInt16(gid * 4 + 2) : view.getInt16(longCount * 4 + (gid - longCount) * 2));
  }
  return { lsb, glyphs: glyphCount };
}

describe("glyphometry reads ductus fonts", () => {
  it("TrueType: clockwise outer contours and exact bounds inside the stored boxes", options, () => {
    const dir = mkdtempSync(join(tmpdir(), "ductus-gm-"));
    try {
      const { bytes } = compileTTF(project());
      const file = join(dir, "font.ttf");
      writeFileSync(file, bytes);
      const { lsb, glyphs } = hmtx(bytes);
      for (let gid = 2; gid < glyphs; gid++) {
        const r = inspect(file, gid);
        assert.equal(r.directions, "truetype", `${r.name} directions`);
        assert.ok(r.bounds, `${r.name} bounds`);
        // glyf boxes enclose the control points, so they enclose the curve too.
        assert.ok(lsb[gid] <= r.bounds[0] + 1e-9, `${r.name} lsb ${lsb[gid]} > ${r.bounds[0]}`);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("CFF: counter-clockwise outer contours and lsb equal to floor of the exact bounds", options, () => {
    const dir = mkdtempSync(join(tmpdir(), "ductus-gm-"));
    try {
      const { bytes } = compileOTF(project());
      const file = join(dir, "font.otf");
      writeFileSync(file, bytes);
      const { lsb, glyphs } = hmtx(bytes);
      for (let gid = 2; gid < glyphs; gid++) {
        const r = inspect(file, gid);
        assert.equal(r.directions, "postscript", `${r.name} directions`);
        assert.ok(r.bounds, `${r.name} bounds`);
        assert.equal(lsb[gid], Math.floor(r.bounds[0]), `${r.name} lsb`);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("GSUB and GPOS: every ligature and sampled kerning pair as defined, past 64 KB", layoutOptions, () => {
    const N = 600;
    const name = (i: number) => `g${String(i).padStart(3, "0")}`;
    let seed = 11;
    const rnd = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const p = project();
    for (let i = 0; i < N; i++) p.glyphs[name(i)] = g(name(i), 0xe000 + i, [rect(50, 0, 500, 700)]);
    const left: Record<string, string[]> = {};
    const right: Record<string, string[]> = {};
    for (let c = 0; c < 150; c++) {
      left[`@MMK_L_${c}`] = [name(2 * c), name(2 * c + 1)];
      right[`@MMK_R_${c}`] = [name(2 * c + 1), name(2 * c + 2)];
    }
    p.kerningClasses = { left, right };
    const classValue = new Map<string, number>();
    for (let a = 0; a < 150; a++) {
      for (let b = 0; b < 150; b++) {
        const v = Math.floor(rnd() * 41) - 20;
        if (v === 0) continue;
        p.kerning.push({ left: `@MMK_L_${a}`, right: `@MMK_R_${b}`, value: v });
        classValue.set(`${a},${b}`, v);
      }
    }
    const pairValue = new Map<string, number>();
    while (pairValue.size < 20000) {
      const a = Math.floor(rnd() * N);
      const b = Math.floor(rnd() * N);
      if (pairValue.has(`${a},${b}`)) continue;
      const v = 21 + Math.floor(rnd() * 50);
      pairValue.set(`${a},${b}`, v);
      p.kerning.push({ left: name(a), right: name(b), value: v });
    }
    // The first class listing a glyph wins, as in the compiler; classes are sorted by name.
    const classOf = (classes: Record<string, string[]>, i: number) => {
      const owner = Object.keys(classes)
        .sort()
        .find((c) => classes[c].includes(name(i)));
      return owner === undefined ? -1 : Number(owner.split("_").pop());
    };
    const expectedKern = (a: number, b: number) =>
      pairValue.get(`${a},${b}`) ?? classValue.get(`${classOf(left, a)},${classOf(right, b)}`) ?? 0;

    const fea = ["languagesystem DFLT dflt;", "languagesystem latn dflt;", "languagesystem latn TRK;", "feature liga {"];
    const ligatures = new Map<string, number>();
    for (let a = 0; a < N; a++) {
      for (let k = 0; k < 20; k++) {
        const b = (a + k + 1) % N;
        const out = (a * 7 + k) % N;
        ligatures.set(`${a} ${b}`, out);
        fea.push(`  sub ${name(a)} ${name(b)} by ${name(out)};`);
      }
    }
    fea.push("} liga;", "feature locl {", "  script latn;", "  language TRK;", "  sub g010 by g011;", "} locl;");

    const dir = mkdtempSync(join(tmpdir(), "ductus-gm-"));
    try {
      const gid = resolveOrderedGlyphs(p).map((x) => x.name);
      const id = (i: number) => gid.indexOf(name(i));
      for (const [format, bytes] of [
        ["ttf", compileTTF(p, { features: fea.join("\n") }).bytes],
        ["otf", compileOTF(p, { features: fea.join("\n") }).bytes],
      ] as const) {
        const file = join(dir, `font.${format}`);
        writeFileSync(file, bytes);
        const both = execFileSync(layoutInfo, [file, "GSUB"], { maxBuffer: 1 << 26 }).toString().split("\n");
        const gsub = both.slice(0, both.indexOf("table GPOS"));
        assert.ok(gsub.includes("language latn TRK  required - features 0 1"), `${format}: latn TRK`);
        const ligaLookup = Number(/^feature \d+ liga lookups (\d+)$/m.exec(gsub.join("\n"))![1]);
        assert.match(gsub.find((l) => l.startsWith(`lookup ${ligaLookup} `))!, /type 4 .* extension$/);
        const got = new Map<string, number>();
        for (const l of gsub) {
          const m = /^ligature (\d+) (\d+) (\d+) -> (\d+)$/.exec(l);
          if (m && Number(m[1]) === ligaLookup) got.set(`${m[2]} ${m[3]}`, Number(m[4]));
        }
        assert.equal(got.size, ligatures.size, `${format}: ligature count`);
        for (const [key, out] of ligatures) {
          const [a, b] = key.split(" ").map(Number);
          assert.equal(got.get(`${id(a)} ${id(b)}`), id(out), `${format}: ${key}`);
        }
        assert.ok(gsub.some((l) => /^single \d+ /.test(l) && l.endsWith(` ${id(10)} ${id(11)}`)), `${format}: locl`);

        const pairs: [number, number][] = [];
        for (let i = 0; i < 2000; i++) pairs.push([Math.floor(rnd() * N), Math.floor(rnd() * N)]);
        for (const key of [...pairValue.keys()].slice(0, 500)) pairs.push(key.split(",").map(Number) as [number, number]);
        const input = pairs.map(([a, b]) => `${id(a)} ${id(b)}`).join("\n");
        const all = execFileSync(layoutInfo, [file, "GPOS", "-"], { input, maxBuffer: 1 << 26 }).toString().split("\n");
        const gpos = all.slice(all.indexOf("table GPOS"));
        assert.match(gpos.find((l) => l.startsWith("lookup 0 "))!, /type 2 .* extension$/);
        const values = gpos.filter((l) => l.startsWith("pair 0 "));
        assert.equal(values.length, pairs.length);
        pairs.forEach(([a, b], i) => {
          const fields = values[i].split(" ");
          const advance = fields[4] === "none" ? 0 : Number(fields[6]);
          assert.equal(advance, expectedKern(a, b), `${format}: ${name(a)} ${name(b)}`);
        });
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("glyphometry reads ductus variable fonts", () => {
  it("instances agree with fontTools' instancer: rounded exact control boxes and advances", variableOptions, () => {
    const p = variableProject(31);
    const dir = mkdtempSync(join(tmpdir(), "ductus-glyphometry-vf-"));
    try {
      const file = join(dir, "vf.ttf");
      writeFileSync(file, compileVariableTTF(p).bytes);
      const names = resolveOrderedGlyphs(p).map((x) => x.name);
      // Normalized coordinates on dyadic steps, exact in F2Dot14, so that
      // fontTools and glyphometry interpolate at the same location.
      const locations = [
        { wght: 400 + (500 * 3) / 8, wdth: 100 },
        { wght: 400 - (300 * 5) / 8, wdth: 100 },
        { wght: 400 + (500 * 7) / 16, wdth: 100 - (25 * 3) / 4 },
        { wght: 900, wdth: 100 - 25 / 8 },
        { wght: 400 + 500 / 4, wdth: 75 },
      ];
      const half = (v: [bigint, bigint]) => {
        // round(n / d) with halves up, as fontTools' otRound
        const [n, d] = v;
        const q = (2n * n + d) / (2n * d);
        return Number(2n * n + d < 0n && (2n * n + d) % (2n * d) !== 0n ? q - 1n : q);
      };
      const rational = (text: string): [bigint, bigint] => {
        const [n, d] = text.split("/");
        return [BigInt(n), BigInt(d ?? "1")];
      };
      const ours: string[] = [];
      for (const loc of locations) {
        for (let gid = 0; gid < names.length; gid++) {
          const args = ["instance", file, String(gid), "--at", `wght=${loc.wght}`, "--at", `wdth=${loc.wdth}`, "--json"];
          const info = JSON.parse(execFileSync(cli, args).toString()) as { advance: string; contours: string[][][][] };
          const xs: number[] = [];
          const ys: number[] = [];
          for (const contour of info.contours) {
            for (const segment of contour) {
              for (const [x, y] of segment) {
                xs.push(half(rational(x)));
                ys.push(half(rational(y)));
              }
            }
          }
          const box = xs.length > 0 ? [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)].join(" ") : "empty";
          ours.push(`${loc.wght} ${loc.wdth} ${names[gid]} ${half(rational(info.advance))} ${box}`);
        }
      }
      const script = `
import sys, json
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont
path, locations = sys.argv[1], json.loads(sys.argv[2])
for loc in locations:
    inst = instantiateVariableFont(TTFont(path), loc)
    glyf = inst["glyf"]
    for name in inst.getGlyphOrder():
        g = glyf[name]
        g.recalcBounds(glyf)
        box = "empty" if g.numberOfContours == 0 else "%d %d %d %d" % (g.xMin, g.yMin, g.xMax, g.yMax)
        print("%s %s %s %d %s" % (json.dumps(loc["wght"]), json.dumps(loc["wdth"]), name, inst["hmtx"][name][0], box))
`;
      const theirs = execFileSync("python3", ["-c", script, file, JSON.stringify(locations)]).toString().trim().split("\n");
      // JSON numbers print as 637.5 in both languages; integers as 900.
      const norm = (line: string) => line.replace(/^(\S+) (\S+)/, (_, a, b) => `${Number(a)} ${Number(b)}`);
      assert.equal(theirs.length, ours.length);
      for (let i = 0; i < ours.length; i++) {
        const a = norm(ours[i]).split(" ");
        const b = norm(theirs[i]).split(" ");
        // A composite's components are offset by rounded deltas in fontTools,
        // so its exact box can round differently by one unit.
        const slack = a[2] === "comp" ? 1 : 0;
        assert.equal(a.slice(0, 4).join(" "), b.slice(0, 4).join(" "), `${ours[i]} / ${theirs[i]}`);
        assert.equal(a.length, b.length, `${ours[i]} / ${theirs[i]}`);
        if (a[4] === "empty" || b[4] === "empty") {
          assert.equal(a[4], b[4], `${ours[i]} / ${theirs[i]}`);
          continue;
        }
        for (let k = 4; k < a.length; k++) {
          assert.ok(Math.abs(Number(a[k]) - Number(b[k])) <= slack, `${ours[i]} / ${theirs[i]}`);
        }
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

const shapeTool = buildDir ? join(buildDir, "glyphometry-shape") : "";
const shapeOptions =
  shapeTool !== "" && existsSync(shapeTool)
    ? {}
    : { skip: "set GLYPHOMETRY_BUILD_DIR to a glyphometry build with glyphometry-shape" };

describe("glyphometry shapes ductus fonts", () => {
  // Text set through the compiled GSUB, GPOS and GDEF by glyphometry's
  // shaper, which matches HarfBuzz: ligatures, kerning and stacked marks.
  it("applies ligatures, kerning and mark attachment as compiled", shapeOptions, () => {
    const anchor = (name: string, x: number, y: number) => ({ name, x, y });
    const square = (x0: number, y0: number, x1: number, y1: number) => rect(x0, y0, x1, y1);
    const glyphs = [
      { ...g(".notdef", 0, [square(50, 0, 450, 700)]), unicode: null },
      { ...g("a", 0x61, [square(50, 0, 450, 500)]), anchors: [anchor("top", 250, 520), anchor("bottom", 250, 0)] },
      { ...g("o", 0x6f, [square(40, 0, 460, 500)]), anchors: [anchor("top", 260, 530)] },
      g("f", 0x66, [square(60, 0, 300, 700)]),
      g("i", 0x69, [square(80, 0, 200, 500)]),
      { ...g("f_i", 0, [square(60, 0, 560, 700)]), unicode: null },
      { ...g("acutecomb", 0x301, [square(-100, 550, 50, 700)]), advanceWidth: 0, anchors: [anchor("_top", -20, 540), anchor("top", -10, 720)] },
      { ...g("gravecomb", 0x300, [square(-120, 560, 30, 700)]), advanceWidth: 0, anchors: [anchor("_top", -40, 550), anchor("top", -30, 730)] },
      { ...g("dotbelowcomb", 0x323, [square(-60, -150, 20, -60)]), advanceWidth: 0, anchors: [anchor("_bottom", -20, -10)] },
    ] as GlyphData[];
    const p = project();
    p.glyphs = Object.fromEntries(glyphs.map((x) => [x.name, x]));
    p.kerning = [{ left: "a", right: "o", value: -20 }];
    const features = "languagesystem DFLT dflt;\nlanguagesystem latn dflt;\nfeature liga {\n  sub f i by f_i;\n} liga;\n";

    const dir = mkdtempSync(join(tmpdir(), "ductus-shape-"));
    try {
      for (const [format, bytes] of [
        ["ttf", compileTTF(p, { features }).bytes],
        ["otf", compileOTF(p, { features }).bytes],
      ] as const) {
        const file = join(dir, `font.${format}`);
        writeFileSync(file, bytes);
        const shape = (text: string) =>
          execFileSync(shapeTool, [file, text, "--script", "latn"])
            .toString()
            .trim()
            .split("\n")
            .map((l) => {
              const [, name, cluster, xa, , xo, yo] = l.split(" ");
              return { name, cluster: Number(cluster), xa: Number(xa), xo: Number(xo), yo: Number(yo) };
            });
        // Ligature with one cluster, then kerning of a before o.
        const fio = shape("fiao");
        assert.deepEqual(fio.map((x) => x.name), ["f_i", "a", "o"], format);
        assert.deepEqual(fio.map((x) => x.cluster), [0, 2, 3], format);
        assert.equal(fio[1].xa, 700 - 20, `${format}: kerning`);
        // Acute on a's top anchor, grave stacked on the acute (mkmk), marks
        // without advance and in the base's cluster.
        const stack = shape("a\u0301\u0300");
        const acute = { x: 250 - -20 - 700, y: 520 - 540 };
        assert.deepEqual(stack.map((x) => x.xa), [700, 0, 0], format);
        assert.deepEqual(stack.map((x) => x.cluster), [0, 0, 0], format);
        assert.deepEqual([stack[1].xo, stack[1].yo], [acute.x, acute.y], `${format}: mark`);
        assert.deepEqual([stack[2].xo, stack[2].yo], [acute.x + -10 - -40, acute.y + 720 - 550], `${format}: mkmk`);
        const below = shape("a\u0323");
        assert.deepEqual([below[1].xo, below[1].yo], [250 - -20 - 700, 0 - -10], `${format}: bottom`);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
