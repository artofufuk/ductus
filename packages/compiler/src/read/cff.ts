/** PostScript outlines: the CFF table, and CFF2 at any place of the design space. */
import type { GlyphContour, GlyphNode } from "@ductus/shared";
import { CFF_STANDARD_STRINGS } from "../tables/cff-strings.js";
import { OutOfBounds, type View } from "../validate/context.js";
import type { Outline } from "./glyf.js";
import { at as itemAt } from "./present.js";
import { VariationStore, type Place } from "./variations.js";

/** Glyphs of the StandardEncoding from code 161 on, for accents that `endchar` puts together; 32 to 126 are SID 1 to 95. */
const ENCODED_FROM_161 = [
  96, 97, 98, 99, 100, 101, 102, 103, 104, 105, 106, 107, 108, 109, 110, 0, 111, 112, 113, 114, 0, 115, 116, 117, 118, 119, 120, 121, 122, 0,
  123, 0, 124, 125, 126, 127, 128, 129, 130, 131, 0, 132, 133, 0, 134, 135, 136, 137, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 138, 0,
  139, 0, 0, 0, 0, 140, 141, 142, 143, 0, 0, 0, 0, 0, 144, 0, 0, 0, 145, 0, 0, 146, 147, 148, 149,
];
const standardSid = (code: number) => (code >= 32 && code <= 126 ? code - 31 : (ENCODED_FROM_161[code - 161] ?? 0));

interface Index {
  items: View[];
  end: number;
}

function readIndex(t: View, at: number, wide: boolean): Index {
  const count = wide ? t.u32(at) : t.u16(at);
  const header = at + (wide ? 4 : 2);
  if (count === 0) return { items: [], end: header };
  const size = t.u8(header);
  if (size < 1 || size > 4) throw new OutOfBounds();
  t.checkCount(header + 1, count + 1, size);
  const offset = (i: number) => {
    let value = 0;
    for (let b = 0; b < size; b++) value = value * 256 + t.u8(header + 1 + i * size + b);
    return value;
  };
  const data = header + (count + 1) * size;
  const items: View[] = [];
  let prev = offset(0);
  if (prev < 1) throw new OutOfBounds();
  for (let i = 0; i < count; i++) {
    const next = offset(i + 1);
    if (next < prev || data + next > t.length) throw new OutOfBounds();
    items.push(t.part(data + prev, next - prev));
    prev = next;
  }
  return { items, end: data + prev };
}

type Dict = Map<number, number[]>;

/** Operators of two bytes are 1200 and the second. */
function readDict(t: View): Dict {
  const dict: Dict = new Map();
  let operands: number[] = [];
  for (let at = 0; at < t.length; ) {
    const b = t.u8(at++);
    if (b <= 24) {
      dict.set(b === 12 ? 1200 + t.u8(at++) : b, operands);
      operands = [];
    } else if (b === 28) (operands.push(t.i16(at)), (at += 2));
    else if (b === 29) (operands.push(t.i32(at)), (at += 4));
    else if (b === 30) {
      let text = "";
      for (let done = false; !done; ) {
        const byte = t.u8(at++);
        for (const nibble of [byte >> 4, byte & 15]) {
          if (nibble === 15) done = true;
          else if (!done) text += "0123456789.EE -"[nibble] === "E" ? (nibble === 12 ? "E-" : "E") : "0123456789.EE -"[nibble];
        }
      }
      operands.push(parseFloat(text) || 0);
    } else if (b >= 32 && b <= 246) operands.push(b - 139);
    else if (b >= 247 && b <= 250) operands.push((b - 247) * 256 + t.u8(at++) + 108);
    else if (b >= 251 && b <= 254) operands.push(-(b - 251) * 256 - t.u8(at++) - 108);
  }
  return dict;
}

const OP = { charset: 15, charStrings: 17, private: 18, subrs: 19, vsindex: 22, varStore: 24, ros: 1230, fdArray: 1236, fdSelect: 1237 } as const;

/** A list of N numbers. */
type Tuple<N extends number, T extends number[] = []> = T["length"] extends N ? T : Tuple<N, [...T, number]>;

/** The `count` operands from `from` on, all of which have to be there. */
function take<N extends number>(operands: number[], from: number, count: N): Tuple<N> {
  if (from + count > operands.length) throw new Error("An outline operator has too few operands");
  return operands.slice(from, from + count) as Tuple<N>;
}

/** Turns the lines and curves of a charstring into contours. */
class Pen {
  readonly contours: GlyphContour[] = [];
  private nodes: GlyphNode[] = [];
  x = 0;
  y = 0;

