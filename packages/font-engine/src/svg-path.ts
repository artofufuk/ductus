/** Outlines as SVG path data, in font units with y upwards. */
import type { GlyphContour, GlyphNode } from "@ductus/shared";

const PARAMETERS: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };
const TOKEN = /([a-zA-Z])|([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)/g;

interface Control {
  x: number;
  y: number;
  kind: "C" | "Q";
}

interface Command {
  letter: string;
  values: number[];
}

function parseCommands(path: string): Command[] {
  const rest = path.replace(TOKEN, "").replace(/[\s,]/g, "");
  if (rest) throw new Error(`Path data has '${rest.slice(0, 12)}', which is no command and no number.`);
  const tokens = [...path.matchAll(TOKEN)].map(([token]) => token);
  const commands: Command[] = [];
  for (let i = 0; i < tokens.length; ) {
    let letter = tokens[i++];
    const count = PARAMETERS[letter.toUpperCase()];
    if (count === undefined) throw new Error(`Path data has '${letter}' where a command should be.`);
    do {
      const values = tokens.slice(i, i + count).map(Number);
      if (values.length < count || values.some(Number.isNaN)) throw new Error(`'${letter}' in path data takes ${count} numbers.`);
      i += count;
      commands.push({ letter, values });
      // Numbers that follow repeat the command; after a moveto they draw lines.
      if (letter === "M") letter = "L";
      if (letter === "m") letter = "l";
    } while (count > 0 && i < tokens.length && !/[a-zA-Z]/.test(tokens[i]));
  }
  return commands;
}

/** Cubic curves for an elliptical arc, as in the implementation notes of SVG. */
function arcToCubics(x0: number, y0: number, [rx0, ry0, turn, large, sweep, x1, y1]: number[]): number[][] {
  let [rx, ry] = [Math.abs(rx0), Math.abs(ry0)];
  if (rx === 0 || ry === 0) return [[x0, y0, x1, y1, x1, y1]];
  const [cos, sin] = [Math.cos((turn * Math.PI) / 180), Math.sin((turn * Math.PI) / 180)];
  const [dx, dy] = [(x0 - x1) / 2, (y0 - y1) / 2];
  const [px, py] = [cos * dx + sin * dy, cos * dy - sin * dx];
  const grow = Math.sqrt((px / rx) ** 2 + (py / ry) ** 2);
  if (grow > 1) [rx, ry] = [rx * grow, ry * grow];
  const denominator = (rx * py) ** 2 + (ry * px) ** 2;
  const factor = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, (rx * ry) ** 2 / denominator - 1));
  const [qx, qy] = [(factor * rx * py) / ry, (-factor * ry * px) / rx];
  const [cx, cy] = [cos * qx - sin * qy + (x0 + x1) / 2, sin * qx + cos * qy + (y0 + y1) / 2];
  const start = Math.atan2((py - qy) / ry, (px - qx) / rx);
  let sweepAngle = Math.atan2((-py - qy) / ry, (-px - qx) / rx) - start;
  if (sweep && sweepAngle < 0) sweepAngle += 2 * Math.PI;
  if (!sweep && sweepAngle > 0) sweepAngle -= 2 * Math.PI;
  const pieces = Math.max(1, Math.ceil(Math.abs(sweepAngle) / (Math.PI / 2) - 1e-6));
  const step = sweepAngle / pieces;
  const handle = (4 / 3) * Math.tan(step / 4);
  const at = (u: number, v: number) => [cos * rx * u - sin * ry * v + cx, sin * rx * u + cos * ry * v + cy];
  return Array.from({ length: pieces }, (_, i) => {
    const [a, b] = [start + i * step, start + (i + 1) * step];
    const end = i === pieces - 1 ? [x1, y1] : at(Math.cos(b), Math.sin(b));
    return [
      ...at(Math.cos(a) - handle * Math.sin(a), Math.sin(a) + handle * Math.cos(a)),
      ...at(Math.cos(b) + handle * Math.sin(b), Math.sin(b) - handle * Math.cos(b)),
      ...end,
    ];
  });
}

const cornerNode = (x: number, y: number): GlyphNode => ({ x, y, inX: x, inY: y, outX: x, outY: y, degree: 1 });

/**
 * Reads the outlines from SVG path data (every command, absolute and relative).
 * The data is taken as it is: y points upwards, as in a font.
 */
