/** Designspace 5.0 documents, which tie the UFO of each master together. */
import type { DesignAxis, FontInstance, FontMaster, FontProject, GlyphData } from "@ductus/shared";
import { defaultMasterId } from "../interpolation/index.js";
import { denormalize, designValue, mappedAxis, type MappedAxis } from "./axis-map.js";
import { parseUfo, serializeMasterUfo } from "./font.js";
import { fileSegment, uniqueNames } from "./names.js";
import { formatNumber, listOf, parseNumber, parseXml, xmlAttributes, type XmlNode } from "./xml.js";

type Location = Record<string, number>;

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

/** A master as a designspace describes it, with the project its UFO holds. */
interface ParsedSource {
  id: string;
  familyName: string;
  styleName: string;
  location: Location;
  project: FontProject;
}

/** The default source's glyphs, with those of the other sources as layers. */
function mergeGlyphs(sources: ParsedSource[], base: ParsedSource): Record<string, GlyphData> {
  const merged = Object.fromEntries(Object.entries(base.project.glyphs).map(([name, glyph]) => [name, { ...glyph, layers: undefined } as GlyphData]));
  for (const { id, project } of sources) {
    if (project === base.project) continue;
    for (const [name, { advanceWidth, contours, anchors, components }] of Object.entries(project.glyphs)) {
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
 * the designspace, `../masters/Bold.ufo`, as in many repositories. A path from the
 * root of a disk, or one that leads out of the folder to anything else than a UFO,
 * is none that a font editor writes.
 */
export function mayReadSource(name: string): boolean {
  if (/^(?:[\\/]|[A-Za-z]:)/.test(name)) return false;
  return !name.split(/[\\/]/).includes("..") || /[^\\/.]\.ufo[\\/]?$/i.test(name);
}

/** Parses a designspace document and the UFO file maps it refers to, by file name, into a multi-master FontProject. */
export function parseDesignspace(designspaceXml: string, ufos: ReadonlyMap<string, ReadonlyMap<string, string>>): FontProject {
  const root = parseXml(designspaceXml);
  if (root?.tag !== "designspace") throw new Error("Invalid designspace XML: missing <designspace> root element.");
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

  const sources = listOf(root, "sources", "source").flatMap((node): ParsedSource[] => {
    const files = ufos.get(node.attrs.filename ?? "");
    if (!files) return [];
    const project = parseUfo(files);
    const styleName = node.attrs.stylename || project.styleName;
    return [
      {
        id: node.attrs.name || fileSegment(styleName),
        familyName: node.attrs.familyname || project.familyName,
        styleName,
        location: locationOf(node),
        project,
      },
    ];
  });
  const atDefault = ({ location }: ParsedSource) => axes.every((axis) => (location[axis.tag] ?? axis.default) === axis.default);
  const base = sources.find(atDefault) ?? sources[0];
  if (!base) throw new Error("Designspace contains no resolvable UFO sources.");

  // Where one master differs, one that does not has to say so, or it would lie between them
  const isKerningVaried = sources.some(({ project }) => JSON.stringify(project.kerning) !== JSON.stringify(base.project.kerning));

  const instances = listOf(root, "instances", "instance").map((node): FontInstance => {
    const { stylename, name, postscriptfontname: postscriptName } = node.attrs;
    return { name: stylename || name || "Instance", ...(postscriptName && { postscriptName }), location: locationOf(node) };
  });
  return {
    ...base.project,
    familyName: base.familyName,
    styleName: base.styleName,
    axes,
    masters: sources.map((source): FontMaster => {
      const { id, styleName, location, project } = source;
      const [{ hinting }] = project.masters;
      return { id, name: styleName, location, metrics: project.metrics, ...(hinting && { hinting }), ...(isKerningVaried && source !== base && { kerning: project.kerning }) };
    }),
    activeMasterId: base.id,
    ...(instances.length > 0 && { instances }),
    glyphs: mergeGlyphs(sources, base),
  };
}
