/** Finished fonts (OpenType, WOFF, WOFF2) as projects. */
import { readFont, type FontDecoders } from "@ductus/compiler";
import { asOpened, type OpenedFont } from "./opened.js";
import { glyphNameForCodepoint } from "../glyph-names.js";

export function openBinaryFont(bytes: Uint8Array, decoders: FontDecoders = {}): OpenedFont {
  const { project, warnings } = readFont(bytes, { ...decoders, glyphNameFor: glyphNameForCodepoint });
  return { project: asOpened(project), warnings };
}
