/** Projects and tools that several test files use. */
import { execFileSync } from "node:child_process";
import type { FontProject, GlyphContour, GlyphData, GlyphNode } from "@ductus/shared";

function pythonRuns(code: string): boolean {
  try {
    execFileSync("python3", ["-c", code], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

const pythonHas = (modules: string): boolean => pythonRuns(`import ${modules}`);

/** Tests that validate output with python3 + fontTools skip when it is not installed. */
export const needsFontTools = pythonHas("fontTools") ? {} : { skip: "python3 with fontTools is not installed" };
/** The same for tests in which fontTools reads UFO files, for which it needed another package before 4.59. */
export const needsUfoLib = pythonHas("fontTools.ufoLib.glifLib") ? {} : { skip: "python3 with fontTools and its ufoLib is not installed" };
/** The same for tests in which it draws a letter of a UFO. 4.60 and 4.61 read the file and draw nothing. */
export const needsGlifPen = pythonRuns(`
from fontTools.ufoLib.glifLib import readGlyphFromString
from fontTools.pens.recordingPen import RecordingPointPen
pen = RecordingPointPen()
readGlyphFromString('<glyph name="a" format="2"><outline><contour><point x="0" y="0" type="line"/><point x="9" y="0" type="line"/></contour></outline></glyph>', None, pen)
assert pen.value`)
  ? {}
  : { skip: "python3 with a fontTools that draws UFO letters is not installed" };
/** The same for tests in which fontTools reads WOFF2, for which it needs Brotli. */
export const needsWoff2Reader = pythonHas("fontTools, brotli") || pythonHas("fontTools, brotlicffi") ? {} : { skip: "python3 with fontTools and brotli is not installed" };
/** The same for tests that shape text in HarfBuzz. */
export const needsHarfBuzz = pythonHas("fontTools, uharfbuzz") ? {} : { skip: "python3 with fontTools and uharfbuzz is not installed" };

/** Runs `script` with `input` as JSON on its standard input, and parses the JSON it prints. */
export function python<Result>(script: string, input: unknown): Result {
  return JSON.parse(execFileSync("python3", ["-c", script], { input: JSON.stringify(input), encoding: "utf8" })) as Result;
}

/** A repeatable sequence of numbers from 0 to 1. */
export function randomNumbers(seed: number): () => number {
  let state = seed;
  return () => (state = (state * 48271) % 2147483647) / 2147483647;
}

export function lineNode(x: number, y: number): GlyphNode {
  return { x, y, inX: x, inY: y, outX: x, outY: y, degree: 1 };
}

/** Creates a closed CCW rectangle [x0, x1] x [y0, y1] (PostScript outer direction). */
export function rectCCW(x0: number, y0: number, x1: number, y1: number): GlyphContour {
  return {
    closed: true,
    nodes: [lineNode(x0, y0), lineNode(x1, y0), lineNode(x1, y1), lineNode(x0, y1)]
  };
}

/** Creates a closed CW rectangle [x0, x1] x [y0, y1] (PostScript counter direction). */
export function rectCW(x0: number, y0: number, x1: number, y1: number): GlyphContour {
  return {
    closed: true,
    nodes: [lineNode(x0, y0), lineNode(x0, y1), lineNode(x1, y1), lineNode(x1, y0)]
  };
}

export function makeGlyph(
  name: string,
  unicode: number | null,
  advanceWidth: number,
  contours: GlyphContour[],
  extra?: Partial<GlyphData>
): GlyphData {
  return {
    name,
    unicode,
    ...(unicode !== null ? { character: String.fromCodePoint(unicode) } : {}),
    status: "draft",
    advanceWidth,
    contours,
    anchors: [],
    components: [],
    ...extra
  };
}

export function makeBaseProject(glyphs: Record<string, GlyphData>): FontProject {
  const metrics = {
    unitsPerEm: 1000,
    ascender: 800,
    descender: -200,
    capHeight: 700,
    xHeight: 500,
    baseline: 0,
    italicAngle: 0,
    lineGap: 0
  };
  return {
    schemaVersion: "1.0",
    id: "ductus-test",
    familyName: "Ductus Test",
    styleName: "Regular",
    postscriptName: "DuctusTest-Regular",
    versionMajor: 1,
    versionMinor: 0,
    metrics,
    axes: [{ tag: "wght", name: "Weight", min: 400, default: 400, max: 700 }],
    masters: [{ id: "regular", name: "Regular", location: { wght: 400 }, metrics }],
    activeMasterId: "regular",
    glyphs,
    kerning: [],
    kerningClasses: { left: {}, right: {} },
    features: []
  };
}
