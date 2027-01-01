/** Designspace 5.0 documents, which tie the UFO of each master together. */
import { isDrawnElsewhereOnly } from "@ductus/compiler";
import type { DesignAxis, FontInstance, FontMaster, FontProject, GlyphData, KerningClasses, KerningPair } from "@ductus/shared";
import { parseFeatureCode } from "../features/parse.js";
import { FOLDERS_UP, foldersUp, isNear } from "../import/near.js";
import type { OpenedFont } from "../import/opened.js";
import { defaultMasterId, instantiateProject } from "../interpolation/index.js";
import { denormalize, designValue, mappedAxis, type MappedAxis } from "./axis-map.js";
import { FROM_DATA, layerDirectory, parseGlyphs, parseUfo, serializeMasterUfo } from "./font.js";
import { fileSegment, uniqueNames } from "./names.js";
import { formatNumber, listOf, parseNumber, parseXml, xmlAttributes, xmlEscape, type XmlNode } from "./xml.js";

type Location = Record<string, number>;

/** The folder that every UFO has its default layer in, whatever the layer is called. */
const DEFAULT_LAYER = "glyphs";

/** What the default source gives the font besides its outlines. */
const COPIED_FROM_DEFAULT = ["lib", "features", "info", "groups"];

function locationLines(axes: DesignAxis[], location: Location): string[] {
  const dimensions = axes.map((axis) =>
    xmlAttributes({ name: axis.name, xvalue: formatNumber(designValue(axis, location[axis.tag] ?? axis.default)) })
  );
  return [`      <location>`, ...dimensions.map((attrs) => `        <dimension${attrs}/>`), `      </location>`];
}

interface Source {
  master: FontMaster;
  directory: string;
  isDefault: boolean;
}

function localizedMap(node: XmlNode, tag: string): Record<string, string> | undefined {
  const entries = node.children.filter((child) => child.tag === tag && child.attrs["xml:lang"] && child.text.trim());
  if (entries.length === 0) return undefined;
  return Object.fromEntries(entries.map((child) => [child.attrs["xml:lang"], child.text.trim()]));
}

function localizedLines(tag: string, names: Record<string, string> | undefined, indent: string): string[] {
  if (!names) return [];
  return Object.entries(names)
    .filter(([lang, value]) => lang && value)
    .map(([lang, value]) => `${indent}<${tag}${xmlAttributes({ "xml:lang": lang })}>${xmlEscape(value)}</${tag}>`);
}

function localizedNamesByKind(project: FontProject, ids: readonly number[]): Record<string, string> | undefined {
  const entries = (project.localizedNames ?? []).filter((entry) => ids.includes(entry.nameID) && entry.value);
  if (entries.length === 0) return undefined;
  const map: Record<string, string> = {};
  for (const preferred of ids) {
    for (const entry of entries) {
      if (entry.nameID === preferred && !(entry.language in map)) map[entry.language] = entry.value;
    }
  }
  return Object.keys(map).length > 0 ? map : undefined;
}

