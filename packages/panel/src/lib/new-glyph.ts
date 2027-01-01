/** Letters that are added to the font by hand. */
import { codepointForGlyphName, contoursBounds, createOutlineResolver, glyphNameForCharacter, glyphNameForCodepoint } from "@ductus/font-engine";
import type { FontProject, GlyphData } from "@ductus/shared";
import { getActiveGlyphLayer } from "../state/project-store";
import type { GlyphSlot } from "../views/GlyphsView";
import { chartOf } from "./chart";
import { openOrCreateGlyphArtboardInIllustrator, type OpenedArtboard } from "./illustrator";
import { defaultAdvanceForGlyph, roomOf } from "./glyph-metrics";
import { layerNameOf } from "./master-layers";

const CELL_HEIGHT_PT = 180;
const outlineWithParts = createOutlineResolver();

/** What somebody means who types a letter, the name of a glyph or U+XXXX. */
export function slotOf(text: string, project?: FontProject): Omit<GlyphSlot, "drawn"> {
  const code = /^U\+([0-9A-F]{4,6})$/i.exec(text);
  if (code || [...text].length === 1) {
    const unicode = code ? parseInt(code[1], 16) : text.codePointAt(0)!;
    if (unicode >= 0 && unicode <= 0x10ffff) {
      const name = (project && glyphNameForCharacter(project, unicode)) ?? glyphNameForCodepoint(unicode);
      return { name, unicode, char: String.fromCodePoint(unicode) };
    }
  }
  const unicode = codepointForGlyphName(text);
  return { name: text, unicode, char: unicode === null ? text : String.fromCodePoint(unicode) };
}

/** The width that a new letter begins with. A ligature is as wide as its letters. */
function usualAdvance({ name, char, unicode }: GlyphSlot, project: FontProject): number {
  const parts = name.includes("_") && !/[._]$|^_|\./.test(name) ? name.split("_") : unicode !== null && unicode >= 0xfb00 && unicode <= 0xfb06 ? [...char.normalize("NFKC")] : [];
  const { unitsPerEm } = project.metrics;
  if (parts.length < 2) return defaultAdvanceForGlyph(char, unicode, unitsPerEm);
  return parts.reduce((sum, part) => {
    const glyph = project.glyphs[part];
    const cp = codepointForGlyphName(part);
    return sum + (glyph ? getActiveGlyphLayer(project, glyph).advanceWidth : defaultAdvanceForGlyph(cp === null ? part : String.fromCodePoint(cp), cp, unitsPerEm));
  }, 0);
}

/** The font with an empty glyph for `slot`. */
export function withGlyphFor(slot: GlyphSlot, project: FontProject, advanceWidth = usualAdvance(slot, project)): FontProject {
  const { name, unicode, char } = slot;
  const glyph: GlyphData = { name, unicode, character: char, status: "draft", advanceWidth, contours: [], anchors: [], components: [] };
  return { ...project, glyphs: { ...project.glyphs, [name]: glyph } };
}

/** Goes to the artboard of a letter, or makes one that shows what the font has of it. A new one stands in its place of the chart where the document is arranged so. */
export async function openArtboardOf(slot: GlyphSlot, project: FontProject): Promise<OpenedArtboard> {
  const glyph = project.glyphs[slot.name];
  const layer = glyph && getActiveGlyphLayer(project, glyph);
  const contours = layer?.contours ?? [];
  // One that is made of others needs room for them, too
  const box = contoursBounds(glyph ? outlineWithParts(project, slot.name, project.activeMasterId) : contours);
  return openOrCreateGlyphArtboardInIllustrator({
    familyName: project.familyName,
    glyphName: slot.name,
    // The faint character to draw over is not for a letter whose parts show it
    glyphChar: box ? " " : slot.char,
    metrics: project.metrics,
    layerName: layerNameOf(project, project.activeMasterId),
    cellHeightPt: CELL_HEIGHT_PT,
    advanceWidth: layer?.advanceWidth ?? usualAdvance(slot, project),
    contours,
    ...(box && { room: roomOf(box) }),
    chart: chartOf(project, [slot])
  });
}
