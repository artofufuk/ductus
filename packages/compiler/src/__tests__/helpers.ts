// Shared fixtures for the compiler tests.
import { execFileSync } from "node:child_process";
import type { FontProject, GlyphContour, GlyphData, GlyphNode } from "@ductus/shared";

export function hasPythonFontTools(): boolean {
  try {
    execFileSync("python3", ["-c", "import fontTools"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}
const FONTTOOLS = hasPythonFontTools();
/** Test options that skip a test when python3 with fontTools is missing. */
export const needsFontTools = FONTTOOLS ? {} : { skip: "python3 with fontTools is not installed" };

export function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export function line(x: number, y: number): GlyphNode {
  return { x, y, inX: x, inY: y, outX: x, outY: y, degree: 1 };
}

export function rect(x0: number, y0: number, x1: number, y1: number): GlyphContour {
  return { closed: true, nodes: [line(x0, y0), line(x1, y0), line(x1, y1), line(x0, y1)] };
}

export const K = 0.5522847498;
export function ellipse(cx: number, cy: number, rx: number, ry: number): GlyphContour {
  return {
    closed: true,
    nodes: [
      { x: cx + rx, y: cy, inX: cx + rx, inY: cy - ry * K, outX: cx + rx, outY: cy + ry * K, degree: 3 },
      { x: cx, y: cy + ry, inX: cx + rx * K, inY: cy + ry, outX: cx - rx * K, outY: cy + ry, degree: 3 },
      { x: cx - rx, y: cy, inX: cx - rx, inY: cy + ry * K, outX: cx - rx, outY: cy - ry * K, degree: 3 },
      { x: cx, y: cy - ry, inX: cx - rx * K, inY: cy - ry, outX: cx + rx * K, outY: cy - ry, degree: 3 },
    ],
  };
}

export function glyph(name: string, unicode: number | null, contours: GlyphContour[], extra: Partial<GlyphData> = {}): GlyphData {
  return { name, unicode, status: "draft", advanceWidth: 600, contours, anchors: [], components: [], ...extra };
}

export function project(glyphs: GlyphData[], upm = 1000): FontProject {
  const metrics = { unitsPerEm: upm, ascender: 800, descender: -200, capHeight: 700, xHeight: 500, baseline: 0, italicAngle: 0, lineGap: 0 };
  return {
    schemaVersion: "1.0",
    id: "formats",
    familyName: "Formats Test",
    styleName: "Regular",
    postscriptName: "FormatsTest-Regular",
    versionMajor: 2,
    versionMinor: 1,
    metrics,
    axes: [],
    masters: [{ id: "m0", name: "Regular", location: {}, metrics }],
    activeMasterId: "m0",
    glyphs: Object.fromEntries(glyphs.map((g) => [g.name, g])),
    kerning: [{ left: "A", right: "V", value: -60 }],
    kerningClasses: { left: {}, right: {} },
    features: [],
  };
}

export function sampleProject(upm = 1000): FontProject {
  return project(
    [
      glyph("A", 0x41, [rect(0, 0, 500, 700)]),
      glyph("V", 0x56, [rect(0, 0, 520, 700)]),
      glyph("O", 0x4f, [ellipse(350, 350, 300, 360), { ...ellipse(350, 350, 200, 250), nodes: ellipse(350, 350, 200, 250).nodes.slice().reverse().map((n) => ({ ...n, inX: n.outX, inY: n.outY, outX: n.inX, outY: n.inY })) }]),
      glyph("f", 0x66, [rect(0, 0, 100, 700)]),
      glyph("i", 0x69, [rect(0, 0, 100, 500)]),
      glyph("l", 0x6c, [rect(0, 0, 100, 750)]),
      glyph("fi", null, [rect(0, 0, 300, 700)]),
      glyph("f_f_i", null, [rect(0, 0, 400, 700)]),
      glyph("i.loclTRK", null, [rect(0, 0, 100, 600)]),
      glyph("a", 0x61, [rect(0, 0, 400, 500)]),
      glyph("a.sc", null, [rect(0, 0, 450, 550)]),
      glyph("b", 0x62, [rect(0, 0, 410, 700)]),
      glyph("b.sc", null, [rect(0, 0, 460, 560)]),
      glyph("Adieresis", 0xc4, [], { components: [{ baseGlyph: "A", xOffset: 0, yOffset: 0 }, { baseGlyph: "i", xOffset: 50, yOffset: 800, xScale: 0.5, yScale: 0.2 }] }),
    ],
    upm
  );
}

export const FEA = `
languagesystem DFLT dflt;
languagesystem latn dflt;
languagesystem latn TRK;
@LOWER = [a b];
@SC = [a.sc b.sc];
feature liga {
  sub f f i by f_f_i;
  sub f i by fi;
} liga;
feature smcp {
  sub @LOWER by @SC;
} smcp;
feature locl {
  script latn;
  language TRK;
  sub i by i.loclTRK;
} locl;
feature calt {
  sub a by b;
  script latn;
  language TRK exclude_dflt;
  sub b by a;
} calt;
feature kern {
  pos A V -60;
} kern;
`;