function renderDesignspace(project: FontProject, sources: Source[]): string {
  const { axes, instances = [], familyName: familyname } = project;
  const famLocal = localizedNamesByKind(project, [16, 1]);
  const styLocal = localizedNamesByKind(project, [17, 2]);
  const axisLines = axes.flatMap((axis) => {
    const { tag, name, min, default: def, max, map, localizedNames } = axis;
    const attrs = xmlAttributes({ tag, name, minimum: formatNumber(min), default: formatNumber(def), maximum: formatNumber(max) });
    const labels = localizedLines("labelname", localizedNames, "      ");
    if (!map && labels.length === 0) return [`    <axis${attrs}/>`];
    const pairs = (map ?? []).map(([from, to]) => xmlAttributes({ input: formatNumber(denormalize(axis, from)), output: formatNumber(denormalize(axis, to)) }));
    return [`    <axis${attrs}>`, ...labels, ...pairs.map((pair) => `      <map${pair}/>`), `    </axis>`];
  });
  const sourceLines = sources.flatMap(({ master, directory, isDefault }) => [
    `    <source${xmlAttributes({ filename: directory, name: master.id, familyname, stylename: master.name })}>`,
    ...(isDefault ? COPIED_FROM_DEFAULT.map((part) => `      <${part} copy="1"/>`) : []),
    ...(isDefault ? localizedLines("localisedfamilyname", famLocal, "      ") : []),
    ...(isDefault ? localizedLines("localisedstylename", styLocal, "      ") : []),
    ...locationLines(axes, master.location),
    `    </source>`,
  ]);
  const instanceLines = instances.flatMap(({ name, postscriptName, location, localizedNames }) => [
    `    <instance${xmlAttributes({ name, familyname, stylename: name, postscriptfontname: postscriptName || undefined })}>`,
    ...localizedLines("localisedfamilyname", famLocal, "      "),
    ...localizedLines("localisedstylename", localizedNames, "      "),
    ...locationLines(axes, location),
    `    </instance>`,
  ]);
  const lines = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<designspace format="5.0">`,
    ...[`  <axes>`, ...axisLines, `  </axes>`],
    ...[`  <sources>`, ...sourceLines, `  </sources>`],
    ...(instances.length > 0 ? [`  <instances>`, ...instanceLines, `  </instances>`] : []),
    `</designspace>`,
  ];
  return `${lines.join("\n")}\n`;
}

/**
 * Serializes a FontProject into UFO v3 directories and a `.designspace` manifest,
 * along with notes when an extreme (axis-endpoint) master lacks a drawn glyph.
 */
export function serializeUfoSourcesWithNotes(project: FontProject): { files: Map<string, string>; notes: string[] } {
  const family = fileSegment(project.familyName);
  const defaultId = defaultMasterId(project);
  const only: FontMaster = {
    id: defaultId,
    name: project.styleName || "Regular",
    location: Object.fromEntries(project.axes.map((axis) => [axis.tag, axis.default])),
    metrics: project.metrics,
  };
  const directoryOf = uniqueNames();
  const sources = (project.masters.length > 0 ? project.masters : [only]).map((master): Source => ({
    master,
    directory: `${directoryOf(`${family}-${fileSegment(master.name || master.id)}`)}.ufo`,
    isDefault: master.id === defaultId,
  }));

  const notes: string[] = [];
  const files = new Map<string, string>();
  const glyphEntries = Object.entries(project.glyphs);
  for (const { master, directory, isDefault } of sources) {
    for (const [path, text] of serializeMasterUfo(project, master, isDefault)) files.set(`${directory}/${path}`, text);
    if (!isDefault && project.axes.length > 0) {
      const isExtreme = project.axes.some((axis) => {
        const at = master.location[axis.tag] ?? axis.default;
        return at === axis.min || at === axis.max;
      });
      if (isExtreme) {
        const missing = glyphEntries
          .filter(([, glyph]) => !isDrawnElsewhereOnly(glyph) && (glyph.contours.length > 0 || glyph.components.length > 0) && glyph.layers?.[master.id] === undefined)
          .map(([name]) => name);
        if (missing.length > 0) {
          const sample = missing.slice(0, 6).join(", ");
          const extra = missing.length > 6 ? ` (+${missing.length - 6} more)` : "";
          notes.push(`Extreme master '${master.name}' is missing drawn glyph${missing.length === 1 ? "" : "s"}: ${sample}${extra}`);
        }
      }
    }
  }
  files.set(`${family}.designspace`, renderDesignspace(project, sources));
  return { files, notes };
}

/**
 * Serializes a FontProject into a map from path to text: one UFO v3 directory
 * per master ("<Family>-<Master>.ufo/...") and "<Family>.designspace".
 */
export function serializeUfoSources(project: FontProject): Map<string, string> {
  return serializeUfoSourcesWithNotes(project).files;
}

function parseAxis(node: XmlNode): MappedAxis {
  const maps = node.children.filter(({ tag }) => tag === "map");
  const localizedNames = localizedMap(node, "labelname");
  const axis = parseAxisRange(node);
  return mappedAxis(localizedNames ? { ...axis, localizedNames } : axis, maps.map(({ attrs }) => [parseNumber(attrs.input), parseNumber(attrs.output)] as const));
}

function parseAxisRange({ attrs }: XmlNode): DesignAxis {
  const tag = attrs.tag ?? "wght";
  const min = parseNumber(attrs.minimum);
  const def = parseNumber(attrs.default, min);
  return { tag, name: attrs.name ?? tag, min, default: def, max: parseNumber(attrs.maximum, def) };
}

/** A master as a designspace describes it, with the project its UFO holds or a sparse layer. */
interface ParsedSource {
  id: string;
  filename: string;
  familyName: string;
  styleName: string;
  location: Location;
  project?: FontProject;
  glyphs: Record<string, GlyphData>;
  isLayerOnly: boolean;
  copyFlags: Set<string>;
  /** Its feature file, as it is. */
  featureCode?: string | undefined;
}

/** The feature code of a source that has nothing to do with its drawings. */
const plainRules = ({ featureCode = "" }: ParsedSource) => {
  const { header, features } = parseFeatureCode(featureCode);
  return JSON.stringify([header.replace(/markClass[^;]*;/g, "").replace(/\s+/g, " "), features.filter(({ tag }) => !FROM_DATA.includes(tag))]);
};
const haveSameRules = (a: ParsedSource, b: ParsedSource) => a.featureCode === b.featureCode || plainRules(a) === plainRules(b);

/**
 * The features of a family, from one of its sources. Where every master has
 * rules of its own for kerning or marks, those of one would hold for all of
 * them, so these come from the kerning and the anchors, which each has too.
 */
function featuresOf(source: ParsedSource, all: readonly ParsedSource[]): FontProject["features"] {
  const { features } = source.project!;
  if (all.every(({ featureCode }) => featureCode === source.featureCode)) return features;
  const rulesOf = ({ featureCode = "" }: ParsedSource, tag: string) => parseFeatureCode(featureCode).features.find((own) => own.tag === tag)?.code;
  const hasData = (tag: string) =>
    tag === "kern" ? all.some(({ project }) => (project?.kerning.length ?? 0) > 0) : Object.values(source.glyphs).some(({ anchors }) => anchors.some(({ name }) => name.startsWith("_")));
  return features.filter(({ tag, autoGenerate }) => autoGenerate || !FROM_DATA.includes(tag) || !hasData(tag) || all.every((own) => rulesOf(own, tag) === rulesOf(source, tag)));
}

/** The layer data extracted from a source glyph, keeping all GlyphLayer fields (including vertical metrics). */
function layerFromGlyph(glyph: GlyphData): FontProject["glyphs"][string]["layers"] extends Record<string, infer L> | undefined ? L : never {
  return {
    advanceWidth: glyph.advanceWidth,
    ...(glyph.advanceHeight !== undefined && { advanceHeight: glyph.advanceHeight }),
    ...(glyph.verticalOrigin !== undefined && { verticalOrigin: glyph.verticalOrigin }),
    contours: glyph.contours,
    anchors: glyph.anchors,
    components: glyph.components,
  };
}

/** The default source's glyphs merged with those of the other sources, preserving vertical metrics and non-default-only glyphs. */
function mergeGlyphs(sources: ParsedSource[], base: ParsedSource, warnings: string[]): { glyphs: Record<string, GlyphData>; addedOrder: string[] } {
  const merged: Record<string, GlyphData> = Object.fromEntries(
    Object.entries(base.glyphs).map(([name, glyph]) => [name, { ...glyph, layers: undefined } as GlyphData])
  );
  const addedOrder: string[] = [];
  const onlyInOthers = new Map<string, string[]>();
  for (const source of sources) {
    if (source.id === base.id) continue;
    for (const [name, sourceGlyph] of Object.entries(source.glyphs)) {
      const layer = layerFromGlyph(sourceGlyph);
      let glyph = merged[name];
      if (!glyph) {
        glyph = {
          name,
          unicode: sourceGlyph.unicode,
          ...(sourceGlyph.unicodes && sourceGlyph.unicodes.length > 0 && { unicodes: sourceGlyph.unicodes }),
          ...(sourceGlyph.character !== undefined && { character: sourceGlyph.character }),
          ...(sourceGlyph.export === false && { export: false }),
          ...(sourceGlyph.category !== undefined && { category: sourceGlyph.category }),
          status: "draft",
          advanceWidth: 0,
          contours: [],
          anchors: [],
          components: [],
        };
        merged[name] = glyph;
        addedOrder.push(name);
        const list = onlyInOthers.get(source.filename) ?? [];
        list.push(name);
        onlyInOthers.set(source.filename, list);
      } else {
        const baseHasContours = glyph.contours.length > 0;
        const baseHasComps = glyph.components.length > 0;
        const srcHasContours = sourceGlyph.contours.length > 0;
        const srcHasComps = (sourceGlyph.components ?? []).length > 0;
        if ((baseHasContours && !baseHasComps && srcHasComps && !srcHasContours) || (baseHasComps && !baseHasContours && srcHasContours && !srcHasComps)) {
          warnings.push(`Glyph '${name}' mixes outlines and components in '${source.filename}'`);
        }
        if (sourceGlyph.unicode !== glyph.unicode) {
          warnings.push(`Glyph '${name}' has a different Unicode code point in '${source.filename}'`);
        }
        if (Boolean(sourceGlyph.export === false) !== Boolean(glyph.export === false)) {
          warnings.push(`Glyph '${name}' has a different export flag in '${source.filename}'`);
        }
        if (sourceGlyph.category !== undefined && glyph.category !== undefined && sourceGlyph.category !== glyph.category) {
          warnings.push(`Glyph '${name}' has a different category in '${source.filename}'`);
        } else if (sourceGlyph.category !== undefined && glyph.category === undefined) {
          glyph.category = sourceGlyph.category;
        }
      }
      glyph.layers = { ...glyph.layers, [source.id]: layer };
    }
  }
  for (const [filename, names] of onlyInOthers) {
    const sample = names.slice(0, 8).join(", ");
    const extra = names.length > 8 ? ` (+${names.length - 8} more)` : "";
    warnings.push(`Glyphs present only in '${filename}' (empty in default master): ${sample}${extra}`);
  }
  return { glyphs: merged, addedOrder };
}

/**
 * Kerning groups that hold in every source. Each has letters that are in one
 * group in each of the sources, so a group that two of them fill differently
 * comes apart, and the pairs that name it are said of each part.
 */
function commonGroups(sources: ParsedSource[]): { classes: KerningClasses; pairsOf: (source: ParsedSource) => KerningPair[]; split: string[] } {
  const split: string[] = [];
  /** The parts of each group of each source. */
  const partsOf = { left: new Map<ParsedSource, Map<string, string[]>>(), right: new Map<ParsedSource, Map<string, string[]>>() };
  const common = (side: "left" | "right"): Record<string, string[]> => {
    const groupIn = sources.map((source) => new Map(Object.entries(source.project!.kerningClasses[side]).flatMap(([group, members]) => members.map((name) => [name, group] as const))));
    const parts = new Map<string, { groups: (string | undefined)[]; members: string[] }>();
    for (const name of new Set(groupIn.flatMap((groups) => [...groups.keys()]))) {
      const known = groupIn.map((groups) => groups.get(name)).find((group) => group !== undefined);
      // A letter that a source does not have is no reason to take it apart from the others
      const groups = sources.map((source, i) => groupIn[i].get(name) ?? (source.glyphs[name] ? undefined : known));
      const key = JSON.stringify(groups.map((group) => group ?? null));
      const part = parts.get(key) ?? { groups, members: [] };
      parts.set(key, part);
      part.members.push(name);
    }
    const classes: Record<string, string[]> = {};
    // Those that all sources agree on keep the name
    for (const { groups, members } of [...parts.values()].sort((a, b) => new Set(a.groups).size - new Set(b.groups).size)) {
      const wanted = groups.find((group) => group !== undefined)!;
      let name = wanted;
      for (let n = 2; classes[name] || (name !== wanted && groupIn.some((own) => [...own.values()].includes(name))); n++) name = `${wanted}_${n}`;
      if (name !== wanted && !split.includes(wanted)) split.push(wanted);
      classes[name] = members;
      sources.forEach((source, i) => {
        const group = groups[i];
        if (group === undefined) return;
        const own = partsOf[side].get(source) ?? new Map<string, string[]>();
        partsOf[side].set(source, own.set(group, [...(own.get(group) ?? []), name]));
      });
    }
    // One that is empty may still be named
    for (const source of sources) for (const group of Object.keys(source.project!.kerningClasses[side])) if (!partsOf[side].get(source)?.has(group) && !classes[group]) classes[group] = [];
    return classes;
  };
  const classes = { left: common("left"), right: common("right") };
  const pairsOf = (source: ParsedSource) =>
    source.project!.kerning.flatMap((pair) =>
      (partsOf.left.get(source)?.get(pair.left) ?? [pair.left]).flatMap((left) => (partsOf.right.get(source)?.get(pair.right) ?? [pair.right]).map((right) => ({ ...pair, left, right })))
    );
  return { classes, pairsOf, split };
}

/** File names of the UFOs that a designspace document refers to. */
export function designspaceSources(designspaceXml: string): string[] {
  const root = parseXml(designspaceXml);
  const names = root ? listOf(root, "sources", "source").flatMap(({ attrs }) => attrs.filename || []) : [];
  return [...new Set(names)];
}

/**
 * Whether a source of a designspace may be read. Its folder may be beside that of
 * the designspace, `../masters/Bold.ufo`, as in many repositories, but not further
 * away than `FOLDERS_UP`. A path from the root of a disk, or one that leads out of
 * the folder to anything else than a UFO, is none that a font editor writes.
 */
export function mayReadSource(name: string): boolean {
  if (/^(?:[\\/]|[A-Za-z]:)/.test(name)) return false;
  if (!name.split(/[\\/]/).includes("..")) return true;
  return foldersUp(name) <= FOLDERS_UP && /[^\\/.]\.ufo[\\/]?$/i.test(name);
}

/** The same for where a source really is, when it or a folder on the way is a link. Both paths are without links. */
export function isNearDesignspace(folder: string, source: string): boolean {
  return isNear(folder, source, 0) || (isNear(folder, source) && /[^\\/.]\.ufo$/i.test(source));
}

export interface ParseDesignspaceOptions {
  /**
   * Resolves `include(...)` paths that leave a UFO directory within the
   * designspace project root. `ufoFilename` is the `<source filename="...">`.
   */
  resolveInclude?: (ufoFilename: string, fromPath: string, target: string) => { path: string; content: string } | null;
}

/** Parses a designspace document and the UFO file maps it refers to, by file name, into a multi-master FontProject and warnings. */
export function parseDesignspace(
  designspaceXml: string,
  ufos: ReadonlyMap<string, ReadonlyMap<string, string>>,
  options: ParseDesignspaceOptions = {}
): OpenedFont {
  const root = parseXml(designspaceXml);
  if (root?.tag !== "designspace") throw new Error("Invalid designspace XML: missing <designspace> root element.");
  const warnings: string[] = [];
  const parsedAxes = listOf(root, "axes", "axis").map(parseAxis);
  const axes = parsedAxes.map(({ axis }) => axis);
  const byName = new Map(parsedAxes.map((parsed) => [parsed.axis.name, parsed]));
  const locationOf = (node: XmlNode): Location =>
    Object.fromEntries(
      listOf(node, "location", "dimension").map(({ attrs }) => {
        const parsed = byName.get(attrs.name ?? "");
        const value = parseNumber(attrs.xvalue);
        // Design locations go by another scale than the axis when it has a map
        return parsed ? [parsed.axis.tag, parsed.userValue(value)] : [attrs.name ?? "", value];
      })
    );

  const sourceNodes = listOf(root, "sources", "source");
  const usedLayers = new Map<string, Set<string>>();
  for (const node of sourceNodes) {
    const filename = node.attrs.filename ?? "";
    const layer = node.attrs.layer;
    if (layer && layer !== "public.default") {
      const set = usedLayers.get(filename) ?? new Set<string>();
      set.add(layer);
      usedLayers.set(filename, set);
    }
  }
  const ufoWarnings = new Set<string>();
  const usedSourceIds = new Set<string>();
  const uniqueSourceId = (wanted: string): string => {
    const baseId = wanted || "master";
    let id = baseId;
    for (let n = 2; usedSourceIds.has(id); n++) id = `${baseId}-${n}`;
    usedSourceIds.add(id);
    return id;
  };
  const copyFlagsOf = (node: XmlNode): Set<string> => {
    const flags = new Set<string>();
    for (const child of node.children) {
      if (COPIED_FROM_DEFAULT.includes(child.tag) && child.attrs.copy === "1") flags.add(child.tag);
    }
    return flags;
  };
  const sources = sourceNodes.flatMap((node): ParsedSource[] => {
    const filename = node.attrs.filename ?? "";
    const files = ufos.get(filename);
    if (!files) {
      warnings.push(`Designspace source '${filename}' was not found`);
      return [];
    }
    const copyFlags = copyFlagsOf(node);
    const layerName = node.attrs.layer;
    const folder = layerName && layerName !== "public.default" ? layerDirectory(files, layerName) : DEFAULT_LAYER;
    if (layerName && folder !== DEFAULT_LAYER) {
      if (!folder) {
        warnings.push(`Layer '${layerName}' was not found in '${filename}'`);
        return [];
      }
      const styleName = node.attrs.stylename || layerName;
      return [
        {
          id: uniqueSourceId(node.attrs.name || fileSegment(styleName)),
          filename,
          familyName: node.attrs.familyname || "",
          styleName,
          location: locationOf(node),
          glyphs: parseGlyphs(files, folder),
          isLayerOnly: true,
          copyFlags,
        },
      ];
    }
    const found: string[] = [];
    const ignoreLayers = usedLayers.get(filename);
    const project = parseUfo(files, {
      warnings: found,
      ...(ignoreLayers && { ignoreLayers }),
      ...(options.resolveInclude && {
        resolveInclude: (fromPath: string, target: string) => options.resolveInclude!(filename, fromPath, target),
      }),
    });
    for (const item of found) ufoWarnings.add(item);
    const styleName = node.attrs.stylename || project.styleName;
    return [
      {
        id: uniqueSourceId(node.attrs.name || fileSegment(styleName)),
        filename,
        familyName: node.attrs.familyname || project.familyName,
        styleName,
        location: locationOf(node),
        project,
        glyphs: project.glyphs,
        isLayerOnly: false,
        copyFlags,
        featureCode: files.get("features.fea"),
      },
    ];
  });
  for (const item of ufoWarnings) warnings.push(item);
  if (listOf(root, "mappings", "mapping").length > 0 || root.children.some(({ tag }) => tag === "mappings")) {
    warnings.push("Designspace <mappings> element was not read");
  }
  if (root.children.some(({ tag }) => tag === "variable-fonts")) {
    warnings.push("Designspace <variable-fonts> element was not read");
  }
  const atDefault = ({ location }: ParsedSource) => axes.every((axis) => (location[axis.tag] ?? axis.default) === axis.default);
  const fullSources = sources.filter((source) => !source.isLayerOnly && source.project);
  const copyBase = (part: string) => fullSources.find((source) => source.copyFlags.has(part));
  // Where the axes are at their default is the font, whichever source says that others copy from it
  const base = fullSources.find((source) => atDefault(source) && source.copyFlags.has("info")) ?? fullSources.find(atDefault) ?? copyBase("info") ?? fullSources[0] ?? sources[0];
  if (!base?.project) throw new Error("Designspace contains no resolvable UFO sources.");

  // Compare font-wide settings across full sources and merge compatible kerning groups.
  const groupsSource = copyBase("groups") ?? base;
  const featuresSource = copyBase("features") ?? base;
  const { classes: kerningClasses, pairsOf, split } = commonGroups([groupsSource, ...fullSources.filter((source) => source !== groupsSource)]);
  if (split.length > 0) warnings.push(`Kerning groups with other letters in some masters were split into those that hold in all: ${split.join(", ")}`);
  for (const source of fullSources) {
    if (source === base) continue;
    const own = source.project!;
    if (own.metrics.unitsPerEm !== base.project.metrics.unitsPerEm) {
      warnings.push(`Source '${source.filename}' has unitsPerEm ${own.metrics.unitsPerEm}; expected ${base.project.metrics.unitsPerEm}`);
    }
    if (source !== featuresSource && !haveSameRules(source, featuresSource)) {
      warnings.push(`Source '${source.filename}' has different OpenType features than '${featuresSource.filename}'`);
    }
  }

  // Where one full master differs, one that does not has to say so, or it would lie between them
  const verticalOf = ({ project }: (typeof fullSources)[number]) => project!.verticalKerning ?? [];
  const isVerticalVaried = fullSources.some((source) => JSON.stringify(verticalOf(source)) !== JSON.stringify(verticalOf(base)));
  const isKerningVaried = fullSources.some((source) => JSON.stringify(pairsOf(source)) !== JSON.stringify(pairsOf(base)));
  const { glyphs: mergedGlyphs, addedOrder } = mergeGlyphs(sources, base, warnings);
  const addedRuleGlyphs: string[] = [];
  const ruleFeaBlocks: string[] = [];
  const rulesEl = root.children.find(({ tag }) => tag === "rules");
  const ruleProcessing = rulesEl?.attrs.processing === "last" ? "rclt" : "rvrn";

  for (const [ruleIdx, ruleNode] of listOf(root, "rules", "rule").entries()) {
    const ruleName = ruleNode.attrs.name || "unnamed";
    const conditionsets = ruleNode.children.filter(({ tag }) => tag === "conditionset");
    const subs = ruleNode.children.filter(({ tag }) => tag === "sub");
    if (conditionsets.length === 0 || subs.length === 0) {
      warnings.push(`Designspace rule '${ruleName}' was not read`);
      continue;
    }
    const singleSet = conditionsets.length === 1 ? conditionsets[0].children.filter(({ tag }) => tag === "condition") : [];
    const cond = singleSet.length === 1 ? singleSet[0].attrs : undefined;
    const parsedAxis = cond ? byName.get(cond.name ?? "") : undefined;
    const hasMin = cond?.minimum !== undefined && Number.isFinite(parseNumber(cond.minimum, NaN));
    const maxVal = cond?.maximum !== undefined ? parseNumber(cond.maximum, NaN) : undefined;
    const userMin = parsedAxis && hasMin ? parsedAxis.userValue(parseNumber(cond!.minimum)) : NaN;
    const userMax = parsedAxis && maxVal !== undefined && Number.isFinite(maxVal) ? parsedAxis.userValue(maxVal) : undefined;
    // Simple single-axis lower-bound rule with integer threshold can stay as a named conditional glyph.
    const isNamed =
      ruleProcessing === "rvrn" &&
      parsedAxis &&
      Number.isInteger(userMin) &&
      userMin >= 0 &&
      userMin > parsedAxis.axis.min &&
      userMin <= parsedAxis.axis.max &&
      (userMax === undefined || userMax >= parsedAxis.axis.max);
    if (isNamed && parsedAxis) {
      let ok = true;
      for (const sub of subs) {
        const from = sub.attrs.name;
        const to = sub.attrs.with;
        const altName = `${from}.${parsedAxis.axis.tag}${userMin}`;
        if (!from || !to || !mergedGlyphs[from] || !mergedGlyphs[to] || (altName !== to && mergedGlyphs[altName])) {
          ok = false;
          continue;
        }
        const { unicodes: _u, character: _c, ...alt } = mergedGlyphs[to];
        mergedGlyphs[altName] = {
          ...alt,
          name: altName,
          unicode: null,
        };
        if (altName !== to && !addedRuleGlyphs.includes(altName)) addedRuleGlyphs.push(altName);
      }
      if (!ok) warnings.push(`Designspace rule '${ruleName}' was not read`);
      continue;
    }

    // General rule (multi-condition, max bound, non-integer threshold, or processing="last"): emit FEA conditionset + variation.
    const subLines = subs.flatMap((sub) => {
      const from = sub.attrs.name;
      const to = sub.attrs.with;
      return from && to && mergedGlyphs[from] && mergedGlyphs[to] ? [`  sub ${from} by ${to};`] : [];
    });
    if (subLines.length === 0) {
      warnings.push(`Designspace rule '${ruleName}' was not read`);
      continue;
    }
    let translated = false;
    for (const [csIdx, csNode] of conditionsets.entries()) {
      const csConds = csNode.children.filter(({ tag }) => tag === "condition");
      const rangeLines: string[] = [];
      let valid = true;
      for (const cNode of csConds) {
        const axis = byName.get(cNode.attrs.name ?? "");
        if (!axis) {
          valid = false;
          break;
        }
        const min = cNode.attrs.minimum !== undefined ? axis.userValue(parseNumber(cNode.attrs.minimum)) : axis.axis.min;
        const max = cNode.attrs.maximum !== undefined ? axis.userValue(parseNumber(cNode.attrs.maximum)) : axis.axis.max;
        if (!Number.isFinite(min) || !Number.isFinite(max) || min > max) {
          valid = false;
          break;
        }
        rangeLines.push(`  ${axis.axis.tag} ${formatNumber(min)} ${formatNumber(max)};`);
      }
      if (!valid || rangeLines.length === 0) continue;
      const setName = `ds_rule_${ruleIdx}_${csIdx}`;
      ruleFeaBlocks.push(`conditionset ${setName} {\n${rangeLines.join("\n")}\n} ${setName};\nvariation ${ruleProcessing} ${setName} {\n${subLines.join("\n")}\n} ${ruleProcessing};`);
      translated = true;
    }
    if (!translated) warnings.push(`Designspace rule '${ruleName}' was not read`);
  }

  const instances = listOf(root, "instances", "instance").map((node): FontInstance => {
    const { stylename, name, postscriptfontname: postscriptName } = node.attrs;
    const localizedNames = localizedMap(node, "localisedstylename");
    return {
      name: stylename || name || "Instance",
      ...(localizedNames && { localizedNames }),
      ...(postscriptName && { postscriptName }),
      location: locationOf(node),
    };
  });
  const baseSourceNode = sourceNodes.find((node) => (node.attrs.name || fileSegment(node.attrs.stylename || "")) === base.id) ?? sourceNodes[0];
  const mergedLocalizedNames = [...(base.project.localizedNames ?? [])];
  const addLocalized = (nameID: number, entries: Record<string, string> | undefined) => {
    if (!entries) return;
    for (const [language, value] of Object.entries(entries)) {
      if (!language || !value || language === "en" || language === "en-US") continue;
      if (!mergedLocalizedNames.some((existing) => existing.nameID === nameID && existing.language === language)) {
        mergedLocalizedNames.push({ nameID, language, value });
      }
    }
  };
  if (baseSourceNode) {
    addLocalized(1, localizedMap(baseSourceNode, "localisedfamilyname"));
    addLocalized(2, localizedMap(baseSourceNode, "localisedstylename"));
  }
  for (const node of listOf(root, "instances", "instance")) {
    addLocalized(1, localizedMap(node, "localisedfamilyname"));
  }
  // A layer has no line heights, so they lie between those of the masters around it
  const whole: FontProject = { ...base.project, axes, glyphs: {}, kerning: [], masters: fullSources.map((source) => ({ id: source.id, name: source.styleName, location: source.location, metrics: source.project!.metrics })), activeMasterId: base.id };
  const metricsAt = (location: Location) => (fullSources.length > 1 ? instantiateProject(whole, location).metrics : base.project!.metrics);
  const baseOrder = base.project.glyphOrder ?? Object.keys(base.project.glyphs);
  const glyphOrder = [...new Set([...baseOrder, ...addedOrder, ...addedRuleGlyphs])].filter((name) => mergedGlyphs[name]);
  const project: FontProject = {
    ...base.project,
    familyName: base.familyName,
    styleName: base.styleName,
    features: featuresOf(featuresSource, fullSources),
    ...(mergedLocalizedNames.length > 0 && { localizedNames: mergedLocalizedNames }),
    ...(() => {
      const combined = [featuresSource.project!.rawFeaHeader, ...ruleFeaBlocks].filter(Boolean).join("\n\n");
      return combined ? { rawFeaHeader: combined } : {};
    })(),
    kerningClasses,
    kerning: pairsOf(base),
    glyphOrder,
    axes,
    masters: sources.map((source): FontMaster => {
      const { id, styleName, location, project: own, isLayerOnly } = source;
      if (isLayerOnly || !own) return { id, name: styleName, location, metrics: metricsAt(location) };
      const [{ hinting }] = own.masters;
      return { id, name: styleName, location, metrics: own.metrics, ...(hinting && { hinting }), ...(isKerningVaried && source !== base && { kerning: pairsOf(source) }), ...(isVerticalVaried && source !== base && { verticalKerning: verticalOf(source) }) };
    }),
    activeMasterId: base.id,
    ...(instances.length > 0 && { instances }),
    glyphs: mergedGlyphs,
  };
  return { project, warnings };
}
