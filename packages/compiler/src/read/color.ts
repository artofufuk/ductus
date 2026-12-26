/** The layers of color glyphs, from COLR version 0 and the first palette of CPAL. */
import type { View } from "../validate/context.js";

export interface ReadLayer {
  gid: number;
  /** Undefined for the color of the text. */
  fill: string | undefined;
}

/** Layers by glyph ID, from the back to the front. */
export function readColorLayers(colr: View | undefined, cpal: View | undefined): Map<number, ReadLayer[]> {
  const glyphs = new Map<number, ReadLayer[]>();
  if (!colr || !cpal) return glyphs;
  const colorCount = cpal.u16(2);
  const colors = cpal.u32(8) + cpal.u16(12) * 4;
  const hex = (value: number) => value.toString(16).padStart(2, "0");
  const colorOf = (index: number): string | undefined => {
    if (index >= colorCount) return undefined;
    const [b, g, r, a] = [0, 1, 2, 3].map((i) => cpal.u8(colors + index * 4 + i));
    return `#${hex(r)}${hex(g)}${hex(b)}${a === 255 ? "" : hex(a)}`;
  };
  const [count, basesAt, layersAt] = [colr.u16(2), colr.u32(4), colr.u32(8)];
  for (let i = 0; i < count; i++) {
    const base = basesAt + i * 6;
    const first = colr.u16(base + 2);
    const own = Array.from({ length: colr.u16(base + 4) }, (_, k): ReadLayer => {
      const at = layersAt + (first + k) * 4;
      return { gid: colr.u16(at), fill: colorOf(colr.u16(at + 2)) };
    });
    glyphs.set(colr.u16(base), own);
  }
  return glyphs;
}
