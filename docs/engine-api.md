# engine API contract

Binding interface between `@ductus/font-engine`, `@ductus/compiler`, `@ductus/native-core`, `@ductus/panel`, and `@ductus/mcp-server`. All types come from `@ductus/shared`.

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
// outline/ (nesting depth and signed areas come from the native core when it is loaded)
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
export function buildAllComposites(project: FontProject, opts?: { overwrite?: boolean }): { project: FontProject; built: string[]; skipped: string[]; drawn: string[]; incomplete: { name: string; needs: string[] }[] };
export function mastersWithParts(project: FontProject, glyphName: string): string[]; // masters that would lose the parts by drawOutComponents

// metrics/
export function glyphBounds(project: FontProject, glyphName: string, masterId?: string): { xMin: number; yMin: number; xMax: number; yMax: number } | null;
export function getSidebearings(project: FontProject, glyphName: string, masterId?: string): { lsb: number; rsb: number; advanceWidth: number };
export function setSidebearings(project: FontProject, glyphName: string, values: { lsb?: number; rsb?: number }, masterId?: string): FontProject;
export function setAdvanceWidth(project: FontProject, glyphName: string, width: number, masterId?: string): FontProject;
export function applyMetricsKeys(project: FontProject, glyphNames?: string[]): { project: FontProject; changed: string[]; errors: { glyph: string; message: string }[] };

// kerning.ts
export function isLeftClass(name: string): boolean;
export function isRightClass(name: string): boolean;
export function classOfGlyph(project: FontProject, side: "left" | "right", glyphName: string): string | null;
export function getKerningValue(project: FontProject, left: string, right: string, masterId?: string): { value: number; source: "glyph-glyph" | "glyph-class" | "class-glyph" | "class-class" | "none" };
export function setKerningPair(project: FontProject, left: string, right: string, value: number, masterId?: string): FontProject; // value 0 removes the pair; another master gets kerning of its own, from the values it had
export function kernedPair(project: FontProject, left: string, right: string, masterId?: string): { left: string; right: string; isException: boolean; hasClass: boolean }; // the pair that an edit of two letters goes to
export function kernPair(project: FontProject, left: string, right: string, value: number, masterId?: string): FontProject; // with their classes, unless they are an exception
export function setKerningException(project: FontProject, left: string, right: string, isException: boolean, masterId?: string): FontProject;
export function removeKerningClass(project: FontProject, side: "left" | "right", className: string): FontProject;
export function autoKerningClasses(project: FontProject, masterId?: string): { project: FontProject; classes: number }; // from edges that look the same
export function kerningOfMaster(project: FontProject, masterId: string): KerningPair[]; // its own, or what lies between the masters that have some
export function withoutKerningOf(project: FontProject, glyphNames: Iterable<string>): FontProject;
export function flattenKerning(project: FontProject): { left: string; right: string; value: number }[];       // glyph-level pairs, non-zero only
export function setGlyphClass(project: FontProject, side: "left" | "right", className: string, glyphNames: string[]): FontProject;

// interpolation/
export function defaultMasterId(project: FontProject): string;
export function masterLayer(project: FontProject, glyphName: string, masterId: string): GlyphLayer | null;
export function checkCompatibility(project: FontProject, glyphName: string): QADiagnostic[];
export function normalizeLocation(location: Record<string, number>, axes: DesignAxis[]): Record<string, number>;
export function interpolateGlyph(project: FontProject, glyphName: string, location: Record<string, number>): GlyphLayer | null; // with the compiler's VariationModel, so a preview looks like the font
export function instantiateProject(project: FontProject, location: Record<string, number>, styleName?: string): FontProject;   // static single-master project
export function addMaster(project: FontProject, options: { location: Record<string, number>; name?: string; from?: string; isCopy?: boolean }): { project: FontProject; masterId: string }; // a draft of every letter with the points of `from`
export function removeMaster(project: FontProject, masterId: string): FontProject;
export function setMaster(project: FontProject, masterId: string, change: { name?: string; location?: Record<string, number>; metrics?: Partial<FontVerticalMetrics> }): FontProject;
export function restyleMaster(project: FontProject, masterId: string, change: { stem?: number; width?: number; slant?: number }, glyphNames?: string[]): FontProject; // thicker, wider or slanted, point for point
export function draftGlyphs(project: FontProject, masterId: string, glyphNames?: string[]): FontProject; // letters that only other masters have
export function addAxis(project: FontProject, tag: string): FontProject; // also setAxis, removeAxis
export function missingStyles(project: FontProject): FontInstance[]; // Thin to Black, widths and italics, as far as the masters reach
export function styleProject(project: FontProject, style: FontInstance): FontProject; // static, with its weight and width class
export function masterProject(project: FontProject, masterId: string): FontProject; // one master as it is drawn

