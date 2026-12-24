/** Reads compiled glyf records back as the points that gvar moves. */
import type { TrueTypeOutlines } from "../glyphs/glyf.js";

export interface GlyphPoints {
  /** x0, y0, x1, y1, ... with the four phantom points last. */
  coords: number[];
  /** Last point of each contour (each component of a composite counts as one). */
  endPts: number[];
  /** Everything that must match between masters: contour ends, on-curve flags, components. */
  structure: string;
}

/** Points at the end of every gvar glyph: the horizontal and vertical origins and advances. */
export const PHANTOM_POINTS = 4;

/** The advance width, as the distance between the first two phantom points. */
export function advanceOf({ coords }: GlyphPoints): number {
  const origin = coords.length - PHANTOM_POINTS * 2;
  return coords[origin + 2] - coords[origin];
}

const FLAG = { onCurve: 0x01, xShort: 0x02, yShort: 0x04, repeat: 0x08, xSameOrPositive: 0x10, ySameOrPositive: 0x20 } as const;
const COMPONENT_MORE = 0x0020;
/** F2Dot14 values of a component's transform, by its flag. */
const TRANSFORM_VALUES = [
  [0x0008, 1],
  [0x0040, 2],
  [0x0080, 4],
] as const;

/** Reads big-endian values one after another. */
class Cursor {
  constructor(
    private readonly view: DataView,
    private at: number
  ) {}

  uint8(): number {
    return this.view.getUint8(this.at++);
  }

  uint16(): number {
    this.at += 2;
    return this.view.getUint16(this.at - 2);
  }

  int16(): number {
    this.at += 2;
    return this.view.getInt16(this.at - 2);
  }

  skip(bytes: number): void {
    this.at += bytes;
  }
}

const viewOf = (data: Uint8Array) => new DataView(data.buffer, data.byteOffset, data.byteLength);

function readFlags(cursor: Cursor, count: number): number[] {
  const flags: number[] = [];
  while (flags.length < count) {
    const flag = cursor.uint8();
    const repeat = flag & FLAG.repeat ? cursor.uint8() : 0;
    for (let i = 0; i <= repeat; i++) flags.push(flag);
  }
  return flags;
}

/** The positions on one axis, from their deltas. */
function readAxis(cursor: Cursor, flags: number[], short: number, sameOrPositive: number): number[] {
  let value = 0;
  return flags.map((flag) => {
    if (flag & short) value += flag & sameOrPositive ? cursor.uint8() : -cursor.uint8();
    else if (!(flag & sameOrPositive)) value += cursor.int16();
    return value;
  });
}

function readSimple(cursor: Cursor, contourCount: number): GlyphPoints {
  const endPts = Array.from({ length: contourCount }, () => cursor.uint16());
  cursor.skip(cursor.uint16()); // instructions
  const flags = readFlags(cursor, (endPts[endPts.length - 1] ?? -1) + 1);
  const xs = readAxis(cursor, flags, FLAG.xShort, FLAG.xSameOrPositive);
  const ys = readAxis(cursor, flags, FLAG.yShort, FLAG.ySameOrPositive);
  return {
    coords: xs.flatMap((x, i) => [x, ys[i]]),
    endPts,
    structure: `simple ${endPts.join(",")} ${flags.map((flag) => flag & FLAG.onCurve).join("")}`,
  };
}

/** Components as the static compiler writes them, with 16-bit offsets. Each offset is a point to gvar. */
function readComposite(cursor: Cursor): GlyphPoints {
  const coords: number[] = [];
  const components: string[] = [];
  for (let more = true; more; ) {
    const flags = cursor.uint16();
    const base = cursor.uint16();
    coords.push(cursor.int16(), cursor.int16());
    const [, count] = TRANSFORM_VALUES.find(([flag]) => flags & flag) ?? [0, 0];
    components.push([base, ...Array.from({ length: count }, () => cursor.int16())].join(","));
    more = (flags & COMPONENT_MORE) !== 0;
  }
  return { coords, endPts: components.map((_, i) => i), structure: `composite ${components.join(";")}` };
}

/** The points of every glyph, in glyph ID order. */
export function readGlyphPoints({ glyphs, glyf, loca, hmtx }: TrueTypeOutlines): GlyphPoints[] {
  const [glyfView, locaView, hmtxView] = [glyf, loca, hmtx].map(viewOf);
  return glyphs.map(({ gid }) => {
    const start = locaView.getUint32(gid * 4);
    const end = locaView.getUint32(gid * 4 + 4);
    let points: GlyphPoints = { coords: [], endPts: [], structure: "empty" };
    let xMin = 0;
    if (end > start) {
      const contourCount = glyfView.getInt16(start);
      xMin = glyfView.getInt16(start + 2);
      const cursor = new Cursor(glyfView, start + 10);
      points = contourCount >= 0 ? readSimple(cursor, contourCount) : readComposite(cursor);
    }
    const origin = xMin - hmtxView.getInt16(gid * 4 + 2);
    points.coords.push(origin, 0, origin + hmtxView.getUint16(gid * 4), 0, 0, 0, 0, 0);
    return points;
  });
}
