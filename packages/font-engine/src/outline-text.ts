/** Contours as text that is short and quick to write: as objects the points of a Chinese font are 300 MB, in this way 60. */
import type { GlyphContour, GlyphNode } from "@ductus/shared";
import { compactContours } from "./outline/index.js";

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
  // Added to a string bit by bit, V8 would keep the bits, which take ten times as much
  const parts: (string | number)[] = [];
  for (const contour of contours) {
    for (const key in contour) if (key !== "closed" && key !== "nodes") return null;
    parts.push(contour.closed ? CLOSED : OPEN);
    let [x, y] = [0, 0];
    const write = (value: number) => {
      if (value >= 0) parts.push(" ");
      parts.push(value);
    };
    for (const node of contour.nodes) {
      if (!isPlainNode(node)) return null;
      const hasIn = node.inX !== node.x || node.inY !== node.y;
      const hasOut = node.outX !== node.x || node.outY !== node.y;
      const smooth = node.smooth === undefined ? 0 : node.smooth ? 2 : 1;
      parts.push(KINDS[(node.degree - 1) * 12 + smooth * 4 + (hasIn ? 2 : 0) + (hasOut ? 1 : 0)]);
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
  return parts.join("");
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
  return compactContours(contours);
}
