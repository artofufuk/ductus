/**
 * Reads a finished font back into a project: OpenType with TrueType, CFF or
 * CFF2 outlines, WOFF and WOFF2. Of a variable font every place that its
 * outlines have deltas for becomes a master.
 */
import { styleFlags } from "../tables/style.js";
import { os2MetricDefaults, underlineMetrics } from "../tables/metrics.js";
import { standardPlace } from "../tables/vertical.js";
import type { FontMaster, FontProject, FontVerticalMetrics, GlyphComponent, GlyphContour, GlyphData, GlyphLayer, VariationSequence } from "@ductus/shared";
import { OutOfBounds, View } from "../validate/context.js";
import { decomposedContours, transformContour } from "../glyphs/components.js";
import { readBaseTable } from "./base.js";
import { cffOutlines } from "./cff.js";
import { readColorLayers } from "./color.js";
import { allFontMetadata, fontDirectory, type FontDecoders, type FontTables } from "./container.js";
import { trueTypeOutlines, type OutlineReader } from "./glyf.js";
import { list16, membersOf, readClasses, readCoverage, readLayout } from "./layout.js";
import { nameFields, readAllNames, readCmap, readNames, readPostNames, readVariationSequences } from "./names.js";
import { at as itemAt } from "./present.js";
import { anchorAt, kerningVaries, readAnchors, readKerning, readVerticalKerning, verticalKerningVaries, type ReadAnchor } from "./positioning.js";
import { GLYPH_CLASS } from "../otl/gdef.js";
import { CLASS_GLYPH_CATEGORY, isMarkCharacter } from "../positioning/kerning-parts.js";
import { flatMarkLookups } from "./flat-marks.js";
import { readPositionRules } from "./position-rules.js";
import { ClassNames, type GlyphNames } from "./rules.js";
import { readSubstitutions } from "./substitution.js";
import { advanceDeltas, metricDeltas, readAxes, VariationStore, type FontAxes, type Place } from "./variations.js";

export type { FontDecoders } from "./container.js";

export interface FontFaceSummary {
  index: number;
  family: string;
  style: string;
  weight: number;
  glyphCount: number;
  isVariable: boolean;
}

export interface ReadFontOptions extends FontDecoders {
  /** Which font in a TTC/OTC/WOFF2 collection to open (0-based, default 0). */
  fontIndex?: number;
  /** A name for a glyph that the font gives none, by its character. */
  glyphNameFor?: (codepoint: number) => string;
  /** Takes each glyph as it was read, and gives back the one for the project. */
  keep?: (glyph: GlyphData, count: number) => GlyphData;
}

const SUMMARY_TAGS = new Set(["name", "OS/2", "maxp", "fvar"]);

function summaryFromTables(tables: FontTables, index: number): FontFaceSummary {
  const table = (tag: string) => viewOf(tables.get(tag));
  const names = readNames(table("name"));
  const os2 = table("OS/2");
  const maxp = table("maxp");
  return {
    index,
    family: names.get(16) ?? names.get(1) ?? "Untitled",
    style: names.get(17) ?? names.get(2) ?? "Regular",
    weight: os2 && os2.has(4, 2) ? os2.u16(4) : 400,
    glyphCount: maxp && maxp.has(4, 2) ? maxp.u16(4) : 0,
    isVariable: tables.has("fvar"),
  };
}

/** Lists every font inside a single font or collection (TTC, OTC, WOFF, WOFF2) reading only name, OS/2, maxp, and fvar. */
export function listFonts(bytes: Uint8Array, decoders: FontDecoders = {}): FontFaceSummary[] {
  return allFontMetadata(bytes, decoders, SUMMARY_TAGS).map((tables, index) => summaryFromTables(tables, index));
}

export interface ReadFontResult {
  project: FontProject;
  /** What the font has and the project cannot hold. */
  warnings: string[];
}

/** More places than this are taken for rounding, not for masters. */
const MAX_MASTERS = 64;
/** Tables that a compiled font would lose. */
const TABLES_LOST: Record<string, string> = {
  "SVG ": "SVG color glyphs",
  sbix: "bitmap glyphs",
  CBDT: "bitmap glyphs",
  EBDT: "bitmap glyphs",
  MATH: "math layout",
  VARC: "variable components",
  morx: "letter shaping in Apple's own tables (AAT)",
  mort: "letter shaping in Apple's own tables (AAT)",
  kerx: "kerning in Apple's own tables (AAT)",
};

const viewOf = (data: Uint8Array | undefined): View | undefined =>
  data && new View(new DataView(data.buffer, data.byteOffset, data.byteLength), 0, data.length);

/** So many glyphs are read between two steps. */
const GLYPHS_PER_STEP = 128;

export function readFont(bytes: Uint8Array, options: ReadFontOptions = {}): ReadFontResult {
  const steps = readFontInSteps(bytes, options);
  for (;;) {
    const { done, value } = steps.next();
    if (done) return value;
  }
}

/** Like readFont(), with a pause now and then for whoever has something else to do; each gives how much is done, from 0 to 1. */
export function* readFontInSteps(bytes: Uint8Array, options: ReadFontOptions = {}): Generator<number, ReadFontResult> {
  const collectionLabel = { value: "" };
  try {
    return yield* read(bytes, options, collectionLabel);
  } catch (error) {
    if (error instanceof OutOfBounds || error instanceof RangeError) {
      throw new Error(`The font file is damaged${collectionLabel.value}`);
    }
    if (collectionLabel.value && error instanceof Error && !error.message.includes("[font #")) {
      throw new Error(`${error.message}${collectionLabel.value}`);
    }
    throw error;
  }
}