// features/
export function generateFeatures(project: FontProject): string; // complete Adobe FEA: classes, kern, mark, mkmk, liga, dlig, smcp, c2sc, ssXX, locl TRK/AZE, frac, case, tnum, onum, sups, subs, ordn, zero, plus manual features (autoGenerate=false)

// intersections.ts (native core with an identical TypeScript fallback)
export function findSelfIntersections(contours: GlyphContour[], steps?: number, limit?: number): {
  intersections: { contourIndex: number; nodeA: number; nodeB: number; x: number; y: number }[]; // one per node pair, at most `limit` (32)
  truncated: boolean;
};

// audit.ts (adds SELF_INTERSECTION warnings for contours that cross themselves, KINK and LONG_HANDLE for curves, MASTER_KINK between masters)
export function auditGlyph(glyph: GlyphData): QADiagnostic[];
export function auditProject(project: FontProject): QADiagnostic[];

// ufo/ (pure: path -> text maps)
export function serializeUfoSources(project: FontProject): Map<string, string>; // "<Family>-<Master>.ufo/..." files plus "<Family>.designspace"
export function parseUfo(files: Map<string, string>): FontProject;               // keys relative to the .ufo root ("fontinfo.plist", "glyphs/A_.glif", ...)
export function parseDesignspace(designspaceXml: string, ufos: Map<string, Map<string, string>>): { project: FontProject; warnings: string[] };

// convert.ts
export function illustratorDrawingToContours(drawing: IllustratorDrawing, roundToInt?: boolean): GlyphContour[]; // output in PostScript direction
export function contoursToIllustratorDrawing(contours: GlyphContour[], frame: { origin: [number, number]; unitsPerPoint: number }): IllustratorDrawing;