  move(dx: number, dy: number): void {
    this.close();
    this.x += dx;
    this.y += dy;
    this.nodes = [this.node()];
  }

  private node(): GlyphNode {
    const { x, y } = this;
    return { x, y, inX: x, inY: y, outX: x, outY: y, degree: 1 };
  }

  private last(): GlyphNode {
    const last = this.nodes.at(-1) ?? this.node();
    if (this.nodes.length === 0) this.nodes.push(last);
    return last;
  }

  line(dx: number, dy: number): void {
    this.last();
    this.x += dx;
    this.y += dy;
    this.nodes.push(this.node());
  }

  curve(dxa: number, dya: number, dxb: number, dyb: number, dxc: number, dyc: number): void {
    const from = this.last();
    [from.outX, from.outY, from.degree] = [this.x + dxa, this.y + dya, 3];
    const [inX, inY] = [from.outX + dxb, from.outY + dyb];
    this.x = inX + dxc;
    this.y = inY + dyc;
    this.nodes.push({ ...this.node(), inX, inY });
  }

  close(): void {
    const { nodes } = this;
    this.nodes = [];
    const [first, last] = [nodes[0], nodes.at(-1)];
    if (first && last && nodes.length > 2 && Math.abs(first.x - last.x) < 0.01 && Math.abs(first.y - last.y) < 0.01) {
      [first.inX, first.inY] = [last.inX, last.inY];
      nodes.pop();
    }
    if (nodes.length < 2) return;
    for (const node of nodes) {
      const [ax, ay, bx, by] = [node.x - node.inX, node.y - node.inY, node.outX - node.x, node.outY - node.y];
      const lengths = Math.hypot(ax, ay) * Math.hypot(bx, by);
      if (lengths > 0 && ax * bx + ay * by > 0 && Math.abs(ax * by - ay * bx) < 0.035 * lengths) node.smooth = true;
    }
    this.contours.push({ closed: true, nodes });
  }
}

const bias = (count: number) => (count < 1240 ? 107 : count < 33900 ? 1131 : 32768);
/** Operators run for one glyph; a damaged font could go on for ever. */
const MAX_STEPS = 200_000;

export interface CffOutlines {
  glyphCount: number;
  /** Names by glyph ID; undefined where the font has none. */
  names: (string | undefined)[];
  read(gid: number, place: Place): Outline;
  /** Where the outlines of the font vary. */
  peaks: number[][];
}