function* read(bytes: Uint8Array, options: ReadFontOptions, collectionLabel: { value: string }): Generator<number, ReadFontResult> {
  const { tables, fontCount, fontIndex } = fontDirectory(bytes, options);
  if (fontCount > 1) collectionLabel.value = ` [font #${fontIndex}]`;
  const table = (tag: string) => viewOf(tables.get(tag));
  const needed = (tag: string): View => {
    const t = table(tag);
    if (!t) throw new Error(`The font has no '${tag.trim()}' table`);
    return t;
  };
  const warnings: string[] = [];
  if (fontCount > 1 && options.fontIndex === undefined) {
    try {
      const faces = listFonts(bytes, options);
      const list = faces.map((f) => `${f.family} ${f.style}`.trim()).join(", ");
      const firstFace = faces[0];
      const first = firstFace ? `${firstFace.family} ${firstFace.style}`.trim() : "font #0";
      warnings.push(`The file is a collection of ${fontCount} fonts (${list}); opened font #0 (${first})`);
    } catch {
      warnings.push(`The file is a collection of ${fontCount} fonts; opened font #0`);
    }
  }
  const head = needed("head");
  const [cff, cff2, glyf] = [table("CFF "), table("CFF2"), table("glyf")];
  if (!cff && !cff2 && !glyf) throw new Error("The font has no outlines, only bitmaps");
  const lost = new Set(Object.keys(TABLES_LOST).flatMap((tag) => (tables.has(tag) ? [TABLES_LOST[tag]] : [])));
  for (const what of lost) warnings.push(`The font's ${what} were not read`);

  // Characters and names
  const cmapTable = table("cmap");
  const cmap = readCmap(cmapTable);
  const rawVariationSequences = readVariationSequences(cmapTable);
  const codepoints = new Map<number, number[]>();
  for (const [cp, gid] of [...cmap].sort(([a], [b]) => a - b)) {
    let list = codepoints.get(gid);
    if (!list) {
      list = [];
      codepoints.set(gid, list);
    }
    list.push(cp);
  }
  const postNames = readPostNames(table("post"));
  const outlines = cff || cff2 ? cffOutlines((cff2 ?? cff)!, cff2 !== undefined) : null;
  const glyphCount = Math.min(needed("maxp").u16(4), outlines?.glyphCount ?? Infinity);
  const glyphNames = nameGlyphs(glyphCount, cff && outlines ? outlines.names : postNames, codepoints, options.glyphNameFor);
  const nameOf = (gid: number) => glyphNames[gid] ?? ".notdef";

  // The design space
  const { names, localizedNames, byIdAndLang } = readAllNames(table("name"), warnings);
  const fvar = table("fvar");
  const space = fvar ? readAxes(fvar, table("avar"), (id) => names.get(id), (id) => byIdAndLang.get(id)) : null;
  const gvar = table("gvar");
  const trueType = outlines ? null : trueTypeOutlines(glyf!, needed("loca"), head.i16(50) === 1, gvar, nameOf);
  const outlineOf: OutlineReader = outlines?.read ?? trueType!.read;
  const peaks = outlines ? outlines.peaks : gvar ? Array.from({ length: glyphCount }, (_, gid) => trueType!.peaks(gid)).flat() : [];
  const places = space ? masterPlaces(peaks, space.axes.length, warnings) : [[]];
  if (space?.hasLinkedAxes) warnings.push("Axes of the font that move each other were read as separate ones");

  // Metrics
  const metrics = readMetrics(table, head);
  const vheaTable = table("vhea");
  if (vheaTable && vheaTable.has(4, 6)) {
    metrics.lines = {
      ...metrics.lines,
      vhea: { ascender: vheaTable.i16(4), descender: vheaTable.i16(6), lineGap: vheaTable.i16(8) },
    };
  }
  const mvar = table("MVAR");
  const metricDelta = mvar ? metricDeltas(mvar) : null;
  const hmtx = needed("hmtx");
  const longCount = Math.max(1, needed("hhea").u16(34));
  const vertical = readVertical(table("vhea"), table("vmtx"), table("VORG"), table("VVAR"));
  const hvar = table("HVAR");
  const advanceDelta = hvar && advanceDeltas(hvar);
  const gdef = table("GDEF");
  const storeAt = gdef && gdef.u32(0) >= 0x00010003 ? gdef.u32(14) : 0;
  const store = storeAt !== 0 ? new VariationStore(gdef!.part(storeAt, gdef!.length - storeAt)) : null;
  const layerOf = (gid: number, place: Place, anchors: ReadAnchor[]): GlyphLayer => {
    const { contours, components, advanceDelta: own } = outlineOf(gid, place);
    const delta = place.some((v) => v !== 0) ? (advanceDelta ? advanceDelta(gid, place) : (own ?? 0)) : 0;
    return {
      advanceWidth: Math.round(hmtx.u16(Math.min(gid, longCount - 1) * 4) + delta),
      ...vertical?.(gid, place, contours, components),
      contours,
      anchors: anchors.map((anchor) => anchorAt(anchor, store && place.some((v) => v !== 0) ? (outer, inner) => store.delta(outer, inner, place) : undefined)),
      components,
    };
  };

  // Layout
  let gpos = { lookups: [], uses: [], conditional: [] } as ReturnType<typeof readLayout>;
  try {
    gpos = readLayout(table("GPOS"), "GPOS");
  } catch {
    warnings.push("The font's positioning table (GPOS) is damaged and was skipped");
  }
  const classOf = gdef && gdef.u16(4) !== 0 ? readClasses(gdef, gdef.u16(4)) : new Map<number, number>();
  let flatMarks = new Set<number>();
  let anchors = new Map<number, ReadAnchor[]>();
  try {
    const gidOf = new Map(glyphNames.map((name, gid) => [name, gid]));
    flatMarks = flatMarkLookups(gpos, {
      codepointOf: (gid) => codepoints.get(gid)?.[0],
      characterOf: (gid) => characterOf(gid, codepoints, glyphNames, gidOf),
      ...(classOf.size > 0 && { isMark: (gid: number) => classOf.get(gid) === GLYPH_CLASS.mark }),
    });
    anchors = readAnchors(gpos, (gid) => codepoints.get(gid)?.[0], flatMarks);
  } catch {
    flatMarks = new Set();
    warnings.push("The font's anchors are damaged and were skipped");
  }
  const markClasses = gdef ? membersOf(readClasses(gdef, gdef.u16(10))) : new Map<number, number[]>();
  const setsAt = gdef && gdef.u32(0) >= 0x00010002 ? gdef.u16(12) : 0;
  const ruleNames: GlyphNames = {
    nameOf,
    glyphCount,
    markClass: (value) => markClasses.get(value) ?? [],
    markSet: (index) => (setsAt === 0 ? [] : readCoverage(gdef!.part(setsAt, gdef!.length - setsAt), gdef!.u32(setsAt + 4 + index * 4))),
  };
  const classNames = new ClassNames(nameOf);
  let substitutions: ReturnType<typeof readSubstitutions> = { header: "", features: [], warnings: [] };
  try {
    substitutions = readSubstitutions(readLayout(table("GSUB"), "GSUB"), ruleNames, classNames, space ? (axis, normalized) => ({ tag: itemAt(space.axes, axis).tag, value: plainValue(space.userValue(axis, normalized)) }) : undefined);
  } catch {
    warnings.push("The font's substitution table (GSUB) is damaged and was skipped");
  }
  let positions: ReturnType<typeof readPositionRules> = { header: "", features: [], warnings: [] };
  try {
    const positionVariation =
      store && space && places.length > 1
        ? {
            store,
            places,
            formatPlace: (place: Place) => {
              const nonZero = place
                .map((norm, axisIdx) => (norm !== 0 ? `${itemAt(space.axes, axisIdx).tag}=${plainValue(space.userValue(axisIdx, norm))}` : null))
                .filter((s): s is string => s !== null);
              if (nonZero.length > 0) return nonZero.join(",");
              return space.axes.map((axis) => `${axis.tag}=${plainValue(axis.default)}`).join(",");
            },
          }
        : undefined;
    positions = readPositionRules(gpos, ruleNames, classNames, positionVariation, flatMarks);
  } catch {
    warnings.push("The font's positioning rules are damaged and were skipped");
  }
  warnings.push(...substitutions.warnings, ...positions.warnings);
  let attachHeader = "";
  try {
    attachHeader = readAttachList(gdef, nameOf);
  } catch {
    warnings.push("The font's GDEF attachment points are damaged and were skipped");
  }
  let baseHeader = "";
  try {
    baseHeader = readBaseTable(table("BASE"));
  } catch {
    warnings.push("The font's BASE table is damaged and was skipped");
  }
  let featureHeader = [attachHeader, baseHeader, substitutions.header, positions.header].filter(Boolean).join("\n\n");
  // Some tags are in both tables, and are one feature here
  const features = substitutions.features.map((feature) => {
    const more = positions.features.find(({ tag }) => tag === feature.tag);
    return more ? { ...feature, code: `${feature.code}\n${more.code}` } : feature;
  });
  features.push(...positions.features.filter(({ tag }) => !features.some((feature) => feature.tag === tag)));
  // If the font has no flat mkmk lookup, disable auto-generated mkmk so opening+exporting never invents cross-script stacking.
  const hasFlatMkmk = [...flatMarks].some((idx) => gpos.lookups[idx]?.type === 6);
  if (!hasFlatMkmk && !features.some((f) => f.tag === "mkmk")) {
    features.push({ tag: "mkmk", title: "mkmk", enabled: false, autoGenerate: false, code: "" });
  }

  const familyName = names.get(16) ?? names.get(1) ?? "Untitled";
  const styleName = names.get(17) ?? names.get(2) ?? "Regular";
  const masters = places.map((place, i) => masterAt(place, i, space, styleName, metrics, metricDelta));
  const damaged: string[] = [];
  const readGlyph = (name: string, gid: number): GlyphData => {
    const [unicode = null, ...unicodes] = codepoints.get(gid) ?? [];
    const layer = (place: Place): GlyphLayer => {
      try {
        return layerOf(gid, place, anchors.get(gid) ?? []);
      } catch {
        damaged.push(name);
        return { advanceWidth: hmtx.u16(Math.min(gid, longCount - 1) * 4), contours: [], anchors: [], components: [] };
      }
    };
    const own = layer(itemAt(places, 0));
    const others = places.slice(1).map((place, i) => [itemAt(masters, i + 1).id, layer(place)] as const);
    return {
      name,
      unicode,
      ...(unicodes.length > 0 && { unicodes }),
      ...(unicode !== null && { character: String.fromCodePoint(unicode) }),
      status: "draft",
      ...own,
      components: own.components ?? [],
      ...(others.length > 0 && { layers: Object.fromEntries(others) }),
    };
  };
  const keep = options.keep ?? ((glyph) => glyph);
  const glyphs: Record<string, GlyphData> = {};
  for (const [gid, name] of glyphNames.entries()) {
    if (gid % GLYPHS_PER_STEP === 0) yield gid / glyphNames.length;
    glyphs[name] = keep(readGlyph(name, gid), glyphNames.length);
  }
  // Color glyphs as contours with a fill, the front layer first
  const colr = table("COLR");
  const byName = new Map(Object.entries(glyphs));
  /** The glyphs as one master has them, null for the default. */
  const mastered = new Map<string | null, Map<string, GlyphData>>();
  const glyphsOf = (id: string | null): Map<string, GlyphData> => {
    const known = mastered.get(id);
    if (known) return known;
    const own = new Map(
      [...byName].map(([name, glyph]): [string, GlyphData] => {
        const layer = id === null ? undefined : glyph.layers?.[id];
        return [name, layer ? { ...glyph, contours: layer.contours, components: layer.components ?? [] } : { ...glyph }];
      })
    );
    mastered.set(id, own);
    return own;
  };
  const layerNames = new Set<string>();
  const colors = readColorLayers(colr, table("CPAL"));
  const colored = [...colors.layers].flatMap(([gid, layers]) => {
    const glyph = glyphs[nameOf(gid)];
    if (!glyph) return [];
    const drawn = (id: string | null): GlyphContour[] => {
      const masterGlyphs = glyphsOf(id);
      return [...layers].reverse().flatMap((layer) => {
        const own = masterGlyphs.get(nameOf(layer.gid));
        const contours = own ? decomposedContours(own, masterGlyphs, []) : [];
        return contours.map((contour): GlyphContour => {
          const placed = layer.transform ? transformContour(contour, layer.transform) : contour;
          return { ...placed, ...(layer.fill !== undefined && { fill: layer.fill }), ...(layer.gradient && { gradient: layer.gradient }), ...(layer.blend && { blend: layer.blend }) };
        });
      });
    };
    for (const layer of layers) if (layer.gid !== gid) layerNames.add(nameOf(layer.gid));
    return [{ glyph, contours: drawn(null), masters: Object.keys(glyph.layers ?? {}).map((id) => [id, drawn(id)] as const) }];
  });
  for (const { glyph, contours, masters: others } of colored) {
    glyph.contours = contours;
    glyph.components = [];
    for (const [id, own] of others) {
      const layer = glyph.layers?.[id];
      if (layer) glyph.layers![id] = { ...layer, contours: own, components: [] };
    }
  }
  if (colors.isPartial) warnings.push("Parts of color glyphs that are cut out of each other were not read");
  // The glyphs of the layers are made again when the font is compiled
  const code = `${featureHeader} ${features.map((feature) => feature.code).join(" ")}`;
  const mentioned = new Set(code.match(/[A-Za-z0-9._-]+/g));
  const inUse = new Set(Object.values(glyphs).flatMap(({ name, components }) => (layerNames.has(name) ? [] : components.map(({ baseGlyph }) => baseGlyph))));
  for (const name of layerNames) {
    if (glyphs[name]?.unicode === null && !mentioned.has(name) && !inUse.has(name)) delete glyphs[name];
  }
  // Store all four GDEF glyph classes directly on each glyph so base combining characters, marks, ligatures, and components survive round-trip.
  const isMark = (gid: number) => (classOf.size > 0 ? classOf.get(gid) === GLYPH_CLASS.mark : (codepoints.get(gid) ?? []).some(isMarkCharacter));
  for (const [gid, cls] of classOf) {
    const category = CLASS_GLYPH_CATEGORY[cls];
    const glyph = glyphs[nameOf(gid)];
    if (category && glyph) glyph.category = category;
  }
  // A mark without a class is a letter to the rules of this font, and would be a mark to those of a compiled one
  for (const [gid, own] of classOf.size > 0 ? codepoints : []) {
    const glyph = glyphs[nameOf(gid)];
    if (glyph && !classOf.has(gid) && own.some(isMarkCharacter)) glyph.category = "base";
  }
  if (damaged.length > 0) warnings.push(`Outlines that could not be read: ${[...new Set(damaged)].slice(0, 8).join(", ")}`);

  let kerning: ReturnType<typeof readKerning>["kerning"] = [];
  let kerningClasses: ReturnType<typeof readKerning>["kerningClasses"] = { left: {}, right: {} };
  try {
    const read = readKerning(gpos, table("kern"), nameOf, isMark);
    kerning = read.kerning;
    kerningClasses = read.kerningClasses;
    if (store && kerningVaries(gpos)) {
      places.slice(1).forEach((place, i) => {
        const own = readKerning(gpos, undefined, nameOf, isMark, (outer, inner) => store.delta(outer, inner, place));
        itemAt(masters, i + 1).kerning = own.kerning;
        // A class that this master alone kerns
        Object.assign(kerningClasses.left, { ...own.kerningClasses.left, ...kerningClasses.left });
        Object.assign(kerningClasses.right, { ...own.kerningClasses.right, ...kerningClasses.right });
      });
    }
  } catch {
    warnings.push("The font's kerning is damaged and was skipped");
    kerning = [];
    kerningClasses = { left: {}, right: {} };
  }

  let verticalKerning: ReturnType<typeof readVerticalKerning>["kerning"] = [];
  let verticalKerningClasses: ReturnType<typeof readVerticalKerning>["kerningClasses"] = { left: {}, right: {} };
  try {
    const vread = readVerticalKerning(gpos, nameOf, isMark);
    verticalKerning = vread.kerning;
    verticalKerningClasses = vread.kerningClasses;
    if (store && verticalKerningVaries(gpos)) {
      places.slice(1).forEach((place, i) => {
        const own = readVerticalKerning(gpos, nameOf, isMark, (outer, inner) => store.delta(outer, inner, place));
        itemAt(masters, i + 1).verticalKerning = own.kerning;
        Object.assign(verticalKerningClasses.left, { ...own.kerningClasses.left, ...verticalKerningClasses.left });
        Object.assign(verticalKerningClasses.right, { ...own.kerningClasses.right, ...verticalKerningClasses.right });
      });
    }
  } catch {
    warnings.push("The font's vertical kerning is damaged and was skipped");
    verticalKerning = [];
    verticalKerningClasses = { left: {}, right: {} };
  }

  const revision = head.u32(4);
  const os2 = table("OS/2");
  // Letters that stand where they would anyway say nothing
  if (vertical) withoutStandardPlaces(glyphs, metrics);
  const variationSequences: VariationSequence[] = rawVariationSequences.flatMap(({ base, selector, gid }) => {
    if (gid === null) return [{ base, selector }];
    if (gid >= glyphCount) return [];
    const target = nameOf(gid);
    return glyphs[target] ? [{ base, selector, glyph: target }] : [];
  });
  const project: FontProject = {
    schemaVersion: "1.0",
    id: `${familyName}-${styleName}`.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
    familyName,
    styleName,
    postscriptName: names.get(6) ?? `${familyName}-${styleName}`.replace(/[^A-Za-z0-9-]/g, ""),
    versionMajor: revision >>> 16,
    versionMinor: Math.round(((revision & 0xffff) / 65536) * 1000),
    ...nameFields(names),
    ...(localizedNames.length > 0 && { localizedNames }),
    ...vendorOf(os2),
    ...licenseOf(os2),
    ...readOs2Ranges(os2),
    ...(vertical && { verticalText: true }),
    ...classesOf(os2, familyName, styleName, metrics),
    ...(space && space.instances.length > 0 && { instances: space.instances }),
    glyphOrder: glyphNames.filter((name) => glyphs[name]),
    metrics,
    axes: space?.axes ?? [],
    masters,
    activeMasterId: itemAt(masters, 0).id,
    glyphs,
    kerning,
    kerningClasses,
    ...(verticalKerning.length > 0 && { verticalKerning }),
    ...((Object.keys(verticalKerningClasses.left).length > 0 || Object.keys(verticalKerningClasses.right).length > 0) && { verticalKerningClasses }),
    features,
    ...(variationSequences.length > 0 && { variationSequences }),
    ...(featureHeader && { rawFeaHeader: featureHeader }),
  };
  if (project.metrics.capHeight === 0) project.metrics.capHeight = topOf(glyphs.H) ?? 700;
  if (project.metrics.xHeight === 0) project.metrics.xHeight = topOf(glyphs.x) ?? 500;
  return { project, warnings };
}

