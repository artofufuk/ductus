// How far the drawing of an icon reaches, lines with their width included.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const source = readFileSync(fileURLToPath(new URL("../src/components/icon-paths.ts", import.meta.url)), "utf8");
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } });
export const { TOOL_ICONS, FIELD_ICONS } = await import(`data:text/javascript,${encodeURIComponent(outputText)}`);

/** Steps along a curve. */
const STEPS = 48;
const PARAMETERS = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };

function arcPoints([x0, y0], [rx, ry, turn, isLarge, sweep, x1, y1]) {
  if (turn % 180 !== 0 && rx !== ry) throw new Error("Turned ellipses are not measured");
  // As in the appendix of the SVG specification
  const [dx, dy] = [(x0 - x1) / 2, (y0 - y1) / 2];
  const grow = Math.sqrt(Math.max(1, (dx / rx) ** 2 + (dy / ry) ** 2));
  [rx, ry] = [rx * grow, ry * grow];
  const rest = Math.max(0, (rx * ry) ** 2 - (rx * dy) ** 2 - (ry * dx) ** 2) / ((rx * dy) ** 2 + (ry * dx) ** 2);
  const k = (isLarge === sweep ? -1 : 1) * Math.sqrt(rest);
  const [ux, uy] = [(k * rx * dy) / ry, (-k * ry * dx) / rx];
  const [cx, cy] = [ux + (x0 + x1) / 2, uy + (y0 + y1) / 2];
  const from = Math.atan2((dy - uy) / ry, (dx - ux) / rx);
  let angle = Math.atan2((-dy - uy) / ry, (-dx - ux) / rx) - from;
  if (sweep && angle < 0) angle += 2 * Math.PI;
  if (!sweep && angle > 0) angle -= 2 * Math.PI;
  return Array.from({ length: STEPS }, (_, i) => [cx + rx * Math.cos(from + (angle * (i + 1)) / STEPS), cy + ry * Math.sin(from + (angle * (i + 1)) / STEPS)]);
}

/** The path as polygons, curves in small steps. */
export function polygonsOf(path) {
  const tokens = path.match(/[a-z]|-?(?:\d+\.?\d*|\.\d+)/gi) ?? [];
  const polygons = [];
  let [x, y, startX, startY, command, handle] = [0, 0, 0, 0, "", null];
  // The two flags of an arc may stand without a space after them, which is why numbers are taken one by one
  let at = 0;
  while (at < tokens.length) {
    if (/[a-z]/i.test(tokens[at])) command = tokens[at++];
    const kind = command.toUpperCase();
    const isRelative = command !== kind;
    const v = [];
    while (v.length < PARAMETERS[kind]) {
      if (kind === "A" && (v.length === 3 || v.length === 4) && tokens[at].length > 1) {
        v.push(Number(tokens[at][0]));
        tokens[at] = tokens[at].slice(1);
      } else v.push(Number(tokens[at++]));
    }
    if (v.some(Number.isNaN)) throw new Error(`Not a path: ${path}`);
    const point = (i) => (isRelative ? [x + v[i], y + v[i + 1]] : [v[i], v[i + 1]]);
    let points;
    let nextHandle = null;
    if (kind === "Z") {
      polygons.at(-1).isClosed = true;
      [x, y] = [startX, startY];
      continue;
    }
    if (kind === "M") {
      [x, y] = [startX, startY] = point(0);
      polygons.push({ points: [[x, y]], isClosed: false });
      command = isRelative ? "l" : "L";
      continue;
    }
    // After a z the next contour begins where the last one did
    if (polygons.at(-1).isClosed) polygons.push({ points: [[x, y]], isClosed: false });
    if (kind === "L" || kind === "T") points = [point(0)];
    else if (kind === "H") points = [[isRelative ? x + v[0] : v[0], y]];
    else if (kind === "V") points = [[x, isRelative ? y + v[0] : v[0]]];
    else if (kind === "A") points = arcPoints([x, y], [...v.slice(0, 5), ...point(5)]);
    else {
      const controls = kind === "C" ? [point(0), point(2), point(4)] : kind === "S" ? [handle ?? [x, y], point(0), point(2)] : [point(0), point(2)];
      const hull = [[x, y], ...controls];
      points = Array.from({ length: STEPS }, (_, i) => {
        let own = hull;
        const t = (i + 1) / STEPS;
        while (own.length > 1) own = own.slice(1).map((p, k) => [own[k][0] + (p[0] - own[k][0]) * t, own[k][1] + (p[1] - own[k][1]) * t]);
        return own[0];
      });
      const [end, before] = [controls.at(-1), controls.at(-2)];
      nextHandle = [2 * end[0] - before[0], 2 * end[1] - before[1]];
    }
    handle = nextHandle;
    polygons.at(-1).points.push(...points);
    [x, y] = points.at(-1);
  }
  return polygons;
}

/** Points around a line of 1 px with flat ends and pointed corners. */
function outlineOf({ points, isClosed }) {
  const own = points.filter((p, i) => i === 0 || Math.hypot(p[0] - points[i - 1][0], p[1] - points[i - 1][1]) > 1e-6);
  if (isClosed && own.length > 1 && Math.hypot(own[0][0] - own.at(-1)[0], own[0][1] - own.at(-1)[1]) < 1e-6) own.pop();
  const count = isClosed ? own.length : own.length - 1;
  const normals = Array.from({ length: count }, (_, i) => {
    const [a, b] = [own[i], own[(i + 1) % own.length]];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return [(a[1] - b[1]) / length / 2, (b[0] - a[0]) / length / 2];
  });
  const around = [];
  normals.forEach((n, i) => {
    for (const p of [own[i], own[(i + 1) % own.length]]) around.push([p[0] + n[0], p[1] + n[1]], [p[0] - n[0], p[1] - n[1]]);
    const before = i > 0 ? normals[i - 1] : isClosed ? normals.at(-1) : null;
    if (!before) return;
    // The tip of a corner; one that is too long is cut off, as by the default limit of 4
    const [sx, sy] = [n[0] + before[0], n[1] + before[1]];
    const square = sx * sx + sy * sy;
    if (square < 1 / 16) return;
    const k = 0.5 / square;
    around.push([own[i][0] + sx * k, own[i][1] + sy * k], [own[i][0] - sx * k, own[i][1] - sy * k]);
  });
  return around;
}

/** `[left, top, right, bottom]` of an icon, in pixels of its box. */
export function boundsOf({ fill = "", line = "", dash = "", dots = "" }) {
  const points = [...polygonsOf(fill).flatMap(({ points }) => points), ...[line, dash, dots].flatMap((path) => polygonsOf(path).flatMap(outlineOf))];
  const [xs, ys] = [points.map(([x]) => x), points.map(([, y]) => y)];
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)].map((v) => Math.round(v * 100) / 100);
}
