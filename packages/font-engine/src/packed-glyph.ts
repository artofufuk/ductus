/**
 * Glyphs whose outline is a text until somebody asks for its points. A Chinese
 * font has 65,000 of them, of which a thousand at most are on artboards: as
 * points all of them are 200 MB in every panel, as text a fifth of that.
 *
 * Such a glyph is used like any other. Code that goes through all glyphs of a
 * font asks hasOutline() and outlineOf() instead of reading `contours`, which
 * would leave the points of all of them in memory.
 */
import type { FontProject, GlyphContour } from "@ductus/shared";
import { packContours, unpackContours } from "./outline-text.js";

const TEXT = Symbol("text");
const POINTS = Symbol("points");

interface Drawn {
  contours: GlyphContour[];
}

/** What a packed glyph, or a layer of one, has beside its own fields. */
interface Packed extends Drawn {
  [TEXT]: string | undefined;
  [POINTS]: GlyphContour[] | undefined;
}

// One pair of functions for all of them, so that they share their shape in memory
const contours: PropertyDescriptor & ThisType<Packed> = {
  configurable: true,
  enumerable: true,
  get() {
    return (this[POINTS] ??= unpackContours(this[TEXT]!));
  },
  set(value: GlyphContour[]) {
    this[POINTS] = value;
    this[TEXT] = undefined;
  },
};

const textIn = (own: Drawn): string | undefined => (own as Partial<Packed>)[TEXT];

/** Whether the outline is there as text. */
export const isPacked = (own: Drawn): boolean => textIn(own) !== undefined;

function setOutlineText<T extends object>(own: T, text: string): T & Drawn {
  Object.defineProperty(own, TEXT, { value: text, writable: true });
  Object.defineProperty(own, POINTS, { value: undefined, writable: true });
  return Object.defineProperty(own, "contours", contours) as T & Drawn;
}

/** A glyph or layer, `own` being all of it but the outline. */
export const withOutlineText = <T extends Drawn>(own: Omit<T, "contours">, text: string): T => setOutlineText({ ...own }, text) as unknown as T;

/** Turns the outline of this very glyph or layer into text, for one that is kept but may never be looked at again. */
export function putAway(own: Drawn): void {
  if (isPacked(own)) (own as Packed)[POINTS] = undefined;
  else {
    const text = own.contours.length > 0 ? packContours(own.contours) : null;
    if (text !== null) setOutlineText(own, text);
  }
}

/** The same glyph or layer with its outline as text, or itself when that has nothing to pack. */
export function packed<T extends Drawn>(own: T): T {
  if (textIn(own) !== undefined) return own;
  const text = own.contours.length > 0 ? packContours(own.contours) : null;
  if (text === null) return own;
  const { contours: _points, ...rest } = own;
  return withOutlineText<T>(rest, text);
}

/** The outline as text, null for one without contours, or with colors or parts of units. */
export function outlineText(own: Drawn): string | null {
  return textIn(own) ?? (own.contours.length > 0 ? packContours(own.contours) : null);
}

/** `fields` with the outline of `own`, which stays a text there when it is one. */
export function withOutlineOf<T extends object>(fields: T, own: Drawn): T & Drawn {
  const text = textIn(own);
  return text === undefined ? { ...fields, contours: own.contours } : setOutlineText(fields, text);
}

/** Whether there are contours. */
export function hasOutline(own: Drawn): boolean {
  return textIn(own) !== undefined || own.contours.length > 0;
}

/** The contours, to look at once: the glyph does not keep them. */
export function outlineOf(own: Drawn): GlyphContour[] {
  const text = textIn(own);
  return text === undefined ? own.contours : ((own as Packed)[POINTS] ?? unpackContours(text));
}

/** Whether two glyphs or layers have the same outline, `isEqual` saying it for contours. */
export function hasSameOutline(a: Drawn, b: Drawn, isEqual: (a: unknown, b: unknown) => boolean): boolean {
  const [one, other] = [textIn(a), textIn(b)];
  return one !== undefined && other !== undefined ? one === other : isEqual(outlineOf(a), outlineOf(b));
}

/** All fields but the outline, which is not unpacked for it. */
function fieldsOf(own: object): Record<string, unknown> {
  const fields: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(Object.getOwnPropertyDescriptors(own))) if (field.enumerable && key !== "contours") fields[key] = field.value;
  return fields;
}

/** A copy with other contours, for which those that it has are not unpacked. */
export const withOutline = <T extends Drawn>(own: T, outline: GlyphContour[]): T => ({ ...fieldsOf(own), contours: outline }) as unknown as T;

/** A copy with the outline of `drawn`, a text if it is one there, and with other `fields`; undefined leaves one out. */
export function withOutlineFrom<T extends Drawn>(own: T, drawn: Drawn, fields: Partial<Omit<T, "contours">>): T {
  const copy: Record<string, unknown> = { ...fieldsOf(own), ...fields };
  for (const key in copy) if (copy[key] === undefined) delete copy[key];
  return withOutlineOf(copy, drawn) as unknown as T;
}

/**
 * Whether the drawings are meant as a color font: some glyph has parts in
 * different colors. A single one is more likely a sketch in blue, and white on
 * black a counter that somebody drew instead of cutting it out.
 */
export function isColorFont({ glyphs }: Pick<FontProject, "glyphs">): boolean {
  return Object.values(glyphs).some((glyph) => {
    // An outline with colors is never a text
    if (isPacked(glyph)) return false;
    const colors = new Set(glyph.contours.map(({ fill }) => fill ?? "").filter((fill) => fill.toLowerCase() !== "#ffffff"));
    return colors.size > 1 || glyph.contours.some(({ gradient }) => gradient);
  });
}
