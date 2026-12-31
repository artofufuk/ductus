// Shared fixtures for the compiler tests.
import { execFileSync } from "node:child_process";
import type { FontProject, GlyphContour, GlyphData, GlyphLayer, GlyphNode } from "@ductus/shared";

function pythonHas(modules: string): boolean {
  try {
    execFileSync("python3", ["-c", `import ${modules}`], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

/** Test options that skip a test when python3 with fontTools is missing. */
export const needsFontTools = pythonHas("fontTools") ? {} : { skip: "python3 with fontTools is not installed" };
/** The same for tests in which fontTools reads WOFF2, for which it needs Brotli. */
export const needsWoff2Reader = pythonHas("fontTools, brotli") || pythonHas("fontTools, brotlicffi") ? {} : { skip: "python3 with fontTools and brotli is not installed" };
/** The same for tests that shape text with fontTools' fonts in HarfBuzz. */
export const needsHarfBuzz = pythonHas("fontTools, uharfbuzz") ? {} : { skip: "python3 with fontTools and uharfbuzz is not installed" };

const version = (() => {
  try {
    return execFileSync("python3", ["-c", "import fontTools; print(fontTools.version)"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).split(".").map(Number);
  } catch {
    return [0, 0];
  }
})();
/** Whether the installed fontTools is `major.minor` or later. What it writes and reads changes between versions. */
export const fontToolsSince = (major: number, minor: number): boolean => version[0] > major || (version[0] === major && version[1] >= minor);
/**
 * For tests against what earlier versions do in another way: before 4.58 a single
 * substitution next to ligatures got a lookup of its own in feaLib.
 */
export const needsRecentFontTools = fontToolsSince(4, 58) ? {} : { skip: "python3 with fontTools 4.58 or later is not installed" };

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

function reversed(c: GlyphContour): GlyphContour {
  return { ...c, nodes: c.nodes.slice().reverse().map((n) => ({ ...n, inX: n.outX, inY: n.outY, outX: n.inX, outY: n.inY })) };
}

/** A two-axis project: masters at both ends of wght, the low end of wdth, a corner and an intermediate. */
export function variableProject(seed: number): FontProject {
  const r = rng(seed);
  const p = project([]);
  p.axes = [
    { tag: "wght", name: "Weight", min: 100, default: 400, max: 900 },
    { tag: "wdth", name: "Width", min: 75, default: 100, max: 100 },
  ];
  const metrics = p.metrics;
  // Vertical metrics differ in some masters, so that MVAR varies them.
  p.masters = [
    { id: "regular", name: "Regular", location: { wght: 400, wdth: 100 }, metrics },
    { id: "thin", name: "Thin", location: { wght: 100, wdth: 100 }, metrics: { ...metrics, xHeight: 480 } },
    { id: "black", name: "Black", location: { wght: 900, wdth: 100 }, metrics: { ...metrics, ascender: 820, descender: -212, capHeight: 720, xHeight: 522 } },
    { id: "semibold", name: "SemiBold", location: { wght: 600, wdth: 100 }, metrics },
    { id: "cond", name: "Condensed", location: { wght: 400, wdth: 75 }, metrics },
    { id: "condblack", name: "Condensed Black", location: { wght: 900, wdth: 75 }, metrics: { ...metrics, ascender: 830 } },
  ];
  p.instances = [
    { name: "Thin", location: { wght: 100 } },
    { name: "Regular", location: { wght: 400 } },
    { name: "Black", location: { wght: 900 } },
    { name: "Condensed", location: { wdth: 75 } },
    { name: "Condensed Black", location: { wght: 900, wdth: 75 } },
  ];
  const jitter = (v: number, k: number) => v + Math.round((r() - 0.5) * k);
  const glyphs: GlyphData[] = [];
  for (let n = 0; n < 12; n++) {
    const shape = (k: number): GlyphLayer => ({
      advanceWidth: jitter(500 + n * 10, 2 * k),
      anchors: [],
      contours: [
        ellipse(jitter(250, k), jitter(300, k), jitter(200, k), jitter(280, k)),
        reversed(ellipse(jitter(250, k), jitter(300, k), jitter(110, k), jitter(180, k))),
        rect(jitter(40, k), jitter(-100, k), jitter(120, k), jitter(0, k)),
      ],
    });
    const def = shape(0);
    const layers: Record<string, GlyphLayer> = {};
    for (const m of p.masters.slice(1)) layers[m.id] = shape(80);
    glyphs.push(glyph(`g${n}`, 0x61 + n, def.contours, { advanceWidth: def.advanceWidth, layers }));
  }
  // A composite whose component offsets vary, and one whose advance alone varies.
  const compLayers: Record<string, GlyphLayer> = {};
  for (const m of p.masters.slice(1)) {
    compLayers[m.id] = { advanceWidth: jitter(700, 100), anchors: [], contours: [], components: [{ baseGlyph: "g0", xOffset: jitter(0, 60), yOffset: jitter(200, 60) }] };
  }
  glyphs.push(glyph("comp", 0x41, [], { advanceWidth: 700, components: [{ baseGlyph: "g0", xOffset: 0, yOffset: 200 }], layers: compLayers }));
  // A component scaled differently in each master: gvar cannot vary a scale.
  const scaledLayers: Record<string, GlyphLayer> = {};
  for (const m of p.masters.slice(1)) {
    scaledLayers[m.id] = { advanceWidth: jitter(600, 60), anchors: [], contours: [], components: [{ baseGlyph: "g1", xOffset: jitter(20, 20), yOffset: 0, yScale: 0.6 + r() * 0.3 }] };
  }
  glyphs.push(glyph("scaled", 0x42, [], { advanceWidth: 600, components: [{ baseGlyph: "g1", xOffset: 20, yOffset: 0, yScale: 0.8 }], layers: scaledLayers }));
  const spaceLayers: Record<string, GlyphLayer> = {};
  for (const m of p.masters.slice(1)) spaceLayers[m.id] = { advanceWidth: jitter(250, 100), anchors: [], contours: [] };
  glyphs.push(glyph("space", 0x20, [], { advanceWidth: 250, layers: spaceLayers }));
  p.glyphs = Object.fromEntries(glyphs.map((g) => [g.name, g]));
  return p;
}
