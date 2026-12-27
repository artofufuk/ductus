import type { GlyphData } from "@ductus/shared";
import { hasSameOutline, withOutline } from "@ductus/font-engine";

/** Whether two glyphs are the same. Outlines that are kept as text are compared as such. */
export const isEqualGlyph = (a: GlyphData, b: GlyphData): boolean => a === b || (hasSameOutline(a, b, isEqual) && isEqual(withOutline(a, []), withOutline(b, [])));

/** Whether two values would be the same JSON, whatever the order of their keys. */
export function isEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const [one, other] = [a as Record<string, unknown>, b as Record<string, unknown>];
  for (const key in one) if (!isEqual(one[key], other[key])) return false;
  for (const key in other) if (other[key] !== undefined && one[key] === undefined) return false;
  return true;
}
