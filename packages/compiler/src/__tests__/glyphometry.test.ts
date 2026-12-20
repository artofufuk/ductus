// Cross-checks compiled fonts with artofufuk/glyphometry, an independent C++20
// reader with exact rational arithmetic. Set GLYPHOMETRY_BUILD_DIR to a
// glyphometry CMake build directory (with glyphometry-glyph-info) to run it:
//
//   cmake -S ../glyphometry -B ../glyphometry/build -DGLYPHOMETRY_BUILD_CLI=ON
//   cmake --build ../glyphometry/build --target glyphometry_glyph_info
//   GLYPHOMETRY_BUILD_DIR=../glyphometry/build npm test --workspace=@ductus/compiler
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { FontProject, GlyphContour, GlyphData, GlyphNode } from "@ductus/shared";
import { compileOTF, compileTTF, readSfntTables } from "../index.js";

const buildDir = process.env.GLYPHOMETRY_BUILD_DIR ? resolve(process.env.GLYPHOMETRY_BUILD_DIR) : "";
const glyphInfo = buildDir ? join(buildDir, "glyphometry-glyph-info") : "";
const available = glyphInfo !== "" && existsSync(glyphInfo);
const options = available ? {} : { skip: "set GLYPHOMETRY_BUILD_DIR to a glyphometry build with glyphometry-glyph-info" };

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
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const lsb: number[] = [];
  for (let i = 0; i + 4 <= data.length; i += 4) lsb.push(view.getInt16(i + 2));
  return { lsb, glyphs: lsb.length };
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
});
