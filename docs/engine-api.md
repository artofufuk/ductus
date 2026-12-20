# engine API contract

Binding interface between `@ductus/font-engine`, `@ductus/compiler`, `@ductus/panel`, and `@ductus/mcp-server`. All types come from `@ductus/shared`.

## conventions

- Units: font units (UPM), y-up, origin at baseline and left edge of the advance.
- Direction: PostScript (outer contours counter-clockwise, counters clockwise), identical to UFO. The TrueType compiler reverses on output.
- `GlyphNode.degree` describes the segment that starts at this node and ends at the next node. `outX/outY` is the first control of a cubic (or the single control of a quadratic), the next node's `inX/inY` is the second control. For degree 1 the handles equal the anchor.
- Default master outline lives on `GlyphData` itself. Other masters live in `GlyphData.layers[masterId]`. The default master is the master whose `location` equals every axis `default`; if none matches, `project.masters[0]`.
- Kerning classes: left names start with `@MMK_L_` or `public.kern1.`, right names with `@MMK_R_` or `public.kern2.`. Pair sides that are not class names are glyph names. Priority: glyph-glyph, glyph-class, class-glyph, class-class.
- All functions are pure and immutable: they return new objects and never mutate inputs.
- `@ductus/font-engine` and `@ductus/compiler` main entry points must not import Node built-ins, so they bundle into the CEP panel and the browser. File system helpers live in `@ductus/font-engine/node`.

## @ductus/font-engine (pure)

