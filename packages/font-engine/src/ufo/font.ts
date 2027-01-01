/** UFO v3 directories, as maps from file path to text. */
import { feaNameLanguage, parseFeaTables, styleFlags, tagForWindowsLanguage, verticalFields, windowsLanguageForTag, type StyleFlags, isDrawnElsewhereOnly } from "@ductus/compiler";
import type { FontMaster, FontProject, FontVerticalMetrics, GlyphData, KerningPair, MasterHinting, VariationSequence } from "@ductus/shared";
import { generateFeatures } from "../features/index.js";
import { parseFeatureCode } from "../features/parse.js";
import { asOpened } from "../import/opened.js";
import { decomposeGlyph } from "../components.js";
import { outlineOf } from "../packed-glyph.js";
import { kerningOfMaster, widthClassAt } from "../interpolation/index.js";
import { blueValuesOf, zonesOfBlues } from "../hinting.js";
import { isLeftClass, isRightClass } from "../kerning.js";
import { parseGlifXml, renderGlifXml } from "./glif.js";
import { fileSegment, ufoGlyphFileName, ufoGroupName, uniqueNames } from "./names.js";
import { isDict, isNumber, parsePlist, parsePlistDict, serializePlist, stringEntries, type PlistDict, type PlistValue } from "./plist.js";

/** Project fields that fontinfo.plist holds as strings, by their name there. */
const INFO_STRINGS = [
  ["copyright", "copyright"],
  ["trademark", "trademark"],
  ["designer", "openTypeNameDesigner"],
  ["designerURL", "openTypeNameDesignerURL"],
  ["manufacturer", "openTypeNameManufacturer"],
  ["manufacturerURL", "openTypeNameManufacturerURL"],
  ["license", "openTypeNameLicense"],
  ["licenseURL", "openTypeNameLicenseURL"],
  ["description", "openTypeNameDescription"],
  ["sampleText", "openTypeNameSampleText"],
  ["note", "note"],
  ["vendorID", "openTypeOS2VendorID"],
] as const satisfies readonly [keyof FontProject, string][];

/** Metrics that fontinfo.plist holds, with the values taken when it does not. */
const INFO_METRICS = {
  unitsPerEm: 1000,
  ascender: 800,
  descender: -200,
  capHeight: 700,
  xHeight: 500,
  italicAngle: 0,
} as const satisfies Partial<FontVerticalMetrics>;

/** fontinfo.plist keys for the line gap, in the order in which they are read: the typographic one goes with the ascender of the font. */
const LINE_GAP_KEYS = ["openTypeOS2TypoLineGap", "openTypeHheaLineGap"];

/** lib.plist key for which features are generated and which are written by hand, as JSON. */
const FEATURES = "com.ductus.features";

/** lib.plist key for the metrics keys of glyphs, by glyph name. */
const METRICS_KEYS = "com.ductus.metricsKeys";
const METRICS_KEY_FIELDS = [
  ["left", "leftMetricsKey"],
  ["right", "rightMetricsKey"],
  ["width", "widthMetricsKey"],
] as const;

const lettersAndDigits = (name: string) => name.replace(/[^A-Za-z0-9]/g, "");

/** Entries whose value is neither undefined nor empty. */
function present<T extends PlistValue>(entries: Iterable<readonly [string, T | undefined]>): Record<string, T> {
  return Object.fromEntries([...entries].filter((entry): entry is [string, T] => entry[1] !== undefined && entry[1] !== ""));
}

/** Zones and stems that were set; measured ones are left to the program that compiles the source. */
function hintInfo({ hinting }: FontMaster): PlistDict {
  if (!hinting) return {};
  const { blueValues, otherBlues } = blueValuesOf(hinting);
  const lists: [string, number[]][] = [
    ["postscriptBlueValues", blueValues],
    ["postscriptOtherBlues", otherBlues],
    ["postscriptStemSnapH", hinting.horizontalStems ?? []],
    ["postscriptStemSnapV", hinting.verticalStems ?? []],
  ];
  return Object.fromEntries(lists.filter(([, values]) => values.length > 0));
}

function readHinting(info: PlistDict): MasterHinting | undefined {
  const list = (key: string) => (Array.isArray(info[key]) ? (info[key] as unknown[]).filter((value): value is number => typeof value === "number") : []);
  const zones = zonesOfBlues(list("postscriptBlueValues"), list("postscriptOtherBlues"));
  const [horizontalStems, verticalStems] = [list("postscriptStemSnapH"), list("postscriptStemSnapV")];
  const hinting = { ...(zones.length > 0 && { zones }), ...(horizontalStems.length > 0 && { horizontalStems }), ...(verticalStems.length > 0 && { verticalStems }) };
  return Object.keys(hinting).length > 0 ? hinting : undefined;
}

/** Weight and width of one master: of the default one those of the font, of the others by their place or name. */
function masterClasses(project: FontProject, { name, location }: FontMaster, isDefault: boolean): Pick<StyleFlags, "weightClass" | "widthClass"> {
  const has = (tag: string) => project.axes.some((axis) => axis.tag === tag) && location[tag] !== undefined;
  const { weightClass, widthClass } = project;
  const named = styleFlags({ ...project, styleName: name, weightClass: isDefault ? weightClass : undefined, widthClass: isDefault ? widthClass : undefined });
  if (isDefault) return named;
  return { weightClass: has("wght") ? Math.max(1, Math.min(1000, Math.round(location.wght))) : named.weightClass, widthClass: has("wdth") ? widthClassAt(location.wdth) : named.widthClass };
}