/** The character of a glyph, or of the one that its name makes it a form or a part of: `beh-ar.init`, `uni0628.fina`, `lam_alef-ar`. */
function characterOf(gid: number, codepoints: ReadonlyMap<number, number[]>, names: readonly string[], gidOf: ReadonlyMap<string, number>): number | undefined {
  const own = codepoints.get(gid)?.[0];
  if (own !== undefined) return own;
  const stem = names[gid]?.split(".")[0] ?? "";
  for (const name of [stem, stem.split("_")[0] ?? ""]) {
    const other = gidOf.get(name);
    const cp = other === undefined ? undefined : codepoints.get(other)?.[0];
    if (cp !== undefined) return cp;
  }
  const hex = /^(?:uni([0-9A-F]{4})|u([0-9A-F]{4,6})$)/.exec(stem);
  const cp = hex ? parseInt(hex[1] ?? hex[2] ?? "", 16) : undefined;
  return cp !== undefined && cp <= 0x10ffff ? cp : undefined;
}

const topOf = (glyph: Pick<GlyphData, "contours"> | undefined): number | undefined => {
  if (!glyph) return undefined;
  let max = -Infinity;
  for (const contour of glyph.contours) {
    for (const node of contour.nodes) if (node.y > max) max = node.y;
  }
  return max > -Infinity ? Math.round(max) : undefined;
};

