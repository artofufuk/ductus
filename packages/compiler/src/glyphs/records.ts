/** Reading glyf records back. */

/** Flag bits of a point in a simple record. */
const FLAG = { onCurve: 0x01, xShort: 0x02, yShort: 0x04, repeat: 0x08, xSameOrPositive: 0x10, ySameOrPositive: 0x20 } as const;

/** Reads big-endian values one after another. */
export class Cursor {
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

export const viewOf = (data: Uint8Array) => new DataView(data.buffer, data.byteOffset, data.byteLength);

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

export interface SimplePoints {
  xs: number[];
  ys: number[];
  onCurve: boolean[];
  /** Last point of each contour. */
  endPts: number[];
}

/** The points of a simple glyph; `cursor` is after the record's header. */
export function readSimplePoints(cursor: Cursor, contourCount: number): SimplePoints {
  const endPts = Array.from({ length: contourCount }, () => cursor.uint16());
  cursor.skip(cursor.uint16()); // instructions
  const flags = readFlags(cursor, (endPts[endPts.length - 1] ?? -1) + 1);
  return {
    xs: readAxis(cursor, flags, FLAG.xShort, FLAG.xSameOrPositive),
    ys: readAxis(cursor, flags, FLAG.yShort, FLAG.ySameOrPositive),
    onCurve: flags.map((flag) => (flag & FLAG.onCurve) !== 0),
    endPts,
  };
}
