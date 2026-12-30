/**
 * A fixed place for each of the usual letters, so that A, D and B stand where
 * the alphabet has them and leave room for C, in whatever order they are drawn.
 * Every row holds letters of one kind. Letters of other scripts and those
 * without a character have no place here, and stand below: a chart of all of
 * Unicode would be larger than the canvas of Illustrator.
 */
import type { FontProject } from "@ductus/shared";
import type { Chart } from "./illustrator";

type Range = readonly [first: number, last: number];

/** Not longer than 32 places: with letters wider than theirs a row still ends before the edge of the canvas. */
const ROWS: readonly (readonly Range[])[] = [
  [[0x41, 0x5a]],
  [[0x61, 0x7a]],
  // Figures and punctuation
  [[0x30, 0x39], [0x21, 0x2f]],
  [[0x3a, 0x40], [0x5b, 0x60], [0x7b, 0x7e], [0xfb00, 0xfb04]],
  // Latin with accents
  [[0xa1, 0xbf]],
  [[0xc0, 0xdf]],
  [[0xe0, 0xff]],
  [[0x100, 0x11f]],
  [[0x120, 0x13f]],
  [[0x140, 0x15f]],
  [[0x160, 0x17f]],
  [[0x218, 0x21b], [0x1e9e, 0x1e9e], [0x2010, 0x2027]],
  [[0x2030, 0x203f]],
  // Currency
  [[0x20a0, 0x20bf]],
  // Greek
  [[0x380, 0x39f]],
  [[0x3a0, 0x3bf]],
  [[0x3c0, 0x3df]],
  // Cyrillic
  [[0x400, 0x41f]],
  [[0x420, 0x43f]],
  [[0x440, 0x45f]],
  [[0x490, 0x4af]]
];

const SEATS = new Map<number, readonly [number, number]>();
ROWS.forEach((ranges, row) => {
  let column = 0;
  for (const [first, last] of ranges) for (let codepoint = first; codepoint <= last; codepoint++) SEATS.set(codepoint, [row, column++]);
});

/** The places of the letters that have an artboard, and of `more`. */
export function chartOf({ glyphs }: Pick<FontProject, "glyphs">, more: readonly { name: string; unicode: number | null }[] = []): Chart {
  const seats: Record<string, readonly [number, number]> = {};
  const add = ({ name, unicode }: { name: string; unicode: number | null }) => {
    const seat = unicode === null ? undefined : SEATS.get(unicode);
    if (seat) seats[name] = seat;
  };
  for (const name in glyphs) if (glyphs[name].sourceDrawing) add(glyphs[name]);
  more.forEach(add);
  return { seats, rows: ROWS.length };
}