/** Reads GDEF AttachList (offset 6) into a `table GDEF` block containing `Attach` statements. */
function readAttachList(gdef: View | undefined, nameOf: (gid: number) => string): string {
  if (!gdef || gdef.length < 8) return "";
  const attachAt = gdef.u16(6);
  if (attachAt === 0 || attachAt + 4 > gdef.length) return "";
  const table = gdef.part(attachAt, gdef.length - attachAt);
  const coverageAt = table.u16(0);
  const count = table.u16(2);
  if (coverageAt === 0 || count === 0) return "";
  const glyphs = readCoverage(table, coverageAt);
  const offsets = list16(table, 4, count);
  const lines: string[] = [];
  for (let i = 0; i < Math.min(glyphs.length, offsets.length); i++) {
    const pointAt = offsets[i];
    const gid = glyphs[i];
    if (pointAt === undefined || gid === undefined || pointAt + 2 > table.length) continue;
    const points = list16(table, pointAt + 2, table.u16(pointAt));
    if (points.length > 0) lines.push(`  Attach ${nameOf(gid)} ${points.join(" ")};`);
  }
  return lines.length > 0 ? `table GDEF {\n${lines.join("\n")}\n} GDEF;` : "";
}

/** One name per glyph: that of the font, one by the character, or a number. */
/** The scale from -1 to 1 has steps, so that 600 comes back as 599.99. */
const plainValue = (value: number) => (Math.abs(value - Math.round(value)) < 0.05 ? Math.round(value) : Math.round(value * 100) / 100);

