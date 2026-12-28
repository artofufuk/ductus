/**
 * Fonts as text, for documents and other panels. A glyph is JSON, but the points
 * of its contours are one string.
 */
import type { FontProject, GlyphContour, GlyphData, GlyphLayer } from "@ductus/shared";
import { outlineText, withOutline, withOutlineText } from "./packed-glyph.js";

export { packContours, unpackContours } from "./outline-text.js";

type Written<T> = Omit<T, "contours"> & { contours: GlyphContour[] | string };

function written<T extends { contours: GlyphContour[] }>(own: T): Written<T> {
  const text = outlineText(own);
  return text === null ? own : { ...withOutline(own, []), contours: text };
}

function read<T extends { contours: GlyphContour[] }>(own: Written<T>): T {
  const { contours, ...rest } = own;
  return typeof contours === "string" ? withOutlineText<T>(rest as Omit<T, "contours">, contours) : (own as unknown as T);
}

/** Some glyphs as one text. */
export function packGlyphs(glyphs: readonly GlyphData[]): string {
  return JSON.stringify(
    glyphs.map((glyph) => ({ ...written(glyph), ...(glyph.layers && { layers: Object.fromEntries(Object.entries(glyph.layers).map(([id, layer]) => [id, written<GlyphLayer>(layer)])) }) }))
  );
}

export function unpackGlyphs(text: string): GlyphData[] {
  const glyphs = JSON.parse(text) as Written<GlyphData>[];
  return glyphs.map((glyph) => {
    if (glyph.layers) for (const [id, layer] of Object.entries(glyph.layers)) glyph.layers[id] = read<GlyphLayer>(layer);
    return read<GlyphData>(glyph);
  });
}

/** How many glyphs go together: few enough that one part takes some milliseconds. */
export const GLYPHS_PER_PART = 256;

/**
 * A project as several texts, none of them long: all but the glyphs first, then
 * the glyphs. A browser has no string longer than half a gigabyte, which the
 * JSON of a large variable font is.
 */
export function* packProject(project: FontProject): Generator<string> {
  yield JSON.stringify({ ...project, glyphs: {} });
  const glyphs = Object.values(project.glyphs);
  for (let i = 0; i < glyphs.length; i += GLYPHS_PER_PART) yield packGlyphs(glyphs.slice(i, i + GLYPHS_PER_PART));
}

/** The project of `packProject`. A glyph that comes twice is as it was last. Null when it is none. */
export function unpackProject(parts: Iterable<string>): FontProject | null {
  let project: FontProject | null = null;
  for (const part of parts) {
    if (project === null) {
      project = JSON.parse(part) as FontProject;
      if (project?.schemaVersion !== "1.0" || !project.metrics) return null;
      project.glyphs = {};
    } else {
      for (const glyph of unpackGlyphs(part)) {
        Object.defineProperty(project.glyphs, glyph.name, { value: glyph, enumerable: true, writable: true, configurable: true });
      }
    }
  }
  return project;
}
