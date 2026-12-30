/** From the font in the panel to the files of an export. */
import { compileOTF, compileTTF, compileVariableOTF, compileVariableTTF, encodeWoff2 } from "@ductus/compiler";
import { addExtremes, correctDirection, generateFeatures, hasFeature, isLeftToGenerator, masterProject, roundContours, styleProject, uniqueStyleFonts } from "@ductus/font-engine";
import type { FontInstance, FontProject, GlyphContour } from "@ductus/shared";
import { isSource, isVariable, type ExportFormat } from "./formats";

/** All styles as fonts of their own; else a master or a style is meant by `master:` or `style:` and its id or place in the list. */
export const ALL_STYLES = "all";

export interface FontOptions {
  autohint: boolean;
  includeColor: boolean;
  includeKerningAndMarks: boolean;
  removeOverlaps?: boolean;
  subset: { codepoints: number[] } | undefined;
}

export interface FontFile {
  name: string;
  bytes: Uint8Array;
  mime: string;
}

/** All styles as static fonts with unique PostScript names. */
export function fontsOfStyles(project: FontProject, styles: readonly FontInstance[]): FontProject[] {
  return uniqueStyleFonts(
    styles.map((own) => styleProject(project, own)),
    styles.map((own) => own.postscriptName)
  );
}

/** A master or a style as a font of its own. */
export function fontOf(project: FontProject, style: string, styles: readonly FontInstance[]): FontProject {
  const [kind, id] = [style.slice(0, style.indexOf(":")), style.slice(style.indexOf(":") + 1)];
  const own = kind === "style" ? styles[Number(id)] : undefined;
  return own ? styleProject(project, own) : masterProject(project, id);
}

/** Letters ready for their format. Masters of a variable font and of sources keep their points, or they would not fit together. */
export function prepared(font: FontProject, format: ExportFormat): FontProject {
  const mayGetPoints = font.masters.length < 2 || !(isVariable(format) || isSource(format));
  const ready = <Layer extends { advanceWidth: number; contours: GlyphContour[] }>(layer: Layer): Layer => ({
    ...layer,
    advanceWidth: Math.max(0, Math.round(layer.advanceWidth)),
    contours: roundContours(mayGetPoints ? addExtremes(correctDirection(layer.contours)) : layer.contours)
  });
  const glyphs = Object.entries(font.glyphs).map(([name, glyph]) => {
    const layers = glyph.layers && Object.fromEntries(Object.entries(glyph.layers).map(([id, layer]) => [id, ready(layer)]));
    return [name, { ...ready(glyph), ...(layers && { layers }) }] as const;
  });
  return { ...font, glyphs: Object.fromEntries(glyphs) };
}

const POSITIONING = ["kern", "vkrn", "mark", "mkmk"];

/** The font with the features switched off that move letters. */
const withoutPositioning = (font: FontProject): FontProject => ({
  ...font,
  features: [...font.features.filter(({ tag }) => !POSITIONING.includes(tag)), ...POSITIONING.map((tag) => ({ tag, title: tag, code: "", enabled: false, autoGenerate: true }))]
});

/** The files of one font, and `notes` on what the compiler left out. `compress` is Brotli, which only Illustrator has. */
export function fontFilesOf(font: FontProject, name: string, format: ExportFormat, options: FontOptions, compress: ((data: Uint8Array) => Uint8Array) | null): { files: FontFile[]; notes: string[] } {
  const { includeKerningAndMarks, removeOverlaps = false, ...rest } = options;
  const features = generateFeatures(includeKerningAndMarks ? font : withoutPositioning(font));
  const notes: string[] = [];
  const settings = {
    ...rest,
    removeOverlaps: isVariable(format) ? false : removeOverlaps,
    quadraticTolerance: 1,
    features,
    includeKerning: includeKerningAndMarks && hasFeature(font, "kern", features),
    includeMarks: includeKerningAndMarks && hasFeature(font, "mark", features),
    includeVerticalKerning: includeKerningAndMarks && isLeftToGenerator(font, "vkrn"),
    // It joins letters, so it stays without the kerning too
    includeCursive: isLeftToGenerator(font, "curs"),
    omitFeatureLineNumbers: !includeKerningAndMarks
  };
  const make = (compile: typeof compileOTF): Uint8Array => {
    const { bytes, report } = compile(font, settings);
    for (const warning of report.exportNotes ?? []) notes.push(warning);
    for (const statement of report.unsupportedFeatures) notes.push(`Feature code that was left out: ${statement}`);
    const [damage] = report.validation?.errors ?? [];
    if (damage) throw new Error(`The font would be damaged (${damage.table}: ${damage.message})`);
    return bytes;
  };
  const file = (extension: string, bytes: Uint8Array): FontFile => ({ name: `${name}.${extension}`, bytes, mime: `font/${extension}` });
  const web = (bytes: Uint8Array): FontFile => {
    if (!compress) throw new Error("Web fonts can be made in Illustrator only");
    return file("woff2", encodeWoff2(bytes, compress));
  };
  const filesOf = (): FontFile[] => {
    switch (format) {
      case "otf":
        return [file("otf", make(compileOTF))];
      case "ttf":
        return [file("ttf", make(compileTTF))];
      case "woff2":
        return [web(make(compileTTF))];
      case "variable":
        return [file("ttf", make(compileVariableTTF))];
      case "variable-otf":
        return [file("otf", make(compileVariableOTF))];
      case "variable-woff2":
        return [web(make(compileVariableTTF))];
      default: {
        const ttf = make(compileTTF);
        return [file("ttf", ttf), file("otf", make(compileOTF)), web(ttf)];
      }
    }
  };
  return { files: filesOf(), notes };
}