/** Some fonts have names that feature code cannot refer to, such as `uni0750;` in Times New Roman. */
const plainName = (name: string) => name.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^(?=[0-9-])/, "_");

function nameGlyphs(count: number, own: (string | undefined)[], codepoints: Map<number, number[]>, nameFor: ReadFontOptions["glyphNameFor"]): string[] {
  const used = new Set<string>();
  return Array.from({ length: count }, (_, gid) => {
    const cp = codepoints.get(gid)?.[0];
    const base = (gid === 0 ? ".notdef" : own[gid] && plainName(own[gid])) || (cp !== undefined && nameFor?.(cp)) || `glyph${String(gid).padStart(5, "0")}`;
    let name = base;
    for (let n = 1; used.has(name); n++) name = `${base}.alt${n}`;
    used.add(name);
    return name;
  });
}

/** The default first, then every other place with deltas. */
function masterPlaces(peaks: number[][], axisCount: number, warnings: string[]): Place[] {
  const places = new Map<string, number[]>();
  for (const peak of peaks) places.set(peak.join(), peak);
  const origin = new Array<number>(axisCount).fill(0);
  places.delete(origin.join());
  let own = [...places.values()].sort((a, b) => a.filter(Boolean).length - b.filter(Boolean).length);
  if (own.length >= MAX_MASTERS) {
    warnings.push(`The font has ${own.length + 1} masters; the first ${MAX_MASTERS} were read`);
    own = own.slice(0, MAX_MASTERS - 1);
  }
  return [origin, ...own];
}

