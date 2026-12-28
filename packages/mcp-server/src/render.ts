/** Text set in a project's glyphs, as a PNG picture, so that a client can see what it drew. */
import { crc32, deflateSync } from "node:zlib";
import type { FontProject } from "@ductus/shared";
import { decomposeGlyph, defaultMasterId, flattenContour, getKerningValue, kerningOfMaster, masterLayer } from "@ductus/font-engine";

const SCAN_LINES_PER_PIXEL = 5;
const STEPS_PER_CURVE = 12;
const MARGIN = 24;
const LINE_HEIGHT = 1.25;
const MAX_PIXELS = 12_000_000;

export interface Picture {
  png: Uint8Array;
  width: number;
  height: number;
  /** Characters that the project has no glyph for. */
  missing: string[];
}

function chunk(type: string, data: Uint8Array): Buffer {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const [length, checksum] = [Buffer.alloc(4), Buffer.alloc(4)];
  length.writeUInt32BE(data.length);
  checksum.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, checksum]);
}

/** An 8-bit grayscale PNG. */
function encodePng(pixels: Uint8Array, width: number, height: number): Uint8Array {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  const rows = Buffer.alloc((width + 1) * height);
  for (let y = 0; y < height; y++) rows.set(pixels.subarray(y * width, (y + 1) * width), y * (width + 1) + 1);
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Buffer.concat([signature, chunk("IHDR", header), chunk("IDAT", deflateSync(rows)), chunk("IEND", new Uint8Array())]);
}

interface Edge {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Blends one glyph's filled area (nonzero winding) into `pixels`, allocating coverage only for its bounding box. */
function fillGlyph(edges: Edge[], pixels: Uint8Array, width: number, height: number): void {
  if (edges.length === 0) return;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const { x0, y0, x1, y1 } of edges) {
    if (x0 < minX) minX = x0;
    if (x1 < minX) minX = x1;
    if (x0 > maxX) maxX = x0;
    if (x1 > maxX) maxX = x1;
    if (y0 < minY) minY = y0;
    if (y1 < minY) minY = y1;
    if (y0 > maxY) maxY = y0;
    if (y1 > maxY) maxY = y1;
  }
  const left = Math.max(0, Math.floor(minX));
  const right = Math.min(width, Math.ceil(maxX));
  const top = Math.max(0, Math.floor(minY));
  const bottom = Math.min(height, Math.ceil(maxY));
  const boxWidth = right - left;
  const boxHeight = bottom - top;
  if (boxWidth <= 0 || boxHeight <= 0) return;
  const coverage = new Float32Array(boxWidth * boxHeight);
  for (let line = top * SCAN_LINES_PER_PIXEL; line < bottom * SCAN_LINES_PER_PIXEL; line++) {
    const y = (line + 0.5) / SCAN_LINES_PER_PIXEL;
    const row = (Math.floor(line / SCAN_LINES_PER_PIXEL) - top) * boxWidth;
    const crossings: { x: number; turn: number }[] = [];
    for (const { x0, y0, x1, y1 } of edges) {
      if ((y0 > y) !== (y1 > y)) crossings.push({ x: x0 + ((y - y0) / (y1 - y0)) * (x1 - x0), turn: y1 > y0 ? 1 : -1 });
    }
    crossings.sort((a, b) => a.x - b.x);
    let winding = 0;
    for (let i = 0; i < crossings.length; i++) {
      winding += crossings[i].turn;
      if (winding === 0 || i + 1 === crossings.length) continue;
      const from = Math.max(left, crossings[i].x);
      const to = Math.min(right, crossings[i + 1].x);
      for (let pixel = Math.floor(from); pixel < to; pixel++) {
        coverage[row + (pixel - left)] += (Math.min(to, pixel + 1) - Math.max(from, pixel)) / SCAN_LINES_PER_PIXEL;
      }
    }
  }
  for (let py = 0; py < boxHeight; py++) {
    const src = py * boxWidth;
    const dst = (top + py) * width + left;
    for (let px = 0; px < boxWidth; px++) {
      const cov = coverage[src + px];
      if (cov > 0) pixels[dst + px] = Math.round(pixels[dst + px] * (1 - Math.min(1, cov)));
    }
  }
}

/** Sets `text`, whose lines are separated by line breaks, at `size` pixels per em. `/name` followed by a space is a glyph by its name. */
export function renderText(project: FontProject, text: string, size: number, masterId = defaultMasterId(project)): Picture {
  const byCharacter = new Map<number, string>();
  for (const { name, unicode, unicodes = [] } of Object.values(project.glyphs)) {
    for (const code of [unicode, ...unicodes]) if (code !== null && !byCharacter.has(code)) byCharacter.set(code, name);
  }
  const missing = new Set<string>();
  const kerned = { ...project, kerning: kerningOfMaster(project, masterId) };
  const masterMetrics = project.masters.find(({ id }) => id === masterId)?.metrics ?? project.metrics;
  const { unitsPerEm, ascender } = masterMetrics;
  const scale = size / unitsPerEm;
  const lines = text.split("\n").map((line) => {
    const names = [...line.matchAll(/(\/([\w.-]+)(?: |$))|([\s\S])/gu)].flatMap(([match, slashToken, name, character]) => {
      if (name !== undefined && project.glyphs[name]) return [name];
      return [...(character ?? slashToken ?? match)].flatMap((c) => {
        const found = byCharacter.get(c.codePointAt(0) as number);
        if (found === undefined && c.trim()) missing.add(c);
        return found ?? (c === " " ? ["space"] : []);
      });
    });
    let x = 0;
    const placed = names.map((name, i) => {
      if (i > 0) x += getKerningValue(kerned, names[i - 1], name).value;
      const at = x;
      x += masterLayer(project, name, masterId)?.advanceWidth ?? Math.round(unitsPerEm / 4);
      return { name, at };
    });
    return { placed, length: x };
  });
  const width = Math.ceil(Math.max(1, ...lines.map(({ length }) => length)) * scale) + 2 * MARGIN;
  const height = Math.ceil(lines.length * size * LINE_HEIGHT) + 2 * MARGIN;
  if (width * height > MAX_PIXELS) throw new Error(`The picture would have ${width} x ${height} pixels; use a smaller size or fewer letters.`);

  const pixels = new Uint8Array(width * height).fill(255);
  lines.forEach(({ placed }, lineIndex) => {
    const baseline = MARGIN + lineIndex * size * LINE_HEIGHT + ascender * scale;
    for (const { name, at } of placed) {
      const edges = decomposeGlyph(project, name, masterId).flatMap((contour) => {
        const points = flattenContour(contour, STEPS_PER_CURVE).map(([px, py]) => [MARGIN + (at + px) * scale, baseline - py * scale]);
        return points.map(([x0, y0], i): Edge => {
          const [x1, y1] = points[(i + 1) % points.length];
          return { x0, y0, x1, y1 };
        });
      });
      fillGlyph(edges, pixels, width, height);
    }
  });
  return { png: encodePng(pixels, width, height), width, height, missing: [...missing] };
}