const EXTRA_METRIC_KEYS: readonly [field: keyof FontVerticalMetrics, ufoKey: string][] = [
  ["underlinePosition", "postscriptUnderlinePosition"],
  ["underlineThickness", "postscriptUnderlineThickness"],
  ["strikeoutSize", "openTypeOS2StrikeoutSize"],
  ["strikeoutPosition", "openTypeOS2StrikeoutPosition"],
  ["subscriptXSize", "openTypeOS2SubscriptXSize"],
  ["subscriptYSize", "openTypeOS2SubscriptYSize"],
  ["subscriptXOffset", "openTypeOS2SubscriptXOffset"],
  ["subscriptYOffset", "openTypeOS2SubscriptYOffset"],
  ["superscriptXSize", "openTypeOS2SuperscriptXSize"],
  ["superscriptYSize", "openTypeOS2SuperscriptYSize"],
  ["superscriptXOffset", "openTypeOS2SuperscriptXOffset"],
  ["superscriptYOffset", "openTypeOS2SuperscriptYOffset"],
];

function fontInfo(project: FontProject, master: FontMaster, isDefault: boolean): PlistDict {
  const { weightClass, widthClass } = masterClasses(project, master, isDefault);
  const ownName = `${lettersAndDigits(project.familyName)}-${lettersAndDigits(master.name) || "Regular"}`;
  return {
    familyName: project.familyName,
    styleName: master.name,
    postscriptFontName: isDefault ? project.postscriptName : ownName,
    versionMajor: project.versionMajor,
    versionMinor: project.versionMinor,
    ...present(Object.keys(INFO_METRICS).map((field) => [field, master.metrics[field as keyof typeof INFO_METRICS]])),
    // A gap of 0 is written where hhea has another one, or that would count for both
    ...((master.metrics.lineGap || master.metrics.lines?.hhea) && Object.fromEntries(LINE_GAP_KEYS.map((key) => [key, Math.round(master.metrics.lineGap || 0)]))),
    ...(master.metrics.lines?.hhea && {
      openTypeHheaAscender: Math.round(master.metrics.lines.hhea.ascender),
      openTypeHheaDescender: Math.round(master.metrics.lines.hhea.descender),
      openTypeHheaLineGap: Math.round(master.metrics.lines.hhea.lineGap),
    }),
    ...(master.metrics.lines?.typo && {
      openTypeOS2TypoAscender: Math.round(master.metrics.lines.typo.ascender),
      openTypeOS2TypoDescender: Math.round(master.metrics.lines.typo.descender),
      openTypeOS2TypoLineGap: Math.round(master.metrics.lines.typo.lineGap),
    }),
    ...(master.metrics.lines?.win && {
      openTypeOS2WinAscent: Math.round(master.metrics.lines.win.ascent),
      openTypeOS2WinDescent: Math.round(master.metrics.lines.win.descent),
    }),
    ...(master.metrics.lines?.useTypo === false && { openTypeOS2Selection: [] }),
    ...(master.metrics.lines?.useTypo === true && { openTypeOS2Selection: [7] }),
    ...present(INFO_STRINGS.map(([field, key]) => [key, project[field]])),
    ...hintInfo(master),
    // Bits of fsType by their numbers
    ...(project.embedding !== undefined && { openTypeOS2Type: Array.from({ length: 16 }, (_, bit) => bit).filter((bit) => (project.embedding! >> bit) & 1) }),
    ...(project.verticalText && {
      openTypeVheaVertTypoAscender: Math.round(master.metrics.lines?.vhea?.ascender ?? master.metrics.unitsPerEm / 2),
      openTypeVheaVertTypoDescender: Math.round(master.metrics.lines?.vhea?.descender ?? -master.metrics.unitsPerEm / 2),
      openTypeVheaVertTypoLineGap: Math.round(master.metrics.lines?.vhea?.lineGap ?? (master.metrics.lineGap || 0)),
    }),
    ...(project.panose && { openTypeOS2Panose: project.panose }),
    ...(project.familyClass !== undefined && { openTypeOS2FamilyClass: [(project.familyClass >> 8) & 0xff, project.familyClass & 0xff] }),
    ...(project.unicodeRanges && project.unicodeRanges.length > 0 && { openTypeOS2UnicodeRanges: project.unicodeRanges }),
    ...(project.codePageRanges && project.codePageRanges.length > 0 && { openTypeOS2CodePageRanges: project.codePageRanges }),
    ...present(EXTRA_METRIC_KEYS.map(([field, key]) => {
      const value = master.metrics[field];
      return [key, typeof value === "number" ? Math.round(value) : undefined];
    })),
    ...(project.localizedNames && project.localizedNames.length > 0 && {
      openTypeNameRecords: project.localizedNames.map(({ nameID, language, value }) => ({
        nameID,
        platformID: 3,
        encodingID: 1,
        languageID: windowsLanguageForTag(language) ?? 0x0409,
        string: value,
        ...(windowsLanguageForTag(language) === null && { language }),
      })),
    }),
    openTypeOS2WeightClass: weightClass,
    openTypeOS2WidthClass: widthClass,
  };
}