export function cffOutlines(t: View, isCff2: boolean): CffOutlines {
  const headerSize = t.u8(2);
  let top: Dict;
  let strings: View[] = [];
  let globalSubrs: View[];
  if (isCff2) {
    const topLength = t.u16(3);
    top = readDict(t.part(headerSize, topLength));
    globalSubrs = readIndex(t, headerSize + topLength, true).items;
  } else {
    const names = readIndex(t, headerSize, false);
    const tops = readIndex(t, names.end, false);
    top = readDict(itemAt(tops.items, 0));
    const stringIndex = readIndex(t, tops.end, false);
    strings = stringIndex.items;
    globalSubrs = readIndex(t, stringIndex.end, false).items;
  }
  const charStrings = readIndex(t, top.get(OP.charStrings)?.[0] ?? 0, isCff2).items;
  const glyphCount = charStrings.length;

  const privateOf = (dict: Dict): { subrs: View[]; vsindex: number } => {
    const [size = 0, at = 0] = dict.get(OP.private) ?? [];
    const own = size > 0 ? readDict(t.part(at, size)) : new Map<number, number[]>();
    const subrs = own.get(OP.subrs)?.[0];
    return { subrs: subrs === undefined ? [] : readIndex(t, at + subrs, isCff2).items, vsindex: own.get(OP.vsindex)?.[0] ?? 0 };
  };
  const fdArray = top.get(OP.fdArray)?.[0];
  const privates = fdArray === undefined ? [privateOf(top)] : readIndex(t, fdArray, isCff2).items.map((item) => privateOf(readDict(item)));
  const fonts = fontOfGlyph(t, top.get(OP.fdSelect)?.[0], glyphCount);
  const storeAt = top.get(OP.varStore)?.[0];
  const store = storeAt === undefined ? null : new VariationStore(t.part(storeAt + 2, t.length - storeAt - 2));

  const sids = isCff2 || top.has(OP.ros) ? [] : readCharset(t, top.get(OP.charset)?.[0] ?? 0, glyphCount);
  const textOf = (sid: number) => {
    if (sid < CFF_STANDARD_STRINGS.length) return CFF_STANDARD_STRINGS[sid];
    const item = strings[sid - CFF_STANDARD_STRINGS.length];
    return item && Array.from({ length: item.length }, (_, i) => String.fromCharCode(item.u8(i))).join("");
  };

  const run = (gid: number, place: Place, pen: Pen, state = { steps: 0 }, startDepth = 0): void => {
    const { subrs, vsindex } = privates[fonts(gid)] ?? { subrs: [], vsindex: 0 };
    let scalars = store?.scalars(vsindex, place) ?? [];
    let stack: number[] = [];
    let stems = 0;
    /** A width may come before the arguments of the first operator that takes any; hmtx has it too. */
    let first = !isCff2;
    const args = (count: number | "even") => {
      const extra = first && (count === "even" ? stack.length % 2 === 1 : stack.length > count);
      first = false;
      const taken = extra ? stack.slice(1) : stack;
      stack = [];
      return taken;
    };
    /** Curves that start and end along an axis in turn. */
    const alternating = (values: number[], horizontal: boolean) => {
      for (let i = 0; i + 4 <= values.length; i += 4) {
        const [a, b, c, d] = take(values, i, 4);
        const extra = values.length - i === 5 ? itemAt(values, i + 4) : 0;
        if (horizontal) pen.curve(a, 0, b, c, extra, d);
        else pen.curve(0, a, b, c, d, extra);
        horizontal = !horizontal;
      }
    };
    const execute = (code: View, depth: number): boolean => {
      for (let at = 0; at < code.length; ) {
        if (++state.steps > MAX_STEPS) throw new Error(`Glyph ${gid} has a damaged outline`);
        const b = code.u8(at++);
        if (b >= 32) {
          if (b <= 246) stack.push(b - 139);
          else if (b <= 250) stack.push((b - 247) * 256 + code.u8(at++) + 108);
          else if (b <= 254) stack.push(-(b - 251) * 256 - code.u8(at++) - 108);
          else (stack.push(code.i32(at) / 65536), (at += 4));
          continue;
        }
        switch (b) {
          case 28:
            stack.push(code.i16(at));
            at += 2;
            break;
          case 1: // hstem, vstem and their hintmask forms
          case 3:
          case 18:
          case 23:
            stems += args("even").length >> 1;
            break;
          case 19:
          case 20:
            stems += args("even").length >> 1;
            at += (stems + 7) >> 3;
            break;
          case 21: {
            const [dx = 0, dy = 0] = args(2);
            pen.move(dx, dy);
            break;
          }
          case 22:
            pen.move(args(1)[0] ?? 0, 0);
            break;
          case 4:
            pen.move(0, args(1)[0] ?? 0);
            break;
          case 5:
            for (let i = 0; i + 2 <= stack.length; i += 2) pen.line(...take(stack, i, 2));
            stack = [];
            break;
          case 6:
          case 7:
            stack.forEach((d, i) => ((b === 6) === (i % 2 === 0) ? pen.line(d, 0) : pen.line(0, d)));
            stack = [];
            break;
          case 8:
          case 24: {
            let i = 0;
            for (; i + 6 <= stack.length; i += 6) pen.curve(...take(stack, i, 6));
            if (b === 24) pen.line(...take(stack, i, 2));
            stack = [];
            break;
          }
          case 25: {
            let i = 0;
            for (; i + 8 <= stack.length; i += 2) pen.line(...take(stack, i, 2));
            pen.curve(...take(stack, i, 6));
            stack = [];
            break;
          }
          case 26:
          case 27: {
            const extra = stack.length % 4 === 1 ? stack.shift()! : 0;
            for (let i = 0; i + 4 <= stack.length; i += 4) {
              const [p, q, r, s] = take(stack, i, 4);
              const off = i === 0 ? extra : 0;
              if (b === 26) pen.curve(off, p, q, r, 0, s);
              else pen.curve(p, off, q, r, s, 0);
            }
            stack = [];
            break;
          }
          case 30:
          case 31:
            alternating(stack, b === 31);
            stack = [];
            break;
          case 10:
          case 29: {
            const list = b === 10 ? subrs : globalSubrs;
            const item = list[(stack.pop() ?? 0) + bias(list.length)];
            if (item && depth < 12 && execute(item, depth + 1)) return true;
            break;
          }
          case 11:
            return false;
          case 14: {
            const accent = args(stack.length >= 4 ? 4 : 0);
            pen.close();
            if (accent.length === 4 && depth < 12) {
              const [dx, dy, base, mark] = take(accent, 0, 4);
              for (const [code, x, y] of [[base, 0, 0], [mark, dx, dy]] as const) {
                const part = new Pen();
                [part.x, part.y] = [x, y];
                const gidOfPart = sids.indexOf(standardSid(code));
                if (gidOfPart > 0 && gidOfPart !== gid) run(gidOfPart, place, part, state, depth + 1);
                pen.contours.push(...part.contours);
              }
            }
            return true;
          }
          case 15: // vsindex
            scalars = store?.scalars(stack.pop() ?? 0, place) ?? [];
            break;
          case 16: { // blend
            const count = stack.pop() ?? 0;
            const deltas = stack.splice(stack.length - count * scalars.length);
            const base = stack.length - count;
            for (let i = 0; i < count; i++) {
              stack[base + i] = scalars.reduce((sum, scalar, r) => sum + scalar * itemAt(deltas, i * scalars.length + r), itemAt(stack, base + i));
            }
            break;
          }
          case 12: {
            const s = stack;
            stack = [];
            const op = code.u8(at++);
            if (op === 35) {
              pen.curve(...take(s, 0, 6));
              pen.curve(...take(s, 6, 6));
            } else if (op === 34) {
              const [dx1, dx2, dy2, dx3, dx4, dx5, dx6] = take(s, 0, 7);
              pen.curve(dx1, 0, dx2, dy2, dx3, 0);
              pen.curve(dx4, 0, dx5, -dy2, dx6, 0);
            } else if (op === 36) {
              const [dx1, dy1, dx2, dy2, dx3, dx4, dx5, dy5, dx6] = take(s, 0, 9);
              pen.curve(dx1, dy1, dx2, dy2, dx3, 0);
              pen.curve(dx4, 0, dx5, dy5, dx6, -(dy1 + dy2 + dy5));
            } else if (op === 37) {
              const [dx1, dy1, dx2, dy2, dx3, dy3, dx4, dy4, dx5, dy5, last] = take(s, 0, 11);
              const dx = dx1 + dx2 + dx3 + dx4 + dx5;
              const dy = dy1 + dy2 + dy3 + dy4 + dy5;
              const isWide = Math.abs(dx) > Math.abs(dy);
              pen.curve(dx1, dy1, dx2, dy2, dx3, dy3);
              pen.curve(dx4, dy4, dx5, dy5, isWide ? last : -dx, isWide ? -dy : last);
            } else throw new Error(`Glyph ${gid} uses an outline operator that is not supported`);
            break;
          }
          default:
            stack = [];
        }
      }
      return false;
    };
    execute(itemAt(charStrings, gid), startDepth);
    pen.close();
  };

  return {
    glyphCount,
    names: sids.map((sid, gid) => (gid === 0 ? ".notdef" : textOf(sid))),
    peaks: (store?.regions ?? []).map((region) => region.map(([, peak]) => peak)),
    read(gid, place) {
      const pen = new Pen();
      if (charStrings[gid]) run(gid, place, pen);
      return { contours: pen.contours, components: [], advanceDelta: null };
    },
  };
}

