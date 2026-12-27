/** Finished fonts (OpenType, WOFF, WOFF2) as projects. */
import { readFontInSteps, type FontDecoders, type ReadFontOptions } from "@ductus/compiler";
import { glyphNameForCodepoint } from "../glyph-names.js";
import { packed } from "../packed-glyph.js";
import { asOpened, drained, type OpenedFont } from "./opened.js";

/** From here on the outlines of a font are kept as text, see packed-glyph.ts. */
const MANY_GLYPHS = 2000;

const keep: NonNullable<ReadFontOptions["keep"]> = (glyph, count) => {
  if (count < MANY_GLYPHS) return glyph;
  for (const [id, layer] of Object.entries(glyph.layers ?? {})) glyph.layers![id] = packed(layer);
  return packed(glyph);
};

export function openBinaryFont(bytes: Uint8Array, decoders: FontDecoders = {}): OpenedFont {
  return drained(openBinaryFontInSteps(bytes, decoders));
}

export function* openBinaryFontInSteps(bytes: Uint8Array, decoders: FontDecoders): Generator<number, OpenedFont> {
  const { project, warnings } = yield* readFontInSteps(bytes, { ...decoders, glyphNameFor: glyphNameForCodepoint, keep });
  return { project: asOpened(project), warnings };
}