const MVAR_EXTRA_METRICS: readonly [key: keyof FontVerticalMetrics, tag: string][] = [
  ["underlinePosition", "undo"],
  ["underlineThickness", "unds"],
  ["strikeoutSize", "strs"],
  ["strikeoutPosition", "stro"],
  ["subscriptXSize", "sbxs"],
  ["subscriptYSize", "sbys"],
  ["subscriptXOffset", "sbxo"],
  ["subscriptYOffset", "sbyo"],
  ["superscriptXSize", "spxs"],
  ["superscriptYSize", "spys"],
  ["superscriptXOffset", "spxo"],
  ["superscriptYOffset", "spyo"],
];

function bitsOf(words: readonly number[]): number[] {
  const out: number[] = [];
  for (let w = 0; w < words.length; w++) {
    const word = (words[w] ?? 0) >>> 0;
    for (let bit = 0; bit < 32; bit++) if ((word >>> bit) & 1) out.push(w * 32 + bit);
  }
  return out;
}

function readOs2Ranges(os2: View | undefined): Pick<FontProject, "familyClass" | "unicodeRanges" | "codePageRanges"> {
  if (!os2) return {};
  const familyClass = os2.has(30, 2) ? os2.i16(30) : 0;
  const unicodeRanges = os2.has(42, 16) ? bitsOf([os2.u32(42), os2.u32(46), os2.u32(50), os2.u32(54)]) : undefined;
  const codePageRanges = os2.u16(0) >= 1 && os2.has(78, 8) ? bitsOf([os2.u32(78), os2.u32(82)]) : undefined;
  return {
    ...(familyClass !== 0 && { familyClass }),
    ...(unicodeRanges && unicodeRanges.length > 0 && { unicodeRanges }),
    ...(codePageRanges && codePageRanges.length > 0 && { codePageRanges }),
  };
}

function applyExtraMetricDeltas(metrics: FontVerticalMetrics, place: Place, metricDelta: (tag: string, place: Place) => number): Partial<FontVerticalMetrics> {
  const defaults = {
    ...os2MetricDefaults(metrics),
    underlinePosition: underlineMetrics(metrics).position,
    underlineThickness: underlineMetrics(metrics).thickness,
  };
  const out: Record<string, number> = {};
  for (const [field, tag] of MVAR_EXTRA_METRICS) {
    const delta = metricDelta(tag, place);
    const current = metrics[field] as number | undefined;
    if (delta !== 0) out[field] = Math.round((current ?? defaults[field as keyof typeof defaults]) + delta);
  }
  return out as Partial<FontVerticalMetrics>;
}