/** All glyphs in project order, including unexported ones marked via `public.skipExportGlyphs`. */
function allGlyphNames({ glyphs, glyphOrder = [] }: FontProject): string[] {
  const names = [...new Set([...glyphOrder, ...Object.keys(glyphs)])];
  return names.filter((name) => Boolean(glyphs[name]));
}

const featureSettings = ({ features, rawFeaHeader = "" }: Pick<FontProject, "features" | "rawFeaHeader">) => JSON.stringify({ features, rawFeaHeader });

const UVS_LIB_KEY = "public.unicodeVariationSequences";
const hexKey = (cp: number) => cp.toString(16).toUpperCase().padStart(4, "0");

function writeUvsLib(project: FontProject): PlistDict | undefined {
  const seqs = project.variationSequences;
  if (!seqs || seqs.length === 0) return undefined;
  const byCodepoint = new Map<number, string>();
  for (const glyph of Object.values(project.glyphs)) {
    for (const cp of [glyph.unicode, ...(glyph.unicodes ?? [])]) {
      if (typeof cp === "number" && !byCodepoint.has(cp)) byCodepoint.set(cp, glyph.name);
    }
  }
  const out: Record<string, Record<string, string>> = {};
  for (const { base, selector, glyph } of seqs) {
    const sel = hexKey(selector);
    const baseHex = hexKey(base);
    (out[sel] ??= {})[baseHex] = glyph ?? byCodepoint.get(base) ?? "";
  }
  return out;
}

function readUvsLib(raw: PlistValue | undefined, glyphs: Record<string, GlyphData>): VariationSequence[] {
  if (!isDict(raw)) return [];
  const byCodepoint = new Map<number, string>();
  for (const glyph of Object.values(glyphs)) {
    for (const cp of [glyph.unicode, ...(glyph.unicodes ?? [])]) {
      if (typeof cp === "number" && !byCodepoint.has(cp)) byCodepoint.set(cp, glyph.name);
    }
  }
  const out: VariationSequence[] = [];
  for (const [selHex, map] of Object.entries(raw)) {
    const selector = parseInt(selHex, 16);
    if (!Number.isInteger(selector) || selector < 0 || !isDict(map)) continue;
    for (const [baseHex, target] of Object.entries(map)) {
      const base = parseInt(baseHex, 16);
      if (!Number.isInteger(base) || base < 0) continue;
      if (typeof target !== "string" || target === "" || target === byCodepoint.get(base)) out.push({ base, selector });
      else out.push({ base, selector, glyph: target });
    }
  }
  return out.sort((a, b) => a.selector - b.selector || a.base - b.base);
}

const CATEGORIES_LIB_KEY = "public.openTypeCategories";
const VERTICAL_KERNING_LIB_KEY = "com.ductus.verticalKerning";
const VALID_CATEGORIES = new Set(["base", "ligature", "mark", "component"]);

function lib(project: FontProject, glyphOrder: string[], master?: FontMaster, isDefault = true): PlistDict {
  const metricsKeys = glyphOrder.flatMap((name) => {
    const keys = present(METRICS_KEY_FIELDS.map(([side, field]) => [side, project.glyphs[name][field]]));
    return Object.keys(keys).length > 0 ? [[name, keys] as const] : [];
  });
  const categories = glyphOrder.flatMap((name) => {
    const category = project.glyphs[name]?.category;
    return category ? [[name, category] as const] : [];
  });
  const skipExport = glyphOrder.filter((name) => project.glyphs[name]?.export === false);
  const uvs = writeUvsLib(project);
  const vPairs = isDefault ? project.verticalKerning : (master?.verticalKerning ?? project.verticalKerning);
  const vClasses = project.verticalKerningClasses;
  const hasVert = Boolean((vPairs && vPairs.length > 0) || (vClasses && (Object.keys(vClasses.left).length > 0 || Object.keys(vClasses.right).length > 0)));
  return {
    "public.glyphOrder": glyphOrder,
    ...(skipExport.length > 0 && { "public.skipExportGlyphs": skipExport }),
    ...(categories.length > 0 && { [CATEGORIES_LIB_KEY]: Object.fromEntries(categories) }),
    ...(uvs && { [UVS_LIB_KEY]: uvs }),
    ...(hasVert && { [VERTICAL_KERNING_LIB_KEY]: JSON.stringify({ pairs: vPairs ?? [], classes: vClasses ?? { left: {}, right: {} } }) }),
    [FEATURES]: featureSettings(project),
    ...(metricsKeys.length > 0 && { [METRICS_KEYS]: Object.fromEntries(metricsKeys) }),
  };
}

function groups({ kerningClasses: { left, right } }: FontProject): PlistDict {
  const all = [...Object.entries(left), ...Object.entries(right)].filter(([, members]) => members.length > 0);
  return Object.fromEntries(all.map(([name, members]) => [ufoGroupName(name), members]));
}

function kerning(pairs: readonly KerningPair[]): PlistDict {
  const byLeft: Record<string, Record<string, number>> = {};
  for (const pair of pairs) {
    const value = Math.round(pair.value);
    if (value === 0 && !pair.exception) continue;
    (byLeft[isLeftClass(pair.left) ? ufoGroupName(pair.left) : pair.left] ??= {})[
      isRightClass(pair.right) ? ufoGroupName(pair.right) : pair.right
    ] = value;
  }
  return byLeft;
}

/** A file name per glyph; names that differ only in case get a number. */
function glyphFileNames(names: string[]): Map<string, string> {
  const unique = uniqueNames();
  return new Map(names.map((name) => [name, `${unique(ufoGlyphFileName(name).slice(0, -".glif".length))}.glif`]));
}

