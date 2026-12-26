/**
 * CFF2 charstrings: the outline of the default master, with a `blend` wherever
 * the others differ. Every master has to have the same nodes and segments.
 */
import type { GlyphContour } from "@ductus/shared";
import { nodeKey } from "../hinting/postscript.js";
import type { MasterStem, VariableHints } from "../hinting/masters.js";
import type { VariationModel } from "../variable/model.js";
import { hasValidCoordinates } from "./outline.js";

const OP = { hstem: 1, vstem: 3, rlineto: 5, rrcurveto: 8, vsindex: 15, blend: 16, hstemhm: 18, hintmask: 19, rmoveto: 21, vstemhm: 23 } as const;
/** The stack of a CFF2 interpreter. */
const STACK = 513;
/** Values of one operator, as in fonts for older interpreters. */
const MOST_VALUES = 48;

/** The value in the default master, then what each region adds. */
type Blended = number[];

class Charstring {
  readonly bytes: number[] = [];

  number(value: number): void {
    const v = Math.max(-32768, Math.min(32767, value));
    if (v >= -107 && v <= 107) this.bytes.push(v + 139);
    else if (v >= 108 && v <= 1131) this.bytes.push(((v - 108) >> 8) + 247, (v - 108) & 0xff);
    else if (v >= -1131 && v <= -108) this.bytes.push(((-v - 108) >> 8) + 251, (-v - 108) & 0xff);
    else this.bytes.push(28, (v >> 8) & 0xff, v & 0xff);
  }

  /** Puts values on an empty stack; those that vary are blended in as large groups as fit. */
  values(values: readonly Blended[]): void {
    let depth = 0;
    const varies = ([, ...deltas]: Blended) => deltas.some((delta) => delta !== 0);
    for (let i = 0; i < values.length; ) {
      if (!varies(values[i])) {
        this.number(values[i++][0]);
        depth++;
        continue;
      }
      const room = Math.max(1, Math.floor((STACK - depth - 1) / values[i].length));
      let end = i;
      while (end < values.length && end - i < room && varies(values[end])) end++;
      const group = values.slice(i, end);
      for (const [value] of group) this.number(value);
      for (const [, ...deltas] of group) for (const delta of deltas) this.number(delta);
      this.number(group.length);
      this.bytes.push(OP.blend);
      depth += group.length;
      i = end;
    }
  }
}

/** The contours that can be drawn in every master. */
export function drawableContours(masters: readonly (readonly GlyphContour[])[]): GlyphContour[][] {
  const isDrawable = (c: number) => masters.every((contours) => contours[c].closed && contours[c].nodes.length >= 2 && hasValidCoordinates(contours[c]));
  return masters.map((contours) => contours.filter((_, c) => isDrawable(c)));
}

interface Segment {
  op: "move" | "line" | "curve";
  /** Where its points begin in the lists of coordinates. */
  from: number;
  /** The node that it leads to, for changes of hints. */
  node: string;
}

/** `masters` are the drawable contours by master, in the order of `model`. */
export function buildVariableCharstring(masters: readonly (readonly GlyphContour[])[], model: VariationModel, vsindex: number, hints: VariableHints | null): Uint8Array {
  const out = new Charstring();
  if (vsindex !== 0) {
    out.number(vsindex);
    out.bytes.push(OP.vsindex);
  }

  const segments: Segment[] = [];
  const coords: number[][] = masters.map(() => []);
  const push = (op: Segment["op"], node: string, points: (contour: GlyphContour) => number[]) => (c: number) => {
    segments.push({ op, from: coords[0].length, node });
    masters.forEach((contours, m) => coords[m].push(...points(contours[c]).map(Math.round)));
  };
  masters[0].forEach(({ nodes }, c) => {
    push("move", nodeKey(c, 0), ({ nodes: own }) => [own[0].x, own[0].y])(c);
    nodes.forEach(({ degree }, i) => {
      const next = (i + 1) % nodes.length;
      const node = next === 0 ? "" : nodeKey(c, next);
      if (degree === 3) {
        push("curve", node, ({ nodes: own }) => [own[i].outX, own[i].outY, own[next].inX, own[next].inY, own[next].x, own[next].y])(c);
      } else if (degree === 2) {
        push("curve", node, ({ nodes: own }) => {
          const [a, b] = [own[i], own[next]];
          const toward = (from: number, to: number) => from + (2 / 3) * (to - from);
          return [toward(a.x, a.outX), toward(a.y, a.outY), toward(b.x, a.outX), toward(b.y, a.outY), b.x, b.y];
        })(c);
      } else if (next !== 0) {
        push("line", node, ({ nodes: own }) => [own[next].x, own[next].y])(c);
      }
    });
  });

  // Of whole coordinates, so that rounding does not add up along the outline
  const rows = coords[0].length > 0 ? model.getDeltas(coords) : [];
  const step = (i: number): Blended => rows.map((row) => row[i] - (i >= 2 ? row[i - 2] : 0));

  if (hints) {
    const stems = (list: readonly MasterStem[], op: number) => {
      if (list.length === 0) return;
      const edges = masters.map((_, m) => list.flatMap(({ at, width }) => [at[m], at[m] + width[m]]));
      const deltas = model.getDeltas(edges);
      out.values(edges[0].map((_, i) => deltas.map((row) => row[i] - (i > 0 ? row[i - 1] : 0))));
      out.bytes.push(op);
    };
    stems(hints.horizontal, hints.masks ? OP.hstemhm : OP.hstem);
    stems(hints.vertical, hints.masks ? OP.vstemhm : OP.vstem);
  }
  const maskOf = (node: string): number[] | null => {
    const own = hints?.masks?.get(node);
    if (!hints || !own) return null;
    const bytes = new Array<number>(Math.ceil((hints.horizontal.length + hints.vertical.length) / 8)).fill(0);
    for (const i of own) bytes[i >> 3] |= 0x80 >> (i & 7);
    return [OP.hintmask, ...bytes];
  };

  let pending: Blended[] = [];
  let pendingOp = 0;
  const flush = () => {
    if (pending.length > 0) {
      out.values(pending);
      out.bytes.push(pendingOp);
    }
    pending = [];
  };
  for (const { op, from, node } of segments) {
    const values = Array.from({ length: op === "curve" ? 6 : 2 }, (_, k) => step(from + k));
    if (op === "line" && values.every((value) => value.every((v) => v === 0))) continue;
    const code = op === "move" ? OP.rmoveto : op === "line" ? OP.rlineto : OP.rrcurveto;
    const mask = maskOf(node);
    if (mask || code !== pendingOp || code === OP.rmoveto || pending.length + values.length > MOST_VALUES) flush();
    if (mask) out.bytes.push(...mask);
    pendingOp = code;
    pending.push(...values);
  }
  flush();
  return Uint8Array.from(out.bytes);
}
