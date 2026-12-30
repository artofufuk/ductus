/** Designspace 5.0 documents, which tie the UFO of each master together. */
import type { DesignAxis, FontInstance, FontMaster, FontProject, GlyphData } from "@ductus/shared";
import { FOLDERS_UP, foldersUp, isNear } from "../import/near.js";
import type { OpenedFont } from "../import/opened.js";
import { defaultMasterId, instantiateProject } from "../interpolation/index.js";
import { denormalize, designValue, mappedAxis, type MappedAxis } from "./axis-map.js";
import { layerDirectory, parseGlyphs, parseUfo, serializeMasterUfo } from "./font.js";
import { fileSegment, uniqueNames } from "./names.js";
import { formatNumber, listOf, parseNumber, parseXml, xmlAttributes, type XmlNode } from "./xml.js";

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

function renderDesignspace(project: FontProject, sources: Source[]): string {
  const { axes, instances = [], familyName: familyname } = project;
  const axisLines = axes.flatMap((axis) => {
    const { tag, name, min, default: def, max, map } = axis;
    const attrs = xmlAttributes({ tag, name, minimum: formatNumber(min), default: formatNumber(def), maximum: formatNumber(max) });
    if (!map) return [`    <axis${attrs}/>`];
    const pairs = map.map(([from, to]) => xmlAttributes({ input: formatNumber(denormalize(axis, from)), output: formatNumber(denormalize(axis, to)) }));
    return [`    <axis${attrs}>`, ...pairs.map((pair) => `      <map${pair}/>`), `    </axis>`];
  });
  const sourceLines = sources.flatMap(({ master, directory, isDefault }) => [
    `    <source${xmlAttributes({ filename: directory, name: master.id, familyname, stylename: master.name })}>`,
    ...(isDefault ? COPIED_FROM_DEFAULT.map((part) => `      <${part} copy="1"/>`) : []),
    ...locationLines(axes, master.location),
    `    </source>`,
  ]);
  const instanceLines = instances.flatMap(({ name, postscriptName, location }) => [
    `    <instance${xmlAttributes({ name, familyname, stylename: name, postscriptfontname: postscriptName || undefined })}>`,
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
 * Serializes a FontProject into a map from path to text: one UFO v3 directory
 * per master ("<Family>-<Master>.ufo/...") and "<Family>.designspace".
 */
export function serializeUfoSources(project: FontProject): Map<string, string> {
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

  const files = new Map<string, string>();
  for (const { master, directory, isDefault } of sources) {
    for (const [path, text] of serializeMasterUfo(project, master, isDefault)) files.set(`${directory}/${path}`, text);
  }
  files.set(`${family}.designspace`, renderDesignspace(project, sources));
  return files;
}

function parseAxis(node: XmlNode): MappedAxis {
  const maps = node.children.filter(({ tag }) => tag === "map");
  return mappedAxis(parseAxisRange(node), maps.map(({ attrs }) => [parseNumber(attrs.input), parseNumber(attrs.output)] as const));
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
  familyName: string;
  styleName: string;
  location: Location;
  project?: FontProject;
  glyphs: Record<string, GlyphData>;
  isLayerOnly: boolean;
}

/** The default source's glyphs, with those of the other sources as layers. */
function mergeGlyphs(sources: ParsedSource[], base: ParsedSource): Record<string, GlyphData> {
  const merged = Object.fromEntries(Object.entries(base.glyphs).map(([name, glyph]) => [name, { ...glyph, layers: undefined } as GlyphData]));
  for (const { id, glyphs } of sources) {
    if (id === base.id) continue;
    for (const [name, { advanceWidth, contours, anchors, components }] of Object.entries(glyphs)) {
      const glyph = merged[name];
      if (glyph) glyph.layers = { ...glyph.layers, [id]: { advanceWidth, contours, anchors, components } };
    }
  }
  return merged;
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

/** Parses a designspace document and the UFO file maps it refers to, by file name, into a multi-master FontProject and warnings. */
export function parseDesignspace(designspaceXml: string, ufos: ReadonlyMap<string, ReadonlyMap<string, string>>): OpenedFont {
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
  const sources = sourceNodes.flatMap((node): ParsedSource[] => {
    const filename = node.attrs.filename ?? "";
    const files = ufos.get(filename);
    if (!files) return [];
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
          id: node.attrs.name || fileSegment(styleName),
          familyName: node.attrs.familyname || "",
          styleName,
          location: locationOf(node),
          glyphs: parseGlyphs(files, folder),
          isLayerOnly: true,
        },
      ];
    }
    const found: string[] = [];
    const ignoreLayers = usedLayers.get(filename);
    const project = parseUfo(files, { warnings: found, ...(ignoreLayers && { ignoreLayers }) });
    for (const item of found) ufoWarnings.add(item);
    const styleName = node.attrs.stylename || project.styleName;
    return [
      {
        id: node.attrs.name || fileSegment(styleName),
        familyName: node.attrs.familyname || project.familyName,
        styleName,
        location: locationOf(node),
        project,
        glyphs: project.glyphs,
        isLayerOnly: false,
      },
    ];
  });
  for (const item of ufoWarnings) warnings.push(item);
  const atDefault = ({ location }: ParsedSource) => axes.every((axis) => (location[axis.tag] ?? axis.default) === axis.default);
  const fullSources = sources.filter((source) => !source.isLayerOnly && source.project);
  const base = fullSources.find(atDefault) ?? fullSources[0] ?? sources[0];
  if (!base?.project) throw new Error("Designspace contains no resolvable UFO sources.");

  // Where one full master differs, one that does not has to say so, or it would lie between them
  const isKerningVaried = fullSources.some(({ project }) => JSON.stringify(project!.kerning) !== JSON.stringify(base.project!.kerning));
  const mergedGlyphs = mergeGlyphs(sources, base);

  for (const ruleNode of listOf(root, "rules", "rule")) {
    const ruleName = ruleNode.attrs.name || "unnamed";
    const conditionsets = ruleNode.children.filter(({ tag }) => tag === "conditionset");
    const subs = ruleNode.children.filter(({ tag }) => tag === "sub");
    if (conditionsets.length !== 1 || subs.length === 0) {
      warnings.push(`Designspace rule '${ruleName}' was not read`);
      continue;
    }
    const conditions = conditionsets[0].children.filter(({ tag }) => tag === "condition");
    if (conditions.length !== 1) {
      warnings.push(`Designspace rule '${ruleName}' was not read`);
      continue;
    }
    const cond = conditions[0].attrs;
    const parsedAxis = byName.get(cond.name ?? "");
    const hasMin = cond.minimum !== undefined && Number.isFinite(parseNumber(cond.minimum, NaN));
    const maxVal = cond.maximum !== undefined ? parseNumber(cond.maximum, NaN) : undefined;
    const userMin = parsedAxis && hasMin ? parsedAxis.userValue(parseNumber(cond.minimum)) : NaN;
    const userMax = parsedAxis && maxVal !== undefined && Number.isFinite(maxVal) ? parsedAxis.userValue(maxVal) : undefined;
    // The name that stands for it has whole numbers above the lowest, see conditionalForms()
    const isNamed = parsedAxis && Number.isInteger(userMin) && userMin >= 0 && userMin > parsedAxis.axis.min && userMin <= parsedAxis.axis.max;
    if (!parsedAxis || !hasMin || !isNamed || (userMax !== undefined && userMax < parsedAxis.axis.max)) {
      warnings.push(`Designspace rule '${ruleName}' was not read`);
      continue;
    }
    let ok = true;
    for (const sub of subs) {
      const from = sub.attrs.name;
      const to = sub.attrs.with;
      const altName = `${from}.${parsedAxis.axis.tag}${userMin}`;
      // A glyph that has the name already is another drawing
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
    }
    if (!ok) warnings.push(`Designspace rule '${ruleName}' was not read`);
  }

  const instances = listOf(root, "instances", "instance").map((node): FontInstance => {
    const { stylename, name, postscriptfontname: postscriptName } = node.attrs;
    return { name: stylename || name || "Instance", ...(postscriptName && { postscriptName }), location: locationOf(node) };
  });
  // A layer has no line heights, so they lie between those of the masters around it
  const whole: FontProject = { ...base.project, axes, glyphs: {}, kerning: [], masters: fullSources.map((source) => ({ id: source.id, name: source.styleName, location: source.location, metrics: source.project!.metrics })), activeMasterId: base.id };
  const metricsAt = (location: Location) => (fullSources.length > 1 ? instantiateProject(whole, location).metrics : base.project!.metrics);
  const project: FontProject = {
    ...base.project,
    familyName: base.familyName,
    styleName: base.styleName,
    axes,
    masters: sources.map((source): FontMaster => {
      const { id, styleName, location, project: own, isLayerOnly } = source;
      if (isLayerOnly || !own) return { id, name: styleName, location, metrics: metricsAt(location) };
      const [{ hinting }] = own.masters;
      return { id, name: styleName, location, metrics: own.metrics, ...(hinting && { hinting }), ...(isKerningVaried && source !== base && { kerning: own.kerning }) };
    }),
    activeMasterId: base.id,
    ...(instances.length > 0 && { instances }),
    glyphs: mergedGlyphs,
  };
  return { project, warnings };
}