/** The UFO of one master, with paths relative to its directory. */
export function serializeMasterUfo(project: FontProject, master: FontMaster, isDefault: boolean): Map<string, string> {
  const fullOrder = allGlyphNames(project);
  // Default master skips glyphs drawn elsewhere only; non-default masters omit un-drawn sparse glyphs.
  const glyphOrder = fullOrder.filter((name) =>
    isDefault ? !isDrawnElsewhereOnly(project.glyphs[name]) : project.glyphs[name].layers?.[master.id] !== undefined
  );
  const presentGlyphs = new Set(glyphOrder);
  const fileNames = glyphFileNames(glyphOrder);
  const filterSide = (side: Record<string, string[]>) => {
    const out: Record<string, string[]> = {};
    for (const [name, members] of Object.entries(side)) {
      const kept = members.filter((g) => presentGlyphs.has(g));
      if (kept.length > 0) out[name] = kept;
    }
    return out;
  };
  const masterClasses = {
    left: filterSide(project.kerningClasses.left),
    right: filterSide(project.kerningClasses.right),
  };
  const hasSide = (side: "left" | "right", name: string) =>
    (side === "left" ? isLeftClass(name) : isRightClass(name)) ? Boolean(masterClasses[side][name]) : presentGlyphs.has(name);
  const masterPairs = (isDefault ? project.kerning : kerningOfMaster(project, master.id)).filter(
    (pair) => hasSide("left", pair.left) && hasSide("right", pair.right)
  );
  const masterProjectView: FontProject = { ...project, kerningClasses: masterClasses };
  const files = new Map([
    ["metainfo.plist", serializePlist({ creator: "com.artofufuk.ductus", formatVersion: 3 })],
    ["fontinfo.plist", serializePlist(fontInfo(project, master, isDefault))],
    ["layercontents.plist", serializePlist([["public.default", "glyphs"]])],
    ["lib.plist", serializePlist(lib(project, glyphOrder, master, isDefault))],
    ["groups.plist", serializePlist(groups(masterProjectView))],
    ["kerning.plist", serializePlist(kerning(masterPairs))],
    ["features.fea", generateFeatures(project)],
  ]);
  for (const [name, file] of fileNames) {
    const glyph = project.glyphs[name];
    const layer = isDefault ? glyph : glyph.layers![master.id];
    const { advanceWidth, anchors } = layer;
    // A UFO has no parts with settings, nor those that are no glyphs of the font: such a letter is drawn out in every master
    const isDrawnOut = [glyph, ...Object.values(glyph.layers ?? {})].some((own) => own.components?.some(({ baseGlyph, smart }) => smart || project.glyphs[baseGlyph]?.export === false));
    const [contours, components] = isDrawnOut ? [decomposeGlyph(project, name, glyph.layers?.[master.id] ? master.id : undefined), []] : [outlineOf(layer), layer.components ?? []];
    files.set(`glyphs/${file}`, renderGlifXml({ ...glyph, ...verticalFields(layer), advanceWidth, contours, anchors, components }));
  }
  files.set("glyphs/contents.plist", serializePlist(Object.fromEntries(fileNames)));
  return files;
}

const strings = (values: PlistValue[]) => values.filter((value) => typeof value === "string");
const numberOr = (value: PlistValue | undefined, fallback: number) => (isNumber(value) ? value : fallback);

function parseKerning(dict: PlistDict): KerningPair[] {
  return Object.entries(dict).flatMap(([left, rights]) =>
    Object.entries(isDict(rights) ? rights : {}).flatMap(([right, value]) => {
      const exception = !isLeftClass(left) || !isRightClass(right);
      // Nothing between two letters says something only where their classes are kerned
      if (!isNumber(value) || (value === 0 && !exception)) return [];
      return { left, right, value, exception };
    })
  );
}

/** The directory name for a named layer from `layercontents.plist`, or null if absent. */
export function layerDirectory(files: ReadonlyMap<string, string>, layerName: string): string | null {
  const entries = parsePlist(files.get("layercontents.plist"));
  if (!Array.isArray(entries)) return null;
  for (const entry of entries) {
    if (Array.isArray(entry) && entry[0] === layerName && typeof entry[1] === "string") return entry[1].replace(/[\\/]+$/, "");
  }
  return null;
}

/** Glyphs by name, through contents.plist, or from every `.glif` file when there is none. */
export function parseGlyphs(files: ReadonlyMap<string, string>, folder = "glyphs", skipped?: Set<string>): Record<string, GlyphData> {
  const cleanFolder = folder.replace(/[\\/]+$/, "");
  const contents = parsePlistDict(files.get(`${cleanFolder}/contents.plist`));
  const prefix = `${cleanFolder}/`;
  const scanned = [...files.keys()].flatMap((path): [string, string][] => {
    if (!path.startsWith(prefix) || !path.endsWith(".glif")) return [];
    const rel = path.slice(prefix.length);
    if (rel.includes("/")) return [];
    const name = rel.slice(0, -5);
    return [[name, rel]];
  });
  const glyphs: Record<string, GlyphData> = {};
  for (const [name, file] of contents ? stringEntries(contents) : scanned) {
    const glyph = parseGlifXml(files.get(`${prefix}${file}`) ?? "", name, skipped);
    if (glyph) glyphs[glyph.name] = glyph;
  }
  return glyphs;
}

