/**
 * Runs the instructions that the hinter writes, as FreeType and Windows run
 * them, to show what letters look like at a size. It knows the instructions of
 * these programs and moves points up and down only.
 */

/** Points of a glyph in units, by contour. */
export type Rings = readonly (readonly { x: number; y: number; onCurve: boolean }[])[];

/** How far a stroke may be from the usual one and still be taken for it: 17/16 of a pixel. */
const CUT_IN = 68;
const PIXEL = 64;
/** No program of the hinter comes near it. */
const MOST_STEPS = 100000;

const awayFromZero = (value: number) => (value < 0 ? -Math.floor(-value + 0.5) : Math.floor(value + 0.5));
const mulFix = (a: number, b: number) => awayFromZero((a * b) / 65536);
const toGrid = (value: number) => (value >= 0 ? Math.max(0, (value + 32) & -64) : Math.min(0, -((32 - value) & -64)));

export class HintInterpreter {
  /** Units to 1/64 pixel, in 1/65536. */
  private readonly scale: number;
  private readonly cvt: number[];
  /** The program for the font says that letters stay as they are at this size. */
  private isOff = false;

  constructor(cvt: readonly number[], prep: Uint8Array, unitsPerEm: number, private readonly size: number) {
    this.scale = Math.round((size * PIXEL * 65536) / unitsPerEm);
    this.cvt = cvt.map((value) => mulFix(value, this.scale));
    this.run(prep, []);
  }

  private scaled(rings: Rings): { x: number; y: number; onCurve: boolean }[][] {
    return rings.map((ring) => ring.map(({ x, y, onCurve }) => ({ x: mulFix(x, this.scale) / PIXEL, y: mulFix(y, this.scale) / PIXEL, onCurve })));
  }

  /** Where the points are, in pixels; without a program where they would be anyway. */
  place(rings: Rings, program: Uint8Array | null): { x: number; y: number; onCurve: boolean }[][] {
    const placed = this.scaled(rings);
    if (!program || this.isOff) return placed;
    const heights = this.run(program, rings);
    let i = 0;
    return placed.map((ring) => ring.map((point) => ({ ...point, y: heights[i++] / PIXEL })));
  }

