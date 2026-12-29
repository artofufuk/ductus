/** Letters that are added to the font by hand. */
import { codepointForGlyphName, contoursBounds, glyphNameForCharacter, glyphNameForCodepoint } from "@ductus/font-engine";
import type { FontProject, GlyphData } from "@ductus/shared";
import { getActiveGlyphLayer } from "../state/project-store";
import type { GlyphSlot } from "../views/GlyphsView";
import { openOrCreateGlyphArtboardInIllustrator } from "./illustrator";
import { defaultAdvanceForGlyph, roomOf } from "./glyph-metrics";
import { layerNameOf } from "./master-layers";

const CELL_HEIGHT_PT = 180;

/** What somebody means who types a letter, the name of a glyph or U+XXXX. */
export function slotOf(text: string, project?: FontProject): Omit<GlyphSlot, "drawn"> {
  const code = /^U\+([0-9A-F]{4,6})$/i.exec(text);
  if (code || [...text].length === 1) {
    const unicode = code ? parseInt(code[1], 16) : text.codePointAt(0)!;
    const name = (project && glyphNameForCharacter(project, unicode)) ?? glyphNameForCodepoint(unicode);
    return { name, unicode, char: String.fromCodePoint(unicode) };
  }
  const unicode = codepointForGlyphName(text);
  return { name: text, unicode, char: unicode === null ? text : String.fromCodePoint(unicode) };
}

const usualAdvance = ({ char, unicode }: GlyphSlot, project: FontProject) => defaultAdvanceForGlyph(char, unicode, project.metrics.unitsPerEm);

/** The font with an empty glyph for `slot`. */
export function withGlyphFor(slot: GlyphSlot, project: FontProject, advanceWidth = usualAdvance(slot, project)): FontProject {
  const { name, unicode, char } = slot;
  const glyph: GlyphData = { name, unicode, character: char, status: "draft", advanceWidth, contours: [], anchors: [], components: [] };
  return { ...project, glyphs: { ...project.glyphs, [name]: glyph } };
}

/** Goes to the artboard of a letter, or makes one that shows what the font has of it. */
export async function openArtboardOf(slot: GlyphSlot, project: FontProject): Promise<{ isNew: boolean }> {
  const glyph = project.glyphs[slot.name];
  const layer = glyph && getActiveGlyphLayer(project, glyph);
  const contours = layer?.contours ?? [];
  const box = contoursBounds(contours);
  const { action } = await openOrCreateGlyphArtboardInIllustrator({
    glyphName: slot.name,
    glyphChar: slot.char,
    metrics: project.metrics,
    layerName: layerNameOf(project, project.activeMasterId),
    cellHeightPt: CELL_HEIGHT_PT,
    advanceWidth: layer?.advanceWidth ?? usualAdvance(slot, project),
    contours,
    ...(box && { room: roomOf(box) })
  });
  return { isNew: action === "created" };
}