function masterAt(
  place: Place,
  index: number,
  space: FontAxes | null,
  styleName: string,
  metrics: FontVerticalMetrics,
  metricDelta: ((tag: string, place: Place) => number) | null
): FontMaster {
  if (!space) return { id: "master-1", name: styleName, location: {}, metrics };
  const location = Object.fromEntries(space.axes.map(({ tag }, axis) => [tag, space.userValue(axis, place[axis] ?? 0)]));
  const instance = space.instances.find((own) => space.axes.every(({ tag }) => Math.abs((own.location[tag] ?? 0) - (location[tag] ?? 0)) < 0.5));
  const moved = space.axes.filter((_, axis) => place[axis]).map(({ tag, name }) => `${name} ${location[tag]}`);
  const shifted =
    metricDelta && place.some((v) => v !== 0)
      ? {
          ...metrics,
          ascender: Math.round(metrics.ascender + metricDelta("hasc", place)),
          descender: Math.round(metrics.descender + metricDelta("hdsc", place)),
          lineGap: Math.round(metrics.lineGap + metricDelta("hlgp", place)),
          capHeight: Math.round(metrics.capHeight + metricDelta("cpht", place)),
          xHeight: Math.round(metrics.xHeight + metricDelta("xhgt", place)),
          ...applyExtraMetricDeltas(metrics, place, metricDelta),
          ...(metrics.lines && {
            lines: {
              ...metrics.lines,
              ...(metrics.lines.hhea && {
                hhea: {
                  ascender: Math.round(metrics.lines.hhea.ascender + metricDelta("hasc", place)),
                  descender: Math.round(metrics.lines.hhea.descender + metricDelta("hdsc", place)),
                  lineGap: Math.round(metrics.lines.hhea.lineGap + metricDelta("hlgp", place)),
                },
              }),
              ...(metrics.lines.typo && {
                typo: {
                  ascender: Math.round(metrics.lines.typo.ascender + metricDelta("hasc", place)),
                  descender: Math.round(metrics.lines.typo.descender + metricDelta("hdsc", place)),
                  lineGap: Math.round(metrics.lines.typo.lineGap + metricDelta("hlgp", place)),
                },
              }),
              ...(metrics.lines.win && {
                win: {
                  ...metrics.lines.win,
                  ascent: Math.round(metrics.lines.win.ascent + metricDelta("hcla", place)),
                  descent: Math.round(metrics.lines.win.descent + metricDelta("hcld", place)),
                },
              }),
              ...(metrics.lines.vhea && {
                vhea: {
                  ascender: Math.round(metrics.lines.vhea.ascender + metricDelta("vasc", place)),
                  descender: Math.round(metrics.lines.vhea.descender + metricDelta("vdsc", place)),
                  lineGap: Math.round(metrics.lines.vhea.lineGap + metricDelta("vlgp", place)),
                },
              }),
            },
          }),
        }
      : { ...metrics };
  return { id: `master-${index + 1}`, name: instance?.name ?? (moved.join(" ") || styleName), location, metrics: shifted };
}

function readMetrics(table: (tag: string) => View | undefined, head: View): FontVerticalMetrics {
  const [os2, hhea, post] = [table("OS/2"), table("hhea"), table("post")];
  const hasTypo = os2?.has(68, 6) && (os2.i16(68) !== 0 || os2.i16(70) !== 0);
  const linesAt = (t: View, at: number) => [t.i16(at), t.i16(at + 2), t.i16(at + 4)] as const;
  const hheaLine = hhea?.has(4, 6) ? linesAt(hhea, 4) : null;
  const typoLine = os2?.has(68, 6) ? linesAt(os2, 68) : null;
  const [ascender, descender, lineGap] = hasTypo ? typoLine! : hheaLine ?? ([800, -200, 0] as const);
  const hasHeights = os2 && os2.u16(0) >= 2 && os2.has(86, 4);
  const useTypo = os2?.has(62, 2) ? (os2.u16(62) & 0x80) !== 0 : undefined;
  const winLine = os2?.has(74, 4) ? ([os2.u16(74), os2.u16(76)] as const) : null;
  // How far the letters go, as the font says it itself
  const [top, bottom] = head.has(36, 8) ? [head.i16(42), -head.i16(38)] : [0, 0];
  const over = winLine && { ...(top > winLine[0] && { top }), ...(bottom > winLine[1] && { bottom }) };
  const sameLine = (a: readonly [number, number, number]) => a[0] === ascender && a[1] === descender && a[2] === lineGap;
  const lines = {
    ...(hheaLine && !sameLine(hheaLine) && { hhea: { ascender: hheaLine[0], descender: hheaLine[1], lineGap: hheaLine[2] } }),
    ...(typoLine && !sameLine(typoLine) && { typo: { ascender: typoLine[0], descender: typoLine[1], lineGap: typoLine[2] } }),
    // Also where they are those of the font but the letters go further
    ...(winLine &&
      (Object.keys(over!).length > 0 || winLine[0] !== Math.max(0, Math.round(ascender)) || winLine[1] !== Math.max(0, Math.abs(Math.round(descender)))) && {
        win: { ascent: winLine[0], descent: winLine[1], ...over },
      }),
    ...(useTypo === false && { useTypo: false }),
  };
  const baseMetrics: FontVerticalMetrics = {
    unitsPerEm: head.u16(18),
    ascender,
    descender,
    lineGap,
    capHeight: hasHeights ? os2.i16(88) : 0,
    xHeight: hasHeights ? os2.i16(86) : 0,
    baseline: 0,
    italicAngle: post ? Math.round((post.i32(4) / 65536) * 100) / 100 : 0,
    ...(Object.keys(lines).length > 0 && { lines }),
  };
  const defaultUnderline = underlineMetrics(baseMetrics);
  const defaultOs2 = os2MetricDefaults(baseMetrics);
  const extra: Partial<FontVerticalMetrics> = {};
  if (post?.has(8, 4)) {
    const [pos, thick] = [post.i16(8), post.i16(10)];
    if (pos !== defaultUnderline.position) extra.underlinePosition = pos;
    if (thick !== defaultUnderline.thickness) extra.underlineThickness = thick;
  }
  if (os2?.has(10, 20)) {
    const fields = [
      ["subscriptXSize", os2.i16(10)],
      ["subscriptYSize", os2.i16(12)],
      ["subscriptXOffset", os2.i16(14)],
      ["subscriptYOffset", os2.i16(16)],
      ["superscriptXSize", os2.i16(18)],
      ["superscriptYSize", os2.i16(20)],
      ["superscriptXOffset", os2.i16(22)],
      ["superscriptYOffset", os2.i16(24)],
      ["strikeoutSize", os2.i16(26)],
      ["strikeoutPosition", os2.i16(28)],
    ] as const;
    for (const [key, value] of fields) {
      if (value !== defaultOs2[key]) extra[key] = value;
    }
  }
  return { ...baseMetrics, ...extra };
}