  private run(code: Uint8Array, rings: Rings): number[] {
    const units = rings.flatMap((ring) => ring.map(({ y }) => y));
    const before = units.map((y) => mulFix(y, this.scale));
    const now = [...before];
    const isTouched = units.map(() => false);
    const stack: number[] = [];
    const pop = () => stack.pop() ?? 0;
    let [rp0, rp1, rp2] = [0, 0, 0];
    const move = (point: number, to: number) => {
      now[point] = to;
      isTouched[point] = true;
    };
    /** From the start of an IF or ELSE to the ELSE or EIF that belongs to it. */
    const skip = (from: number, stopsAtElse: boolean): number => {
      let at = from;
      for (let depth = 0; at < code.length; at++) {
        const op = code[at];
        if (op === 0x40) at += code[at + 1] + 1;
        else if (op === 0x41) at += code[at + 1] * 2 + 1;
        else if (op >= 0xb0 && op <= 0xb7) at += op - 0xaf;
        else if (op >= 0xb8 && op <= 0xbf) at += (op - 0xb7) * 2;
        else if (op === 0x58) depth++;
        else if (op === 0x59 && depth-- === 0) return at;
        else if (op === 0x1b && depth === 0 && stopsAtElse) return at;
      }
      return at;
    };
    for (let at = 0, steps = 0; at < code.length && steps < MOST_STEPS; at++, steps++) {
      const op = code[at];
      if (op >= 0xb0 && op <= 0xb7) {
        for (let n = op - 0xaf; n > 0; n--) stack.push(code[++at]);
      } else if (op >= 0xb8 && op <= 0xbf) {
        for (let n = op - 0xb7; n > 0; n--, at += 2) stack.push(((code[at + 1] << 24) | (code[at + 2] << 16)) >> 16);
      } else if (op >= 0xc0 && op <= 0xdf) {
        const point = pop();
        const own = mulFix(units[point] - units[rp0], this.scale);
        move(point, now[rp0] + this.distance(own, own, op));
        [rp1, rp2] = [rp0, point];
        if (op & 0x10) rp0 = point;
      } else if (op >= 0xe0) {
        const [usual, point] = [this.cvt[pop()] ?? 0, pop()];
        const own = before[point] - before[rp0];
        const signed = own < 0 !== usual < 0 ? -usual : usual;
        move(point, now[rp0] + this.distance(op & 0x04 && Math.abs(signed - own) > CUT_IN ? own : signed, own, op));
        [rp1, rp2] = [rp0, point];
        if (op & 0x10) rp0 = point;
      } else {
        switch (op) {
          case 0x00: break; // SVTCA: up and down is all there is
          case 0x10: rp0 = pop(); break;
          case 0x11: rp1 = pop(); break;
          case 0x12: rp2 = pop(); break;
          case 0x1b: at = skip(at + 1, false); break; // the part before was done
          case 0x2f: { const point = pop(); move(point, toGrid(now[point])); rp0 = rp1 = point; break; }
          case 0x3f: {
            const [index, point] = [pop(), pop()];
            const wanted = this.cvt[index] ?? 0;
            move(point, toGrid(Math.abs(wanted - now[point]) > CUT_IN ? now[point] : wanted));
            rp0 = rp1 = point;
            break;
          }
          case 0x30: this.interpolate(rings, units, before, now, isTouched); break;
          case 0x38: { const [amount, point] = [pop(), pop()]; if (isTouched[point]) move(point, now[point] + amount); break; }
          case 0x39: {
            const point = pop();
            const [range, own] = [units[rp2] - units[rp1], units[point] - units[rp1]];
            if (range !== 0) move(point, now[rp1] + awayFromZero((own * (now[rp2] - now[rp1])) / range));
            break;
          }
          case 0x3c: move(pop(), now[rp0]); break;
          case 0x44: { const [value, index] = [pop(), pop()]; this.cvt[index] = value; break; }
          case 0x45: stack.push(this.cvt[pop()] ?? 0); break;
          case 0x4b: stack.push(this.size); break;
          case 0x50: { const [b, a] = [pop(), pop()]; stack.push(a < b ? 1 : 0); break; }
          case 0x52: { const [b, a] = [pop(), pop()]; stack.push(a > b ? 1 : 0); break; }
          case 0x54: { const [b, a] = [pop(), pop()]; stack.push(a === b ? 1 : 0); break; }
          case 0x58: if (pop() === 0) at = skip(at + 1, true); break;
          case 0x59: break;
          case 0x60: { const [b, a] = [pop(), pop()]; stack.push(a + b); break; }
          case 0x61: { const [b, a] = [pop(), pop()]; stack.push(a - b); break; }
          case 0x64: stack.push(Math.abs(pop())); break;
          case 0x68: stack.push(toGrid(pop())); break;
          case 0x85: case 0x8d: pop(); break; // how thin parts are drawn
          case 0x88: pop(); stack.push(0); break; // neither turned nor stretched
          case 0x8e: { const [selector, value] = [pop(), pop()]; if (selector === 1) this.isOff = value === 1; break; }
          default: throw new Error(`The hinter does not write instruction 0x${op.toString(16)}`);
        }
      }
    }
    return now;
  }

  private distance(wanted: number, own: number, op: number): number {
    const rounded = op & 0x04 ? toGrid(wanted) : wanted;
    if (!(op & 0x08)) return rounded;
    return own >= 0 ? Math.max(rounded, PIXEL) : Math.min(rounded, -PIXEL);
  }

  /** Points that were not set follow those before and after them on their contour. */
  private interpolate(rings: Rings, units: readonly number[], before: readonly number[], now: number[], isTouched: readonly boolean[]): void {
    let start = 0;
    for (const { length } of rings) {
      const set = Array.from({ length }, (_, i) => start + i).filter((i) => isTouched[i]);
      set.forEach((from, k) => {
        const to = set[(k + 1) % set.length];
        const [low, high] = units[from] <= units[to] ? [from, to] : [to, from];
        const [lowMove, highMove] = [now[low] - before[low], now[high] - before[high]];
        const between = units[high] === units[low] || now[high] === now[low] ? null : awayFromZero(((now[high] - now[low]) * 65536) / (units[high] - units[low]));
        for (let i = start + ((from - start + 1) % length); i !== to; i = start + ((i - start + 1) % length)) {
          if (set.length === 1) now[i] = before[i] + lowMove;
          else if (before[i] <= before[low]) now[i] = before[i] + lowMove;
          else if (before[i] >= before[high]) now[i] = before[i] + highMove;
          else now[i] = between === null ? now[low] : now[low] + mulFix(units[i] - units[low], between);
        }
      });
      start += length;
    }
  }
}