/** What documents may do with the font, and its PANOSE numbers, where they are whole. */
function readLicense({ openTypeOS2Type: bits, openTypeOS2Panose: panose }: PlistDict): Pick<FontProject, "embedding" | "panose"> {
  const numbers = (value: PlistValue | undefined, most: number) => (Array.isArray(value) ? value.filter((item): item is number => isNumber(item) && Number.isInteger(item) && item >= 0 && item <= most) : []);
  const embedding = numbers(bits, 15).reduce((sum, bit) => sum | (1 << bit), 0);
  const digits = numbers(panose, 255);
  return { ...(embedding !== 0 && { embedding }), ...(digits.length === 10 && { panose: digits }) };
}

export interface ParseUfoOptions {
  warnings?: string[];
  ignoreLayers?: ReadonlySet<string>;
  /**
   * Optional resolver for `include(...)` paths that leave the UFO directory
   * (for example `include(../shared.fea)` inside a `.designspace` project).
   * Callers must enforce project-root boundaries before returning file content.
   */
  resolveInclude?: (fromPath: string, target: string) => { path: string; content: string } | null;
}

/**
 * Parses a UFO v3 file map (keys relative to the .ufo root, e.g.
 * "fontinfo.plist", "glyphs/A_.glif") into a single-master FontProject.
 */