/** String IDs of the glyph names, by glyph ID. */
function readCharset(t: View, at: number, glyphCount: number): number[] {
  if (at <= 2) return Array.from({ length: glyphCount }, (_, gid) => gid); // ISOAdobe
  const format = t.u8(at++);
  if (format > 2) return [];
  const sids = [0];
  while (sids.length < glyphCount) {
    const first = t.u16(at);
    at += 2;
    let left = 0;
    if (format === 1) left = t.u8(at++);
    else if (format === 2) (left = t.u16(at)), (at += 2);
    for (let i = 0; i <= left && sids.length < glyphCount; i++) sids.push(first + i);
  }
  return sids;
}

/** Which font DICT a glyph uses. */
function fontOfGlyph(t: View, at: number | undefined, glyphCount: number): (gid: number) => number {
  if (at === undefined) return () => 0;
  const format = t.u8(at);
  if (format === 0) {
    t.checkCount(at + 1, glyphCount, 1);
    return (gid) => t.u8(at + 1 + gid);
  }
  const wide = format === 4;
  const count = wide ? t.u32(at + 1) : t.u16(at + 1);
  t.checkCount(at + (wide ? 5 : 3), count, wide ? 6 : 3);
  const fonts = new Uint16Array(glyphCount);
  for (let i = 0; i < count; i++) {
    const range = at + (wide ? 5 + i * 6 : 3 + i * 3);
    const [first, font, next] = wide ? [t.u32(range), t.u16(range + 4), t.u32(range + 6)] : [t.u16(range), t.u8(range + 2), t.u16(range + 3)];
    if (next > first) fonts.fill(font, first, Math.min(next, glyphCount));
  }
  return (gid) => fonts[gid] ?? 0;
}
