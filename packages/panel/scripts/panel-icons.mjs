// The icons that Illustrator shows for a collapsed panel, made from the drawings
// of the panel itself: 23 px, of which the drawing has the middle 13.
import { deflateSync } from "node:zlib";
import { polygonsOf, TOOL_ICONS } from "./icon-bounds.mjs";

const SIZE = 23;
const MARGIN = 5;
/** Looks at each pixel, in both directions. */
const LOOKS = 16;
const COLORS = { dark: 220, light: 70 };
const DRAWINGS = { ductus: "outline", features: "openType", stage: "kernStageOpen" };
const NAMES = ["accents", "alternates", "anchors", "ductus", "features", "info", "kerning", "languages", "masters", "metrics", "notes", "outline", "problems", "proof", "spacing", "stage", "unicode"];

/** The outline of a line of 1 px, a rectangle for each part and a wedge for each corner. */
function strokeOf({ points, isClosed }) {
  const own = isClosed ? [...points, points[0]] : points;
  const parts = [];
  for (let i = 1; i < own.length; i++) {
    const [[ax, ay], [bx, by]] = [own[i - 1], own[i]];
    const length = Math.hypot(bx - ax, by - ay);
    if (length > 1e-6) parts.push({ ax, ay, bx, by, nx: (ay - by) / length / 2, ny: (bx - ax) / length / 2 });
  }
  const shapes = parts.map(({ ax, ay, bx, by, nx, ny }) => [[ax + nx, ay + ny], [bx + nx, by + ny], [bx - nx, by - ny], [ax - nx, ay - ny]]);
  parts.forEach((part, i) => {
    const before = i > 0 ? parts[i - 1] : isClosed ? parts.at(-1) : null;
    if (!before) return;
    const [sx, sy] = [part.nx + before.nx, part.ny + before.ny];
    const square = sx * sx + sy * sy;
    const k = square < 1 / 16 ? 0 : 0.5 / square;
    const side = before.nx * part.ny - before.ny * part.nx > 0 ? -1 : 1;
    const { ax, ay } = part;
    shapes.push([[ax, ay], [ax + side * before.nx, ay + side * before.ny], ...(k ? [[ax + side * sx * k, ay + side * sy * k]] : []), [ax + side * part.nx, ay + side * part.ny]]);
  });
  return shapes;
}

/** From where to where a line at the height `y` is inside of `polygons`, by turns. */
function spansAt(polygons, y) {
  const found = [];
  for (const points of polygons) {
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
      const [[ax, ay], [bx, by]] = [points[i], points[j]];
      if (ay > y !== by > y) found.push(((bx - ax) * (y - ay)) / (by - ay) + ax);
    }
  }
  return found.sort((a, b) => a - b);
}

/** How much of each pixel is covered, 0 to 255, row by row. */
function coverageOf({ fill = "", line = "", dash, dots }, scale) {
  if (dash || dots) throw new Error("Panels have no icons with dashes");
  const shapes = [polygonsOf(fill).map(({ points }) => points), ...polygonsOf(line).flatMap(strokeOf).map((shape) => [shape])];
  const size = SIZE * scale;
  const hits = new Uint16Array(size * size);
  const step = 1 / LOOKS / scale;
  for (let row = 0; row < size * LOOKS; row++) {
    const y = (row + 0.5) * step - MARGIN;
    if (y < 0 || y > SIZE - 2 * MARGIN) continue;
    const isCovered = new Uint8Array(size * LOOKS);
    for (const shape of shapes) {
      const spans = spansAt(shape, y);
      for (let i = 0; i + 1 < spans.length; i += 2) {
        const [from, to] = [Math.max(0, spans[i]), Math.min(SIZE - 2 * MARGIN, spans[i + 1])].map((x) => Math.ceil((x + MARGIN) / step - 0.5));
        if (to > from) isCovered.fill(1, from, to);
      }
    }
    isCovered.forEach((covered, i) => (hits[Math.floor(row / LOOKS) * size + Math.floor(i / LOOKS)] += covered));
  }
  return Uint8Array.from(hits, (count) => Math.round((count * 255) / (LOOKS * LOOKS)));
}

const CRC = Int32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  let crc = -1;
  for (const byte of body) crc = CRC[(crc ^ byte) & 255] ^ (crc >>> 8);
  out.writeUInt32BE((crc ^ -1) >>> 0, body.length + 4);
  return out;
}

function pngOf(pixels, size, gray) {
  const rows = Buffer.alloc((size * 4 + 1) * size);
  pixels.forEach((alpha, i) => rows.set([gray, gray, gray, alpha], Math.floor(i / size) + 1 + i * 4));
  const head = Buffer.alloc(13);
  head.writeUInt32BE(size, 0);
  head.writeUInt32BE(size, 4);
  // 8 bits for each of red, green, blue and alpha
  head.set([8, 6], 8);
  return Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), chunk("IHDR", head), chunk("IDAT", deflateSync(rows, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}

/** The files of cep/icons, by name. */
export function panelIcons() {
  const files = new Map();
  for (const name of NAMES) {
    for (const scale of [1, 2]) {
      const pixels = coverageOf(TOOL_ICONS[DRAWINGS[name] ?? name], scale);
      for (const [theme, gray] of Object.entries(COLORS)) files.set(`${name}-${theme}${scale === 2 ? "@2X" : ""}.png`, { data: pngOf(pixels, SIZE * scale, gray), pixels, gray });
    }
  }
  return files;
}