export function parseUfo(files: ReadonlyMap<string, string>, options: ParseUfoOptions = {}): FontProject {
  const skipped = new Set<string>();
  const plist = (name: string) => parsePlistDict(files.get(name)) ?? {};
  const info = plist("fontinfo.plist");
  if (Array.isArray(info.guidelines) && info.guidelines.length > 0) skipped.add("Guidelines");
  const layerEntries = parsePlist(files.get("layercontents.plist"));
  if (Array.isArray(layerEntries)) {
    const extraLayers = layerEntries
      // The default layer is the one in this folder, whatever its name is
      .flatMap((entry) => (Array.isArray(entry) && typeof entry[0] === "string" && !/^glyphs[\\/]*$/.test(String(entry[1])) ? [entry[0]] : []))
      .filter((name) => name !== "" && !options.ignoreLayers?.has(name));
    if (extraLayers.length > 0) skipped.add(`Layers besides the default one: ${extraLayers.join(", ")}`);
  }
  const familyName = String(info.familyName ?? "Untitled");
  const styleName = String(info.styleName ?? "Regular");
  const lineGap = numberOr(LINE_GAP_KEYS.map((key) => info[key]).find((value) => value !== undefined), 0);
  const metrics: FontVerticalMetrics = { ...INFO_METRICS, baseline: 0, lineGap };
  for (const [field, fallback] of Object.entries(INFO_METRICS)) {
    metrics[field as Exclude<keyof typeof INFO_METRICS, never>] = numberOr(info[field], fallback);
  }
  const hasHhea = info.openTypeHheaAscender !== undefined || info.openTypeHheaDescender !== undefined || info.openTypeHheaLineGap !== undefined;
  const hasTypo = info.openTypeOS2TypoAscender !== undefined || info.openTypeOS2TypoDescender !== undefined || info.openTypeOS2TypoLineGap !== undefined;
  const hasWin = info.openTypeOS2WinAscent !== undefined || info.openTypeOS2WinDescent !== undefined;
  const hheaLine = hasHhea
    ? {
        ascender: numberOr(info.openTypeHheaAscender, metrics.ascender),
        descender: numberOr(info.openTypeHheaDescender, metrics.descender),
        lineGap: numberOr(info.openTypeHheaLineGap, metrics.lineGap),
      }
    : undefined;
  const typoLine = hasTypo
    ? {
        ascender: numberOr(info.openTypeOS2TypoAscender, metrics.ascender),
        descender: numberOr(info.openTypeOS2TypoDescender, metrics.descender),
        lineGap: numberOr(info.openTypeOS2TypoLineGap, metrics.lineGap),
      }
    : undefined;
  const winLine = hasWin
    ? {
        ascent: numberOr(info.openTypeOS2WinAscent, Math.max(0, Math.round(metrics.ascender))),
        descent: numberOr(info.openTypeOS2WinDescent, Math.max(0, Math.abs(Math.round(metrics.descender)))),
      }
    : undefined;
  const selection = Array.isArray(info.openTypeOS2Selection) ? info.openTypeOS2Selection : undefined;
  const useTypo = selection ? selection.includes(7) : undefined;
  const sameAsBase = (l: { ascender: number; descender: number; lineGap: number }) =>
    l.ascender === metrics.ascender && l.descender === metrics.descender && l.lineGap === metrics.lineGap;
  const hasVhea = info.openTypeVheaVertTypoAscender !== undefined || info.openTypeVheaVertTypoDescender !== undefined || info.openTypeVheaVertTypoLineGap !== undefined;
  const vheaLine = hasVhea
    ? {
        ascender: numberOr(info.openTypeVheaVertTypoAscender, Math.round(metrics.unitsPerEm / 2)),
        descender: numberOr(info.openTypeVheaVertTypoDescender, -Math.round(metrics.unitsPerEm / 2)),
        lineGap: numberOr(info.openTypeVheaVertTypoLineGap, metrics.lineGap),
      }
    : undefined;
  const preservedLines = {
    ...(hheaLine && !sameAsBase(hheaLine) && { hhea: hheaLine }),
    ...(typoLine && !sameAsBase(typoLine) && { typo: typoLine }),
    ...(vheaLine && { vhea: vheaLine }),
    // Also where they are those of the font: without them they would follow the tallest letter
    ...(winLine && { win: winLine }),
    ...(useTypo === false && { useTypo: false }),
  };
  if (Object.keys(preservedLines).length > 0) metrics.lines = preservedLines;
  for (const [field, key] of EXTRA_METRIC_KEYS) {
    if (typeof info[key] === "number" && Number.isFinite(info[key])) {
      (metrics as unknown as Record<string, number>)[field] = info[key] as number;
    }
  }

  const libDict = plist("lib.plist");
  const { "public.glyphOrder": order, "public.skipExportGlyphs": skipExport, [CATEGORIES_LIB_KEY]: rawCategories, [UVS_LIB_KEY]: rawUvs, [VERTICAL_KERNING_LIB_KEY]: rawVertKern, [METRICS_KEYS]: metricsKeys, [FEATURES]: settings } = libDict;
  const knownLibKeys = new Set(["public.glyphOrder", "public.skipExportGlyphs", CATEGORIES_LIB_KEY, UVS_LIB_KEY, VERTICAL_KERNING_LIB_KEY, METRICS_KEYS, FEATURES]);
  if (Object.keys(libDict).some((key) => !knownLibKeys.has(key))) skipped.add("Data of other tools");
  const glyphs = parseGlyphs(files, "glyphs", skipped);
  if (Array.isArray(skipExport)) {
    for (const name of strings(skipExport)) {
      if (glyphs[name]) glyphs[name].export = false;
    }
  }
  if (isDict(rawCategories)) {
    for (const [name, value] of Object.entries(rawCategories)) {
      if (glyphs[name] && typeof value === "string" && VALID_CATEGORIES.has(value)) {
        glyphs[name].category = value as FontProject["glyphs"][string]["category"];
      }
    }
  }
  for (const [name, keys] of Object.entries(isDict(metricsKeys) ? metricsKeys : {})) {
    const glyph = glyphs[name];
    if (!glyph || !isDict(keys)) continue;
    for (const [side, field] of METRICS_KEY_FIELDS) {
      const key = keys[side];
      if (typeof key === "string" && key) glyph[field] = key;
    }
  }

  const groupEntries = Object.entries(plist("groups.plist")).flatMap(([name, members]) =>
    Array.isArray(members) ? [[name, strings(members)] as const] : []
  );
  const extraGroups = groupEntries.filter(([name]) => !isLeftClass(name) && !isRightClass(name)).map(([name]) => name);
  if (extraGroups.length > 0) skipped.add(`Groups besides kerning classes: ${extraGroups.join(", ")}`);
  const rawFeaCode = files.get("features.fea");
  let feaCode = rawFeaCode;
  if (rawFeaCode && /\binclude\s*\([^)]+\)/i.test(rawFeaCode)) {
    const { text, missing } = expandIncludes(rawFeaCode, files, options.resolveInclude);
    feaCode = text;
    if (missing.length > 0) skipped.add(`Included feature files: ${missing.slice(0, 5).join(", ")}${missing.length > 5 ? ` and ${missing.length - 5} more` : ""}`);
  }
  const masterId = fileSegment(styleName);
  const hinting = readHinting(info);
  // Only what the name of the style does not say, or a style with another name would keep the weight of the old one
  const named = styleFlags({ familyName, styleName, metrics } as FontProject);
  const classIn = (key: string, most: number, usual: number) => {
    const value = Math.round(numberOr(info[key], usual));
    return value >= 1 && value <= most && value !== usual ? value : undefined;
  };
  const weightClass = classIn("openTypeOS2WeightClass", 1000, named.weightClass);
  const widthClass = classIn("openTypeOS2WidthClass", 9, named.widthClass);
  const variationSequences = readUvsLib(rawUvs, glyphs);
  const rawFamilyClass = info.openTypeOS2FamilyClass;
  const familyClass =
    Array.isArray(rawFamilyClass) && rawFamilyClass.length === 2 && rawFamilyClass.every((n) => typeof n === "number" && Number.isFinite(n))
      ? ((Number(rawFamilyClass[0]) & 0xff) << 8) | (Number(rawFamilyClass[1]) & 0xff)
      : undefined;
  const numList = (value: unknown): number[] | undefined =>
    Array.isArray(value) ? value.filter((n): n is number => typeof n === "number" && Number.isInteger(n) && n >= 0) : undefined;
  const unicodeRanges = numList(info.openTypeOS2UnicodeRanges);
  const codePageRanges = numList(info.openTypeOS2CodePageRanges);
  const rawNameRecords = info.openTypeNameRecords;
  const localizedNames = Array.isArray(rawNameRecords)
    ? rawNameRecords.flatMap((entry) => {
        if (!isDict(entry) || typeof entry.nameID !== "number" || typeof entry.string !== "string" || !entry.string) return [];
        const language =
          typeof entry.language === "string" && entry.language
            ? entry.language
            : typeof entry.languageID === "number"
              ? tagForWindowsLanguage(entry.languageID)
              : null;
        if (!language || language === "en" || language === "en-US") return [];
        return [{ nameID: entry.nameID, language, value: entry.string }];
      })
    : [];
  const project: FontProject = {
    schemaVersion: "1.0",
    id: fileSegment(`${familyName}-${styleName}`).toLowerCase(),
    familyName,
    styleName,
    postscriptName: String(info.postscriptFontName ?? `${lettersAndDigits(familyName)}-${lettersAndDigits(styleName)}`),
    versionMajor: numberOr(info.versionMajor, 1),
    versionMinor: numberOr(info.versionMinor, 0),
    ...Object.fromEntries(INFO_STRINGS.flatMap(([field, key]) => (typeof info[key] === "string" ? [[field, info[key]]] : []))),
    ...(localizedNames.length > 0 && { localizedNames }),
    ...readLicense(info),
    ...(familyClass !== undefined && familyClass !== 0 && { familyClass }),
    ...(unicodeRanges && unicodeRanges.length > 0 && { unicodeRanges }),
    ...(codePageRanges && codePageRanges.length > 0 && { codePageRanges }),
    ...(weightClass !== undefined && { weightClass }),
    ...(widthClass !== undefined && { widthClass }),
    ...(info.openTypeVheaVertTypoAscender !== undefined && { verticalText: true }),
    ...(Array.isArray(order) && { glyphOrder: strings(order) }),
    metrics,
    axes: [],
    masters: [{ id: masterId, name: styleName, location: {}, metrics, ...(hinting && { hinting }) }],
    activeMasterId: masterId,
    glyphs,
    kerning: parseKerning(plist("kerning.plist")),
    kerningClasses: {
      left: Object.fromEntries(groupEntries.filter(([name]) => isLeftClass(name))),
      right: Object.fromEntries(groupEntries.filter(([name]) => isRightClass(name))),
    },
    ...(() => {
      if (typeof rawVertKern !== "string") return {};
      try {
        const parsed = JSON.parse(rawVertKern) as { pairs?: KerningPair[]; classes?: FontProject["verticalKerningClasses"] };
        const pairs = Array.isArray(parsed.pairs) ? parsed.pairs : [];
        const classes = parsed.classes;
        const hasClasses = classes && (Object.keys(classes.left ?? {}).length > 0 || Object.keys(classes.right ?? {}).length > 0);
        return {
          ...(pairs.length > 0 && { verticalKerning: pairs }),
          ...(hasClasses && { verticalKerningClasses: classes }),
        };
      } catch {
        return {};
      }
    })(),
    ...(variationSequences.length > 0 && { variationSequences }),
    features: [],
  };
  if (feaCode && /\btable\s+(?:name|OS\/2|head|hhea|vhea|vmtx)\b/.test(feaCode)) {
    const overrides = parseFeaTables(feaCode);
    const conflict = (field: string, fromInfo: unknown, fromFea: unknown) => {
      if (fromInfo !== undefined && fromInfo !== "" && fromInfo !== fromFea) {
        skipped.add(`features.fea overrides fontinfo.plist ${field} (${String(fromInfo)} -> ${String(fromFea)})`);
      }
    };
    const os2 = overrides.os2;
    if (os2.vendor !== undefined) {
      conflict("openTypeOS2VendorID", project.vendorID, os2.vendor);
      project.vendorID = os2.vendor;
    }
    if (os2.weightClass !== undefined) {
      conflict("openTypeOS2WeightClass", project.weightClass, os2.weightClass);
      project.weightClass = os2.weightClass;
    }
    if (os2.widthClass !== undefined) {
      conflict("openTypeOS2WidthClass", project.widthClass, os2.widthClass);
      project.widthClass = os2.widthClass;
    }
    if (os2.familyClass !== undefined) {
      conflict("openTypeOS2FamilyClass", project.familyClass, os2.familyClass);
      project.familyClass = os2.familyClass;
    }
    if (os2.unicodeRanges !== undefined) project.unicodeRanges = os2.unicodeRanges;
    if (os2.codePageRanges !== undefined) project.codePageRanges = os2.codePageRanges;
    if (os2.panose !== undefined) project.panose = os2.panose;
    if (os2.fsType !== undefined) project.embedding = os2.fsType;
    if (overrides.head.fontRevision !== undefined) {
      project.versionMajor = Math.floor(overrides.head.fontRevision);
      project.versionMinor = Math.round((overrides.head.fontRevision - project.versionMajor) * 1000);
    }
    const nameFieldMap: Readonly<Record<number, keyof FontProject>> = {
      0: "copyright", 1: "familyName", 2: "styleName", 6: "postscriptName",
      8: "manufacturer", 9: "designer", 10: "description", 11: "manufacturerURL",
      12: "designerURL", 13: "license", 14: "licenseURL",
    };
    const extraLocalized = [...(project.localizedNames ?? [])];
    for (const entry of overrides.names) {
      const isEn = (entry.platformID === 3 && entry.languageID === 0x0409) || (entry.platformID === 1 && entry.languageID === 0);
      const field = isEn ? nameFieldMap[entry.nameID] : undefined;
      if (field) {
        conflict(field, (project as unknown as Record<string, unknown>)[field], entry.value);
        (project as unknown as Record<string, unknown>)[field] = entry.value;
      } else {
        const language = entry.platformID === 3 ? (tagForWindowsLanguage(entry.languageID) ?? feaNameLanguage(entry)) : feaNameLanguage(entry);
        const idx = extraLocalized.findIndex((n) => n.nameID === entry.nameID && n.language === language);
        if (idx >= 0) extraLocalized[idx] = { nameID: entry.nameID, language, value: entry.value };
        else extraLocalized.push({ nameID: entry.nameID, language, value: entry.value });
      }
    }
    if (extraLocalized.length > 0) project.localizedNames = extraLocalized;
    if (overrides.vhea.vertTypoAscender !== undefined || overrides.vhea.vertTypoDescender !== undefined || overrides.vhea.vertTypoLineGap !== undefined) {
      project.verticalText = true;
      project.metrics.lines = {
        ...project.metrics.lines,
        vhea: {
          ascender: overrides.vhea.vertTypoAscender ?? project.metrics.lines?.vhea?.ascender ?? Math.round(project.metrics.unitsPerEm / 2),
          descender: overrides.vhea.vertTypoDescender ?? project.metrics.lines?.vhea?.descender ?? -Math.round(project.metrics.unitsPerEm / 2),
          lineGap: overrides.vhea.vertTypoLineGap ?? project.metrics.lines?.vhea?.lineGap ?? project.metrics.lineGap,
        },
      };
    }
    if (overrides.hhea.ascender !== undefined || overrides.hhea.descender !== undefined || overrides.hhea.lineGap !== undefined) {
      project.metrics.lines = {
        ...project.metrics.lines,
        hhea: {
          ascender: overrides.hhea.ascender ?? project.metrics.lines?.hhea?.ascender ?? project.metrics.ascender,
          descender: overrides.hhea.descender ?? project.metrics.lines?.hhea?.descender ?? project.metrics.descender,
          lineGap: overrides.hhea.lineGap ?? project.metrics.lines?.hhea?.lineGap ?? project.metrics.lineGap,
        },
      };
    }
    if (os2.winAscent !== undefined || os2.winDescent !== undefined) {
      project.metrics.lines = {
        ...project.metrics.lines,
        win: {
          ascent: os2.winAscent ?? project.metrics.lines?.win?.ascent ?? Math.max(0, project.metrics.ascender),
          descent: os2.winDescent ?? project.metrics.lines?.win?.descent ?? Math.max(0, Math.abs(project.metrics.descender)),
        },
      };
    }
  }
  if (options.warnings) {
    for (const item of skipped) options.warnings.push(item);
  }
  return withFeatures(project, feaCode, settings);
}

