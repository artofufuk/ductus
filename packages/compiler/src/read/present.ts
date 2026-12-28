/**
 * What a font file has to hold. A damaged one may leave something out, and what
 * is not there must not be computed with: NaN would go all the way into the
 * outlines and be saved with them.
 */
export function present<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("The font file is damaged: something that it refers to is missing");
  return value;
}

/** The element of a list that has to be there. */
export const at = <T>(list: ArrayLike<T>, index: number): T => present(list[index]);
