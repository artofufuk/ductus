/**
 * Glyphs as text that is short and quick to write, for fonts with ten thousands
 * of them. A glyph is JSON as before, but the points of its contours are one
 * string: as objects those of a Chinese font are 300 MB, in this way 60.
 */
import type { FontProject, GlyphContour, GlyphData, GlyphLayer, GlyphNode } from "@ductus/shared";

/** 36 kinds of points, by degree, smoothness and which handles stand away from the point. */
const KINDS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghij";
const CLOSED = "(";
const OPEN = "[";

const COORDINATES = ["x", "y", "inX", "inY", "outX", "outY"] as const;
const NODE_KEYS = new Set<string>([...COORDINATES, "degree", "smooth"]);

function isPlainNode(node: GlyphNode): boolean {
  for (const key of COORDINATES) if (!Number.isSafeInteger(node[key]) || Object.is(node[key], -0)) return false;
  for (const key in node) if (!NODE_KEYS.has(key)) return false;
  return node.degree === 1 || node.degree === 2 || node.degree === 3;
}

/** Contours in one string, or null for those with colors or parts of units, which stay as they are. */
export function packContours(contours: readonly GlyphContour[]): string | null {
  let text = "";
  for (const contour of contours) {
    for (const key in contour) if (key !== "closed" && key !== "nodes") return null;
    text += contour.closed ? CLOSED : OPEN;
    let [x, y] = [0, 0];
    const write = (value: number) => {
      text += value < 0 ? value : ` ${value}`;
    };
    for (const node of contour.nodes) {
      if (!isPlainNode(node)) return null;
      const hasIn = node.inX !== node.x || node.inY !== node.y;
      const hasOut = node.outX !== node.x || node.outY !== node.y;
      const smooth = node.smooth === undefined ? 0 : node.smooth ? 2 : 1;
      text += KINDS[(node.degree - 1) * 12 + smooth * 4 + (hasIn ? 2 : 0) + (hasOut ? 1 : 0)];
      write(node.x - x);
      write(node.y - y);
      ({ x, y } = node);
      if (hasIn) {
        write(node.inX - x);
        write(node.inY - y);
      }
      if (hasOut) {
        write(node.outX - x);
        write(node.outY - y);
      }
    }
  }
  return text;
}

export function unpackContours(text: string): GlyphContour[] {
  const contours: GlyphContour[] = [];
  let at = 0;
  const read = (): number => {
    let code = text.charCodeAt(at++);
    const isNegative = code === 45;
    if (!isNegative && code !== 32) throw new Error("The outline is damaged");
    let value = 0;
    for (code = text.charCodeAt(at); code >= 48 && code <= 57; code = text.charCodeAt(++at)) value = value * 10 + code - 48;
    return isNegative ? -value : value;
  };
  let [x, y] = [0, 0];
  while (at < text.length) {
    const mark = text[at++];
    if (mark === CLOSED || mark === OPEN) {
      contours.push({ closed: mark === CLOSED, nodes: [] });
      x = y = 0;
      continue;
    }
    const kind = KINDS.indexOf(mark);
    if (kind < 0 || contours.length === 0) throw new Error("The outline is damaged");
    x += read();
    y += read();
    const node: GlyphNode = { x, y, inX: x, inY: y, outX: x, outY: y, degree: (Math.floor(kind / 12) + 1) as GlyphNode["degree"] };
    if (kind & 2) {
      node.inX += read();
      node.inY += read();
    }
    if (kind & 1) {
      node.outX += read();
      node.outY += read();
    }
    const smooth = Math.floor(kind / 4) % 3;
    if (smooth > 0) node.smooth = smooth === 2;
    contours[contours.length - 1].nodes.push(node);
  }
  return contours;
}

type Packed<T> = Omit<T, "contours"> & { contours: GlyphContour[] | string };

const pack = <T extends { contours: GlyphContour[] }>(own: T): Packed<T> => (own.contours.length === 0 ? own : { ...own, contours: packContours(own.contours) ?? own.contours });
const unpack = <T extends { contours: GlyphContour[] | string }>(own: T): T & { contours: GlyphContour[] } =>
  (typeof own.contours === "string" ? { ...own, contours: unpackContours(own.contours) } : own) as T & { contours: GlyphContour[] };

/** Some glyphs as one text. */
export function packGlyphs(glyphs: readonly GlyphData[]): string {
  return JSON.stringify(
    glyphs.map((glyph) => ({ ...pack(glyph), ...(glyph.layers && { layers: Object.fromEntries(Object.entries(glyph.layers).map(([id, layer]) => [id, pack<GlyphLayer>(layer)])) }) }))
  );
}

export function unpackGlyphs(text: string): GlyphData[] {
  return (JSON.parse(text) as (Packed<GlyphData> & { layers?: Record<string, Packed<GlyphLayer>> })[]).map(
    (glyph): GlyphData => ({ ...unpack(glyph), ...(glyph.layers && { layers: Object.fromEntries(Object.entries(glyph.layers).map(([id, layer]) => [id, unpack(layer) as GlyphLayer])) }) })
  );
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
      for (const glyph of unpackGlyphs(part)) project.glyphs[glyph.name] = glyph;
    }
  }
  return project;
}