const MAX_INCLUDE_DEPTH = 50;

function resolveIncludePath(fromPath: string, target: string): string | null {
  const cleaned = target.trim().replace(/\\/g, "/");
  if (!cleaned || cleaned.startsWith("/") || /^[A-Za-z]:/.test(cleaned)) return null;
  const dirParts = fromPath.replace(/\\/g, "/").split("/").slice(0, -1);
  const parts = [...dirParts, ...cleaned.split("/")];
  const resolved: string[] = [];
  for (const part of parts) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (resolved.length === 0) return null;
      resolved.pop();
    } else {
      resolved.push(part);
    }
  }
  return resolved.length > 0 ? resolved.join("/") : null;
}

/** More than any font includes: a file that names another twice, which does the same, would fill the memory. */
const MOST_INCLUDES = 2000;
const MOST_INCLUDED_CHARACTERS = 20_000_000;

/** The code with the files that it includes, and the names of those that are not there, or outside the allowed root. */
function expandIncludes(
  code: string,
  files: ReadonlyMap<string, string>,
  external?: (fromPath: string, target: string) => { path: string; content: string } | null
): { text: string; missing: string[] } {
  const missing = new Set<string>();
  let includes = 0;
  let characters = 0;
  const expand = (text: string, from: string, stack: readonly string[], isExternal: boolean): string =>
    text.replace(/#[^\r\n]*|"[^"]*"|\binclude\s*\(\s*([^)]*?)\s*\)\s*;?/g, (match, name: string | undefined) => {
      if (name === undefined) return match;
      let resolvedPath: string | null = isExternal ? null : resolveIncludePath(from, name);
      let content: string | undefined = resolvedPath !== null ? files.get(resolvedPath) : undefined;
      let nextExternal = isExternal;
      if (content === undefined && external) {
        const found = external(from, name);
        if (found) {
          resolvedPath = found.path;
          content = found.content;
          nextExternal = true;
        }
      }
      if (
        resolvedPath === null ||
        content === undefined ||
        stack.includes(resolvedPath) ||
        stack.length > MAX_INCLUDE_DEPTH ||
        ++includes > MOST_INCLUDES ||
        (characters += content.length) > MOST_INCLUDED_CHARACTERS
      ) {
        missing.add(name);
        return match;
      }
      return expand(content, resolvedPath, [...stack, resolvedPath], nextExternal);
    });
  return { text: expand(code, "features.fea", ["features.fea"], false), missing: [...missing] };
}

/**
 * Gives `project` the features of its UFO. A UFO that was written here says
 * which of them are generated; that holds as long as nobody has changed the
 * feature file.
 */
function withFeatures(project: FontProject, code: string | undefined, settings: PlistValue | undefined): FontProject {
  if (code === undefined || code.trim() === "") return typeof settings === "string" || code === undefined ? project : asOpened(project);
  if (typeof settings === "string") {
    try {
      const own: FontProject = { ...project, ...(JSON.parse(settings) as Pick<FontProject, "features" | "rawFeaHeader">) };
      if (Array.isArray(own.features) && generateFeatures(own) === code) return own;
    } catch {
      // Damaged settings: the feature file has it all
    }
  }
  const { header, features } = parseFeatureCode(code);
  return asOpened({ ...project, features, ...(header && { rawFeaHeader: header }) });
}