export function contoursFromSvgPath(path: string): GlyphContour[] {
  const contours: GlyphContour[] = [];
  let nodes: GlyphNode[] = [];
  let [x, y, startX, startY] = [0, 0, 0, 0];
  /** The last control point, for the smooth commands, and the command that it belongs to. */
  let control = null as Control | null;

  const finish = (closed: boolean) => {
    if (closed && nodes.length > 1) {
      const [first, last] = [nodes[0], nodes[nodes.length - 1]];
      if (Math.abs(first.x - last.x) < 1e-6 && Math.abs(first.y - last.y) < 1e-6) {
        [first.inX, first.inY] = [last.inX, last.inY];
        nodes.pop();
      }
    }
    if (nodes.length > 1) contours.push({ closed, nodes });
    nodes = [];
  };
  const begin = () => {
    if (nodes.length === 0) nodes.push(cornerNode(x, y));
    return nodes[nodes.length - 1];
  };
  const lineTo = (toX: number, toY: number) => {
    begin();
    if (toX !== x || toY !== y) nodes.push(cornerNode(toX, toY));
    [x, y] = [toX, toY];
  };
  const curveTo = (degree: 2 | 3, x1: number, y1: number, x2: number, y2: number, toX: number, toY: number) => {
    Object.assign(begin(), { outX: x1, outY: y1, degree });
    nodes.push({ ...cornerNode(toX, toY), inX: x2, inY: y2 });
    [x, y] = [toX, toY];
    control = { x: x2, y: y2, kind: degree === 2 ? "Q" : "C" };
  };

  for (const { letter, values } of parseCommands(path)) {
    const command = letter.toUpperCase();
    const isRelative = letter !== command;
    const previous = control as Control | null;
    control = null;
    const absolute = (index: number) => values[index] + (isRelative ? (index % 2 === 0 ? x : y) : 0);
    /** The last control point mirrored at the current point. */
    const mirrored = (kind: "C" | "Q") => (previous?.kind === kind ? [2 * x - previous.x, 2 * y - previous.y] : [x, y]);
    switch (command) {
      case "M":
        finish(false);
        [x, y] = [absolute(0), absolute(1)];
        [startX, startY] = [x, y];
        break;
      case "L":
        lineTo(absolute(0), absolute(1));
        break;
      case "H":
        lineTo(values[0] + (isRelative ? x : 0), y);
        break;
      case "V":
        lineTo(x, values[0] + (isRelative ? y : 0));
        break;
      case "C":
        curveTo(3, absolute(0), absolute(1), absolute(2), absolute(3), absolute(4), absolute(5));
        break;
      case "S": {
        const [x1, y1] = mirrored("C");
        curveTo(3, x1, y1, absolute(0), absolute(1), absolute(2), absolute(3));
        break;
      }
      case "Q":
        curveTo(2, absolute(0), absolute(1), absolute(0), absolute(1), absolute(2), absolute(3));
        break;
      case "T": {
        const [x1, y1] = mirrored("Q");
        curveTo(2, x1, y1, x1, y1, absolute(0), absolute(1));
        break;
      }
      case "A": {
        const end = [values[5] + (isRelative ? x : 0), values[6] + (isRelative ? y : 0)];
        for (const [x1, y1, x2, y2, toX, toY] of arcToCubics(x, y, [...values.slice(0, 5), ...end])) curveTo(3, x1, y1, x2, y2, toX, toY);
        control = null;
        break;
      }
      default:
        finish(true);
        [x, y] = [startX, startY];
    }
  }
  finish(false);
  return contours;
}

/** Writes outlines as SVG path data, with y upwards. */
export function svgPathFromContours(contours: readonly GlyphContour[]): string {
  const number = (value: number) => String(Math.round(value * 100) / 100);
  return contours
    .filter(({ nodes }) => nodes.length > 0)
    .map(({ closed, nodes }) => {
      const segments = nodes.slice(0, closed ? nodes.length : -1).map((node, i) => {
        const next = nodes[(i + 1) % nodes.length];
        const isLast = closed && i === nodes.length - 1;
        if (node.degree === 1) return isLast ? "" : `L${number(next.x)} ${number(next.y)}`;
        const points = node.degree === 2 ? [node.outX, node.outY] : [node.outX, node.outY, next.inX, next.inY];
        return `${node.degree === 2 ? "Q" : "C"}${[...points, next.x, next.y].map(number).join(" ")}`;
      });
      return `M${number(nodes[0].x)} ${number(nodes[0].y)}${segments.join("")}${closed ? "Z" : ""}`;
    })
    .join("");
}