// glyph-names.ts
export function glyphNameForCodepoint(cp: number): string; // AGL names for common Latin, else uniXXXX / uXXXXX
export function codepointForGlyphName(name: string): number | null;
```

## @ductus/font-engine/node

```ts
export async function writeUfoSources(project: FontProject, outputDir: string): Promise<{ designspacePath: string; ufoDirs: string[] }>;
export async function readUfoDirectory(ufoDir: string, warnings?: string[]): Promise<FontProject>;
export async function readDesignspace(designspacePath: string, warnings?: string[]): Promise<FontProject>;
export async function compileWithFontc(designspacePath: string, outputFontPath: string, fontcBin?: string): Promise<CompileResult>;
export function compileVariableFont(project: FontProject, options?: { subset?: SubsetOptions }): { bytes: Uint8Array; report: CompileReport }; // built-in variable TTF, same feature handling as compileStaticFont; throws IncompatibleMastersError
export function compileStaticFont(project: FontProject, format: "ttf" | "otf" | "woff2", options?: { subset?: SubsetOptions; quadraticTolerance?: number }): { bytes: Uint8Array; report: CompileReport }; // built-in, features from generateFeatures(); kern/mark/mkmk come from project data while enabled and auto-generated, hand-written feature code (pos included) is compiled from FEA
export function woff2Brotli(data: Uint8Array): Uint8Array; // node:zlib Brotli in font mode, for encodeWoff2
export async function compileAllFormats(
  project: FontProject,
  outputDir: string,
  formats: ("ttf" | "otf" | "woff2" | "variable-ttf" | "variable-otf" | "variable-woff2" | "ufo")[],
  options?: { externalForUnsupportedFeatures?: boolean; subset?: SubsetOptions } // default false, no subset
): Promise<{ format: string; ok: boolean; outputPath: string; compiler: "ductus" | "fontc" | "fonttools" | "ufo"; error?: string; warnings?: string[] }[]>;
```

`compileAllFormats` builds TTF, OTF, WOFF2, variable TTF and variable WOFF2 (the variable TTF wrapped by `encodeWoff2`) with the built-in compiler, so no Python or Rust tool is needed. Feature statements the built-in compiler skips are listed in the result's warnings, and masters it cannot merge into a variable font give an error that says why. Only with `externalForUnsupportedFeatures: true` does it hand such a format to fontc or fontTools, when they are installed. With `subset`, every compiled format holds only the subset (the UFO sources stay complete), and no external compiler is used.

## @ductus/compiler (pure)

```ts
export interface CompileOptions {
  format?: "ttf";               // built-in path produces TrueType outlines
  quadraticTolerance?: number;  // font units, default 1; non-finite or <= 0 falls back to 1 with a warning
  includeKerning?: boolean;     // default true, GPOS kern (PairPos format 1 + 2)
  includeMarks?: boolean;       // default true, GPOS mark from anchors
  includeMarkToMark?: boolean;  // default includeMarks, GPOS mkmk from anchors on mark glyphs
  includeCursive?: boolean;     // GPOS curs from the anchors entry and exit; by default with includeMarks, unless the feature code has curs
  includeVerticalKerning?: boolean; // default includeKerning, GPOS vkrn from verticalKerning
  subroutinize?: boolean;       // default true; repeated parts of CFF and CFF2 outlines are written once
  removeOverlaps?: boolean;     // default false; exact cubic-Bezier nonzero-winding union on static fonts
  features?: string;            // FEA source; substitutions go to GSUB, pair positioning to GPOS (kern/mark/mkmk come from data while included)
  subset?: SubsetOptions;       // compile only these characters and glyphs, with their closure
  validate?: boolean;           // default true: validateFont() on the output, in report.validation
}
export interface SubsetOptions {
  codepoints?: number[];        // characters to keep, with the glyphs they map to
  glyphs?: string[];            // glyph names to keep
  keepFeatures?: boolean;       // default true: GSUB closure and pruned feature code; false leaves substitutions and feature code out
}
export interface SubsetReport {
  glyphs: string[];             // glyph order of the subset font
  omittedGlyphs: number;
  unmappedCodepoints: number[]; // requested, but no glyph maps them
  unknownGlyphs: string[];      // requested, but not exported glyphs of the font
  addedByClosure: string[];     // components and GSUB outputs
}
export interface CompileReport {
  glyphCount: number;
  kerningPairs: number;
  warnings: string[];            // invalid coordinates, int16 overflow, TrueType limits, GSUB problems
  substitutionLookups: number;   // GSUB lookups compiled from `features`
  positioningLookups: number;    // GPOS lookups compiled from `features` (data lookups not counted)
  unsupportedFeatures: string[]; // FEA statements the built-in compiler skipped ("line N: ...")
  subset?: SubsetReport;         // with a subset only
  validation?: ValidationReport; // validateFont() of the compiled bytes; absent with validate: false
}
export interface Issue { table: string; message: string } // table tag, or "sfnt" for the file and directory
export interface ValidationReport { ok: boolean; errors: Issue[]; warnings: Issue[] } // ok when errors is empty
export function validateFont(bytes: Uint8Array): ValidationReport; // structural checks of a TTF/OTF; never throws
export function compileTTF(project: FontProject, options?: CompileOptions): { bytes: Uint8Array; report: CompileReport };
export function compileOTF(project: FontProject, options?: { includeKerning?: boolean; includeMarks?: boolean; includeMarkToMark?: boolean; features?: string; subset?: SubsetOptions; validate?: boolean }): { bytes: Uint8Array; report: CompileReport }; // CFF outlines, components decomposed
export function compileVariableTTF(project: FontProject, options?: Omit<CompileOptions, "format"> & { optimizeDeltas?: boolean }): { bytes: Uint8Array; report: CompileReport & { axes: number; masters: number; instances: number; variedGlyphs: number } }; // fvar, gvar, HVAR, MVAR, STAT from project.axes / masters / instances
export function compileVariableOTF(project: FontProject, options?: ...): ...; // the same with cubic outlines, CFF2
export function hintPreview(project: FontProject, hinting: Hinting, size: number): (glyphName: string) => { hinted; plain; advance; lines } | null; // points in pixels as the TrueType hints put them
export function iupKeep(coords: ArrayLike<number>, deltas: ArrayLike<number>, endPts: number[], tolerance?: number): Uint8Array; // 1 per point whose gvar delta must be stored (native core when loaded)
export class IncompatibleMastersError extends Error { problems: string[] } // one line per glyph and master that cannot be merged
export class VariationModel { constructor(locations: Record<string, number>[], axisOrder: string[]); locations; supports; getDeltas(masterValues: number[][]): number[][]; masterScalars(location: Record<string, number>): number[] } // port of fontTools.varLib.models.VariationModel
export function cubicToQuadratic(contour: GlyphContour, tolerance: number): GlyphContour; // degree 3 segments become chains of degree 2
export function compileFeaLayout(fea: string, glyphIds: Map<string, number>, options?: { positioningFromData?: Iterable<string>; omitGlyphs?: Iterable<string> }): FeaLayout; // GSUB table + GPOS lookups; positioningFromData defaults to kern, mark, mkmk, dist; rules on omitGlyphs are pruned without warnings
export function subsetProject(project: FontProject, subset: SubsetOptions, features?: string): { project: FontProject; omitted: string[]; features: string | undefined; report: SubsetReport; warnings: string[] }; // what compile* run for `subset`
export interface FeaLayout {
  gsub: Uint8Array | null;
  gpos: { lookups: LayoutLookup[]; features: Map<string, Map<string, number[]>> }; // feature -> "script/lang" -> lookup indices
  languageSystems: string[];
  unsupported: string[]; warnings: string[];
  gsubLookups: number; gposLookups: number; maxContext: number; needsGlyphClasses: boolean;
  substitutions: { input: number[]; output: number[] }[]; // every GSUB mapping, context aside (for closures)
}
export function buildGsubFromFea(fea: string, glyphIds: Map<string, number>): { gsub: Uint8Array | null; unsupported: string[]; warnings: string[]; lookupCount: number; maxContext: number }; // GSUB only; positioning outside kern/mark/mkmk/dist is reported
export function encodeWoff2(font: Uint8Array, compress: (data: Uint8Array) => Uint8Array, options?: { transformGlyf?: boolean }): Uint8Array; // glyf transform for TrueType (default), null transform otherwise; caller supplies Brotli
export function readSfntTables(font: Uint8Array): { flavor: number; tables: { tag: string; data: Uint8Array }[] };
```

`FontProject.variationSequences` holds `{ base, selector, glyph? }` entries (omitting `glyph` or setting it to `null` puts the base code point in the default UVS table). In addition, glyphs named `uniXXXX_uYYYYY` or `uXXXX_uYYYYY` (where the second hex value is a Unicode Variation Selector: `U+180B..U+180D`, `U+180F`, `U+FE00..U+FE0F`, or `U+E0100..U+E01EF`) are automatically registered as non-default variation sequences unless an explicit entry for the same `(base, selector)` already exists.

Marks go on the anchors of a ligature that have the number of a letter, `top_1` and `top_2`. It has as many letters as its name (`lam_alef-ar`), its anchors or the rule that makes it say, whichever is most, and a letter without an anchor takes no mark. A ligature with `top` alone is treated like any other letter: its marks all go there.

What a font cannot store does not end in a broken file. Advances, metrics and kerning outside their field are clamped, names and code points that cannot be written are replaced or left out, and components that a glyf record cannot refer to (a scale of 2 or more, an offset beyond int16, a glyph that is not exported, a cycle) are drawn as outlines; each case is in `report.warnings`. More than 65535 glyphs throws.

GPOS and GSUB of any size stay valid: subtables are split, and lookups move behind Extension lookups (32-bit offsets) when 16-bit offsets would not reach.

`validateFont` checks a compiled sfnt the way OTS and fontTools would refuse it, in TypeScript with no dependencies, and `compileTTF`, `compileOTF` and `compileVariableTTF` run it on what they write (`validate: false` leaves it out). A validation error does not throw: it is listed in `report.validation.errors` with the table it was found in. It checks the table directory (known sfnt version, tags sorted with no duplicates, offsets 4-byte aligned, tables inside the file and not overlapping, searchRange fields as a warning), every table checksum and `head.checkSumAdjustment`, the required tables, `head` (version, magic number, unitsPerEm 16 to 16384, indexToLocFormat, glyphDataFormat), `maxp` (version for the outline format, numGlyphs), `hhea` and `hmtx` (numberOfHMetrics at most numGlyphs, hmtx long enough), `loca` (long enough, never decreasing, inside `glyf`), every `glyf` glyph (header, endPtsOfContours increasing, flags and coordinates inside the glyph's data, points inside its bounding box, component glyph ids below numGlyphs and not the glyph itself), `CFF ` (header, Name and Top DICT INDEX, charstring count equal to numGlyphs), `cmap` (subtables inside the table; format 4 segments sorted and ending at 0xFFFF with every idDelta and idRangeOffset result inside the table and below numGlyphs; format 12 and 13 groups sorted, not overlapping, up to U+10FFFF and below numGlyphs; formats 0 and 6 glyph ids), `name` (strings inside the storage), `OS/2` (length of its version), `post` (version; version 2 glyph count and name indices), `GDEF` (class definitions, mark glyph set coverages, variation store offset) and `GSUB` and `GPOS` (header and list offsets inside the table, feature lookup indices, extension subtables, coverage tables sorted with glyph ids below numGlyphs, class definitions, substitution outputs and contextual lookup indices). WOFF and WOFF2 are not decoded (compile the sfnt, validate it, then encode), collections are refused, and `CFF2`, charstring programs, `gvar`, `HVAR`, `MVAR`, `fvar`, `STAT` and value records are not checked yet. Work is bounded, so hostile data ends in errors or a "stopped early" warning, never a hang.

The feature compiler covers `languagesystem`, glyph classes (with ranges such as `[a-z]`, `[A.sc - Z.sc]`, `[a01-a10]` and CIDs, spelled out as feaLib spells them, and a hyphenated name read as a range only when it is not a glyph and exactly one split names two glyphs, defined top-level or inline inside blocks), `valueRecordDef`, feature blocks with `script` and `language` (`include_dflt`, `exclude_dflt`, `required`, also tolerated inside named lookups within features), named `lookup` blocks and `lookup NAME;` references, `subtable;` splits in pair positioning and cursive attachment (emitting a warning while keeping surrounding rules elsewhere), `lookupflag` (`RightToLeft`, `IgnoreBaseGlyphs`, `IgnoreLigatures`, `IgnoreMarks`, `MarkAttachmentType` and `UseMarkFilteringSet` with a class, or a number up to 15), `table GDEF` with `GlyphClassDef` and `Attach`, single substitution (including class to class), ligature substitution (classes allowed in components), multiple substitution and deletion (`sub a by b c;`, `sub [a b] by [c d] x;`, `sub [a b] by NULL;`), alternate substitution (`sub a from [b c];`, `sub [a b] from [c d];`, contextual alternates), `aalt` built from the features it names and its own rules (its lookups first in GSUB, as feaLib places them), reverse chaining single substitution (`rsub a b' c by d;`), chaining contextual substitution with marked input (`sub a b' c by d;`, `sub x a' lookup NAME b;`, contextual ligatures and multiple substitutions), `ignore sub` and `ignore pos` (defaulting to the first glyph when unmarked, and warning subsequent rules when an `ignore` is skipped), single positioning with full value records (`pos a 20;`, `pos a <NULL>;`, `pos [a b] <0 50 0 0>;`, `valueRecordDef` by name as `NAME` or `<NAME>`, and `<device ...>` clauses whose pixel adjustments are omitted with a warning while keeping design units), pair positioning with value records for either glyph (`pos a b -40;`, `pos a <0 0 -40 0> b <NULL>;`, `pos a <-20 0 -20 0> b <10 0 0 0>;`, class pairs, `enum pos`), split into subtables as feaLib splits them, including how a second value format makes the shaper skip the second glyph, chaining contextual positioning with values after marked glyphs (`pos a b' 30 c;`), lookup calls, and cursive, mark-to-base, mark-to-ligature and mark-to-mark attachment from `markClass` (top-level or inline in declaration order) and `anchorDef` (`pos cursive`, `pos base`, `pos ligature` with `ligComponent`, `pos mark`; anchors with coordinates, a contour point, optional device clauses, a name or `NULL`). Lookup, lookup-flag and language-system semantics are those of fontTools feaLib 4.69, including how class pairs are split into subtables and which marks join an attachment lookup. GDEF glyph classes are written when a lookup flag skips glyphs or the source attaches marks or defines mark classes: those of `GlyphClassDef`, which take precedence over the classes the project's anchors give, or else inferred as feaLib infers them (bases, ligatures and marks of the attachment lookups, then every mark-class glyph as a mark), behind the anchors' classes. Mark attachment classes and mark glyph sets go to GDEF (version 1.2 when there are mark glyph sets), numbered as feaLib numbers them. Positioning in the features built from project data (`kern`, `vkrn`, `mark`, `mkmk` while they are included) is left to that data, and any rule inside those features is warned about and skipped when the caller sets `positioningFromData`. When a project gives `kern`, `vkrn`, `mark`, `mkmk`, or `curs` manual code (`autoGenerate: false` and `enabled: true`), `positioningCompileOptions()` disables data generation for that feature so the manual feature code replaces the pair/anchor data across Node, export, live font, and proof builds identically. Unchecking "Include Kerning and Marks" in export disables both data and manual code for `kern`, `vkrn`, `mark`, and `mkmk` while keeping `curs`. The feature compiler also parses `table name`, `table OS/2`, `table head`, `table hhea`, `table vhea`, `table vmtx` and `table BASE` (round-tripped to/from binary `BASE` v1.0); names in `table name` that a project has no field for, such as a version or a full name, are written as they are; when opening a UFO, fields inside `table` blocks override conflicting `fontinfo.plist` values with a warning. Intentionally omitted feaLib constructs include obsolete AAT/GX tables (`mort`), `table STAT`, `feature size`, `LowerOpSize` and `UpperOpSize`, GDEF `LigatureCaret*` statements, `featureNames`/`cvParameters`, pixel device-table payload encoding (design units are preserved with a warning), contextual pair positioning, and unexpanded `include` statements (resolved when a UFO or designspace is opened); these are reported in `unsupportedFeatures` and structured `diagnostics` with line numbers.

A `subset` keeps `.notdef` and `space` (the compiler always writes both), the glyphs the requested code points map to and the requested glyphs, then closes the set: every glyph used as a component in any master, recursively, and, while features are kept, every glyph a GSUB substitution makes from kept glyphs (single, multiple, alternate, ligature and reverse chaining, context aside), repeated until nothing changes; a ligature joins only when all its components are kept. Kept glyphs stay in source glyph order. Kerning classes lose the glyphs left out, and classes and pairs left without a glyph go. Anchors leave with their glyphs, so mark and mkmk lookups cover only kept marks and bases, and a lookup without both is not written. In feature code, classes lose the glyphs left out, class-to-class substitutions drop a pair when either glyph is gone, ligatures need every component, alternates and contexts keep the glyphs that remain, a rule left with an empty position is dropped, and a mark filtering set or attachment class left empty makes the lookup ignore marks; none of this is warned about. As fontTools' subsetter does, a glyph requested by name keeps its code points and any other glyph keeps only the requested ones. Unknown glyph names and code points no glyph maps are listed in `report.subset` and in the warnings; the compile throws only when something was requested and none of it is in the font. Variable fonts are subset before their masters are merged, so every master carries the same glyphs.

Variable TrueType fonts are built the way fontmake builds them with fontTools varLib: each master is compiled as a static font, with every cubic segment split into the number of quadratic pieces its worst master needs so that all masters get the same points, and `gvar` records how each point (and the four phantom points) moves. Master locations are normalized and quantized to F2Dot14, and the deltas come from a port of fontTools' `VariationModel`, so they are the ones varLib writes; deltas that interpolation of untouched points (IUP) rebuilds within half a unit are left out as varLib leaves them out (a port of `fontTools.varLib.iup`; `optimizeDeltas: false` keeps every delta). A master that does not draw a glyph (no layer, or an empty layer where the default master has an outline) is left out of that glyph's model, as varLib does with sparse masters. Components keep their glyph references and move with their offsets; a glyph whose component scales or turns differently between masters is drawn as outlines, because gvar can only move a component. `HVAR` carries the advance deltas, `MVAR` the font-wide metrics that differ between masters (OS/2 ascender, descender, line gap, clipping, x and cap height, sub- and superscript, strikeout, hhea caret and post underline, as varLib collects them), `fvar` the axes and `project.instances` as named instances, and `STAT` the axes with one value per instance that moves a single axis. Mark and mark-to-mark anchors that move between masters get VariationIndex device tables into an ItemVariationStore in `GDEF` (version 1.3), as varLib's GPOS merger writes them, so marks follow their bases; a master that draws a glyph but lacks one of its anchors is left out of that anchor's model, with a warning. Kerning that differs between masters gets VariationIndex device tables in the same store. With `autohint` the instructions are those of the default master, chosen so that they hold for the others, whose zones and strokes are in `cvar`. `compileVariableOTF` writes `CFF2` in place of `glyf` and `gvar`: charstrings with a `blend` wherever a master differs, stems and zones included.

## @ductus/native-core

```ts
export function buildSimpleGlyph(contours: GlyphContour[], tolerance: number): SimpleGlyphResult | null; // glyf record + bbox + status
export function buildCharstring(contours: GlyphContour[], width: number): CharstringResult | null;      // CFF Type 2 charstring
export function nestingDepths(contours: GlyphContour[], steps?: number): { depths: Int32Array; areas: Float64Array } | null;
export function selfIntersections(contours: GlyphContour[], steps?: number, limit?: number): { hits: SelfIntersection[]; truncated: boolean } | null;
export function initNativeCore(): Promise<boolean>;      // asynchronous load (browser main thread)
export function preloadNativeCore(): void;               // synchronous where allowed, otherwise background
export function nativeCoreStatus(): { state: "idle" | "loading" | "ready" | "failed" | "disabled"; error?: string };
export function setNativeCoreEnabled(enabled: boolean | undefined): void; // also DUCTUS_NATIVE=0
```

Every function returns `null` when the module is not loaded or a call fails; the compiler and the font engine then use their TypeScript implementation, which gives the same result. See [native core](native-core.md).

The compiler builds the default master. To compile another location the caller first runs `instantiateProject` from the font engine.
