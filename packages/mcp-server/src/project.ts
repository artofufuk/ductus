/** The project that the tools work on, kept in memory while the server runs. */
import type { FontProject, FontVerticalMetrics, GlyphData } from "@ductus/shared";

const METRICS: FontVerticalMetrics = {
  unitsPerEm: 1000,
  ascender: 800,
  descender: -200,
  capHeight: 720,
  xHeight: 520,
  baseline: 0,
  italicAngle: 0,
  lineGap: 0,
};

export const UNTITLED: FontProject = {
  schemaVersion: "1.0",
  id: "untitled-typeface",
  familyName: "Untitled Sans",
  styleName: "Regular",
  postscriptName: "UntitledSans-Regular",
  versionMajor: 0,
  versionMinor: 1,
  metrics: METRICS,
  axes: [{ tag: "wght", name: "Weight", min: 100, default: 400, max: 900 }],
  masters: [
    { id: "regular", name: "Regular", illustratorLayerName: "Master_Regular", location: { wght: 400 }, metrics: METRICS },
  ],
  activeMasterId: "regular",
  glyphs: {},
  kerning: [],
  kerningClasses: { left: {}, right: {} },
  features: [{ tag: "kern", title: "Kerning", enabled: true, autoGenerate: true, code: "# Auto-generated kerning" }],
};

export class Workspace {
  /** Replaced as a whole on every change, never changed in place. */
  project: FontProject = UNTITLED;

  /** The glyph with this name; throws when there is none. */
  glyph(name: string): GlyphData {
    const glyph = this.project.glyphs[name];
    if (!glyph) throw new Error(`Glyph '${name}' not found.`);
    return glyph;
  }

  /** Adds a glyph, or replaces the one with its name. */
  setGlyph(glyph: GlyphData): void {
    this.project = { ...this.project, glyphs: { ...this.project.glyphs, [glyph.name]: glyph } };
  }
}