```ts
// outline.ts
export type Matrix = [number, number, number, number, number, number]; // a b c d e f
export function contourArea(contour: GlyphContour): number;            // signed, curve-aware; > 0 counter-clockwise
export function reverseContour(contour: GlyphContour): GlyphContour;
export function correctDirection(contours: GlyphContour[]): GlyphContour[]; // nesting-depth based, PostScript direction
export function addExtremes(contours: GlyphContour[]): GlyphContour[];   // split cubics at interior x/y extrema
export function roundContours(contours: GlyphContour[]): GlyphContour[];
export function transformContours(contours: GlyphContour[], m: Matrix): GlyphContour[];
export function contoursBounds(contours: GlyphContour[]): { xMin: number; yMin: number; xMax: number; yMax: number } | null; // exact curve bounds
export function splitSegment(contour: GlyphContour, nodeIndex: number, t: number): GlyphContour;
export function deleteNode(contour: GlyphContour, nodeIndex: number): GlyphContour; // keeps curve shape approximately
export function setStartNode(contour: GlyphContour, nodeIndex: number): GlyphContour;

// components.ts
export function decomposeGlyph(project: FontProject, glyphName: string, masterId?: string): GlyphContour[]; // own contours + resolved components, recursive
export interface DiacriticRecipe { name: string; unicode: number; base: string; marks: { glyph: string; anchor: string }[] }
export const DIACRITIC_RECIPES: DiacriticRecipe[]; // Latin-1 Supplement + Latin Extended-A, including Turkish
export function buildComposite(project: FontProject, recipe: DiacriticRecipe): GlyphData | null;   // anchor based placement
export function buildAllComposites(project: FontProject, opts?: { overwrite?: boolean }): { project: FontProject; built: string[]; skipped: string[] };

// metrics.ts
export function glyphBounds(project: FontProject, glyphName: string, masterId?: string): { xMin: number; yMin: number; xMax: number; yMax: number } | null;
export function getSidebearings(project: FontProject, glyphName: string, masterId?: string): { lsb: number; rsb: number; advanceWidth: number };
export function setSidebearings(project: FontProject, glyphName: string, values: { lsb?: number; rsb?: number }, masterId?: string): FontProject;
export function setAdvanceWidth(project: FontProject, glyphName: string, width: number, masterId?: string): FontProject;
export function applyMetricsKeys(project: FontProject, glyphNames?: string[]): { project: FontProject; changed: string[]; errors: { glyph: string; message: string }[] };

// kerning.ts
export function isLeftClass(name: string): boolean;
export function isRightClass(name: string): boolean;
export function classOfGlyph(project: FontProject, side: "left" | "right", glyphName: string): string | null;
export function getKerningValue(project: FontProject, left: string, right: string): { value: number; source: "glyph-glyph" | "glyph-class" | "class-glyph" | "class-class" | "none" };
export function setKerningPair(project: FontProject, left: string, right: string, value: number): FontProject; // value 0 removes the pair
export function flattenKerning(project: FontProject): { left: string; right: string; value: number }[];       // glyph-level pairs, non-zero only
export function setGlyphClass(project: FontProject, side: "left" | "right", className: string, glyphNames: string[]): FontProject;

// interpolation.ts
export function defaultMasterId(project: FontProject): string;
export function masterLayer(project: FontProject, glyphName: string, masterId: string): GlyphLayer | null;
export function checkCompatibility(project: FontProject, glyphName: string): QADiagnostic[];
export function normalizeLocation(location: Record<string, number>, axes: DesignAxis[]): Record<string, number>;
export function interpolateGlyph(project: FontProject, glyphName: string, location: Record<string, number>): GlyphLayer | null; // fontTools VariationModel semantics
export function instantiateProject(project: FontProject, location: Record<string, number>, styleName?: string): FontProject;   // static single-master project

// features.ts
export function generateFeatures(project: FontProject): string; // complete Adobe FEA: classes, kern, mark, mkmk, liga, dlig, smcp, c2sc, ssXX, locl TRK/AZE, frac, case, tnum, onum, sups, subs, ordn, zero, plus manual features (autoGenerate=false)

// audit.ts
export function auditGlyph(glyph: GlyphData): QADiagnostic[];
export function auditProject(project: FontProject): QADiagnostic[];

// ufo.ts (pure: path -> text maps)
export function serializeUfoSources(project: FontProject): Map<string, string>; // "<Family>-<Master>.ufo/..." files plus "<Family>.designspace"
export function parseUfo(files: Map<string, string>): FontProject;               // keys relative to the .ufo root ("fontinfo.plist", "glyphs/A_.glif", ...)
export function parseDesignspace(designspaceXml: string, ufos: Map<string, Map<string, string>>): FontProject;

// convert.ts
export function illustratorDrawingToContours(drawing: IllustratorDrawing, roundToInt?: boolean): GlyphContour[]; // output in PostScript direction
export function contoursToIllustratorDrawing(contours: GlyphContour[], frame: { origin: [number, number]; unitsPerPoint: number }): IllustratorDrawing;

// glyphnames.ts
export function glyphNameForCodepoint(cp: number): string; // AGL names for common Latin, else uniXXXX / uXXXXX
export function codepointForGlyphName(name: string): number | null;
```

## @ductus/font-engine/node

```ts
export async function writeUfoSources(project: FontProject, outputDir: string): Promise<{ designspacePath: string; ufoDirs: string[] }>;
export async function readUfoDirectory(ufoDir: string): Promise<FontProject>;
export async function readDesignspace(designspacePath: string): Promise<FontProject>;
export async function compileWithFontc(designspacePath: string, outputFontPath: string, fontcBin?: string): Promise<CompileResult>;
```

## @ductus/compiler (pure)

```ts
export interface CompileOptions {
  format?: "ttf";               // built-in path produces TrueType outlines
  quadraticTolerance?: number;  // font units, default 1
  includeKerning?: boolean;     // default true, GPOS kern (PairPos format 1 + 2)
  includeMarks?: boolean;       // default true, GPOS mark from anchors
  removeOverlaps?: false;
}
export interface CompileReport { glyphCount: number; kerningPairs: number; warnings: string[] }
export function compileTTF(project: FontProject, options?: CompileOptions): { bytes: Uint8Array; report: CompileReport };
export function cubicToQuadratic(contour: GlyphContour, tolerance: number): GlyphContour; // degree 3 segments become chains of degree 2
```

The compiler builds the default master. To compile another location the caller first runs `instantiateProject` from the font engine.