/** Weight and width where the style name does not say them. */
function classesOf(os2: View | undefined, familyName: string, styleName: string, metrics: FontVerticalMetrics): Pick<FontProject, "weightClass" | "widthClass"> {
  if (!os2?.has(4, 4)) return {};
  const [weightClass, widthClass] = [os2.u16(4), os2.u16(6)];
  const named = styleFlags({ familyName, styleName, metrics } as FontProject);
  return {
    ...(weightClass >= 1 && weightClass <= 1000 && weightClass !== named.weightClass && { weightClass }),
    ...(widthClass >= 1 && widthClass <= 9 && widthClass !== named.widthClass && { widthClass }),
  };
}

type ReadVertical = (gid: number, place: Place, contours: readonly GlyphContour[], components: readonly GlyphComponent[] | undefined) => Pick<GlyphLayer, "advanceHeight" | "verticalOrigin">;

/** Heights and origins of vertical text. Of a composite glyph without a VORG table the origin is not known. */
function readVertical(vhea: View | undefined, vmtx: View | undefined, vorg: View | undefined, vvar: View | undefined): ReadVertical | null {
  if (!vhea || !vmtx) return null;
  const longCount = Math.max(1, vhea.u16(34));
  const origins = new Map<number, number>();
  if (vorg) for (let i = 0; i < vorg.u16(6); i++) origins.set(vorg.u16(8 + i * 4), vorg.i16(10 + i * 4));
  const heightDelta = vvar && advanceDeltas(vvar);
  const originDelta = vvar && vvar.u32(20) !== 0 ? advanceDeltas(vvar, vvar.u32(20)) : undefined;
  const isElsewhere = (place: Place) => place.some((v) => v !== 0);
  return (gid, place, contours, components) => {
    const isLong = gid < longCount;
    if (!vmtx.has(isLong ? gid * 4 : longCount * 4 + (gid - longCount) * 2, isLong ? 4 : 2)) return {};
    const advanceHeight = Math.round(vmtx.u16(Math.min(gid, longCount - 1) * 4) + (isElsewhere(place) ? (heightDelta?.(gid, place) ?? 0) : 0));
    if (vorg) return { advanceHeight, verticalOrigin: Math.round((origins.get(gid) ?? vorg.i16(4)) + (isElsewhere(place) ? (originDelta?.(gid, place) ?? 0) : 0)) };
    if (contours.length === 0 || (components?.length ?? 0) > 0 || isElsewhere(place)) return { advanceHeight };
    const top = topOf({ contours: [...contours] })!;
    return { advanceHeight, verticalOrigin: Math.round(top + vmtx.i16(isLong ? gid * 4 + 2 : longCount * 4 + (gid - longCount) * 2)) };
  };
}

function withoutStandardPlaces(glyphs: Record<string, GlyphData>, metrics: FontVerticalMetrics): void {
  const { height, origin } = standardPlace({ metrics } as FontProject);
  for (const glyph of Object.values(glyphs)) {
    for (const layer of [glyph, ...Object.values(glyph.layers ?? {})]) {
      if (layer.advanceHeight === height) delete layer.advanceHeight;
      if (layer.verticalOrigin !== undefined && Math.abs(layer.verticalOrigin - origin) <= 1) delete layer.verticalOrigin;
    }
  }
}

/** What documents may do with the font, and its PANOSE numbers, where they say something. */
function licenseOf(os2: View | undefined): Pick<FontProject, "embedding" | "panose"> {
  if (!os2?.has(8, 34)) return {};
  const embedding = os2.u16(8);
  const panose = Array.from({ length: 10 }, (_, i) => os2.u8(32 + i));
  return { ...(embedding !== 0 && { embedding }), ...(panose.some((value) => value !== 0) && { panose }) };
}

function vendorOf(os2: View | undefined): Pick<FontProject, "vendorID"> {
  if (!os2?.has(58, 4)) return {};
  const vendorID = list16(os2, 58, 2)
    .map((pair) => String.fromCharCode(pair >> 8, pair & 0xff))
    .join("")
    .replace(/[^ -~]/g, "")
    .trim();
  return vendorID ? { vendorID } : {};
}
