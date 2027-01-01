/** Sources of the Glyphs app, as versions 1 to 3 of its file format have them, as a multi-master FontProject. */
import { CODE_PAGE_BITS, rightToLeftGlyphs } from "@ductus/compiler";
import type {
  HintNudge,
  DesignAxis,
  FontInstance,
  FontMaster,
  FontProject,
  FontVerticalMetrics,
  GlyphAnchor,
  GlyphComponent,
  GlyphContour,
  GlyphData,
  GlyphLayer,
  GlyphNode,
  KerningPair,
  OpenTypeFeatureSpec,
  VariationSequence,
} from "@ductus/shared";
import { asOpened, type OpenedFont } from "../import/opened.js";
import { mappedAxis } from "../ufo/axis-map.js";
import { languageOfGlyphs } from "./languages.js";
import { NAME_ID_OF_PROPERTY } from "./names.js";
import { dictOf, dictsOf, isDict, listOf, numberOf, parseOpenStep, textOf, type Dict, type Value } from "./plist.js";

/** Tags of axes that version 1 files give without one. */
const AXIS_TAGS: Record<string, string> = { Weight: "wght", Width: "wdth", Italic: "ital", Slant: "slnt", "Optical Size": "opsz" };
/** Where version 1 files keep the places of a master, and of an instance, on its first axes. */
const MASTER_AXIS_KEYS = ["weightValue", "widthValue", "customValue", "customValue1", "customValue2", "customValue3"];
const INSTANCE_AXIS_KEYS = ["interpolationWeight", "interpolationWidth", "interpolationCustom", "interpolationCustom1", "interpolationCustom2", "interpolationCustom3"];
const MASTER_AXIS_DEFAULTS = [100, 100, 0, 0, 0, 0];

/** Project fields by the property (version 3) or key (version 1) that holds them. */
const INFO = [
  ["copyright", "copyrights", "copyright"],
  ["trademark", "trademarks", "trademark"],
  ["designer", "designers", "designer"],
  ["designerURL", "designerURL", "designerURL"],
  ["manufacturer", "manufacturers", "manufacturer"],
  ["manufacturerURL", "manufacturerURL", "manufacturerURL"],
  ["license", "licenses", "license"],
  ["licenseURL", "licenseURL", "licenseURL"],
  ["description", "descriptions", "description"],
  ["sampleText", "sampleTexts", "sampleText"],
  ["vendorID", "vendorID", "vendorID"],
  ["postscriptName", "postscriptFontName", "postscriptFontName"],
] as const satisfies readonly (readonly [keyof FontProject, string, string])[];

/** The `{x, y}` and `{a, b, c, d, x, y}` strings of version 1. */
const numbersIn = (value: Value | undefined): number[] => (textOf(value)?.match(/-?[\d.]+(?:e[-+]?\d+)?/gi) ?? []).map(Number);
const pairOf = (value: Value | undefined, fallback: number): [number, number] => {
  const list = Array.isArray(value) ? value.map((item) => numberOf(item)) : numbersIn(value);
  return list.length >= 2 ? [list[0], list[1]] : [fallback, fallback];
};

/** The values of custom parameters that are not turned off. */
function parameters(dict: Dict): Map<string, Value> {
  return new Map(dictsOf(dict.customParameters).flatMap(({ name, value, disabled }) => (value !== undefined && numberOf(disabled) === 0 ? [[String(name), value]] : [])));
}

const CATEGORIES = ["base", "component"] as const;

/** Localized non-default entries from Glyphs v3 `properties`. */
function localizedProperties(dict: Dict): { nameID: number; language: string; value: string }[] {
  const out: { nameID: number; language: string; value: string }[] = [];
  for (const [key, nameID] of NAME_ID_OF_PROPERTY) {
    const found = dictsOf(dict.properties).find((own) => own.key === key);
    if (!found) continue;
    for (const entry of dictsOf(found.values)) {
      const language = textOf(entry.language);
      const value = textOf(entry.value);
      if (!language || !value || language === "dflt" || language === "ENG" || language === "en") continue;
      out.push({ nameID, language: languageOfGlyphs(language), value });
    }
  }
  return out;
}

/** A property of version 3, in the default language where it has several. */
function property(dict: Dict, key: string): string | undefined {
  const found = dictsOf(dict.properties).find((own) => own.key === key);
  if (!found) return undefined;
  const values = dictsOf(found.values);
  const best = values.find(({ language }) => language === "dflt") ?? values.find(({ language }) => language === "ENG") ?? values[0];
  return textOf(found.value) ?? textOf(best?.value);
}

interface SourceNode {
  x: number;
  y: number;
  /** "o" for an off-curve point, or how the segment into the point is drawn: "l", "c" or "q". */
  kind: string;
  smooth: boolean;
}

function parseNode(node: Value): SourceNode {
  if (Array.isArray(node)) {
    const kind = textOf(node[2]) ?? "l";
    return { x: numberOf(node[0]), y: numberOf(node[1]), kind: kind[0], smooth: kind.includes("s") };
  }
  const [x = "0", y = "0", kind = "LINE", smooth] = (textOf(node) ?? "").split(/\s+/);
  return { x: Number(x) || 0, y: Number(y) || 0, kind: { OFFCURVE: "o", CURVE: "c", QCURVE: "q" }[kind] ?? "l", smooth: smooth === "SMOOTH" };
}

function parsePath(path: Dict): GlyphContour | null {
  const closed = numberOf(path.closed) !== 0;
  const points = listOf(path.nodes).map(parseNode);
  const nodes: GlyphNode[] = [];
  /** The off-curve points before each node, and how the segment into it is drawn. */
  const segments: { own: SourceNode[]; kind: string }[] = [];
  let controls: SourceNode[] = [];
  for (const point of points) {
    if (point.kind === "o") {
      controls.push(point);
      continue;
    }
    const { x, y, smooth, kind } = point;
    nodes.push({ x, y, inX: x, inY: y, outX: x, outY: y, degree: 1, ...(smooth && { smooth }) });
    segments.push({ own: controls, kind });
    controls = [];
  }
  if (nodes.length < 2) return null;
  // Points at the end of a closed path lead into its first node
  if (closed) segments[0].own.unshift(...controls);
  segments.forEach(({ own, kind }, i) => {
    if (own.length === 0 || kind === "l" || (i === 0 && !closed)) return;
    const from = nodes[(i - 1 + nodes.length) % nodes.length];
    const to = nodes[i];
    const isCubic = own.length >= 2 && kind !== "q";
    const [first, last] = [own[0], own[own.length - 1]];
    const third = (control: number, end: number) => (isCubic ? control : end + (2 / 3) * (control - end));
    [from.outX, from.outY, from.degree] = [third(first.x, from.x), third(first.y, from.y), 3];
    [to.inX, to.inY] = [third(last.x, to.x), third(last.y, to.y)];
  });
  const colorData = dictOf(dictOf(path.userData)["com.artofufuk.ductus.color"]);
  const colorFields =
    Object.keys(colorData).length > 0
      ? {
          ...(colorData.fill !== undefined && { fill: colorData.fill as GlyphContour["fill"] }),
          ...(colorData.gradient !== undefined && { gradient: colorData.gradient as unknown as GlyphContour["gradient"] }),
          ...(typeof colorData.blend === "string" && { blend: colorData.blend as GlyphContour["blend"] }),
        }
      : {};
  // The start of a closed path stands last in the file
  return { closed, nodes: closed ? [nodes[nodes.length - 1], ...nodes.slice(0, -1)] : nodes, ...colorFields };
}

function parseComponent(source: Dict): GlyphComponent {
  const baseGlyph = textOf(source.ref) ?? textOf(source.name) ?? "";
  if (source.transform !== undefined) {
    const [xScale = 1, xyScale = 0, yxScale = 0, yScale = 1, xOffset = 0, yOffset = 0] = numbersIn(source.transform);
    return withMatrix({ baseGlyph, xOffset, yOffset }, [xScale, xyScale, yxScale, yScale]);
  }
  const [xOffset, yOffset] = pairOf(source.pos, 0);
  const [sx, sy] = pairOf(source.scale, 1);
  const [slantX, slantY] = pairOf(source.slant, 0).map((degrees) => Math.tan((degrees * Math.PI) / 180));
  const angle = (numberOf(source.angle) * Math.PI) / 180;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  // Scaled, then turned, then slanted
  const [a, b, c, d] = [cos * sx, sin * sx, -sin * sy, cos * sy];
  return withMatrix({ baseGlyph, xOffset, yOffset }, [a + slantX * b, slantY * a + b, c + slantX * d, slantY * c + d]);
}

function withMatrix(component: GlyphComponent, matrix: number[]): GlyphComponent {
  const [xScale, xyScale, yxScale, yScale] = matrix.map((v) => Math.round(v * 1e6) / 1e6 + 0);
  if (xScale === 1 && yScale === 1 && xyScale === 0 && yxScale === 0) return component;
  return { ...component, xScale, yScale, ...((xyScale !== 0 || yxScale !== 0) && { xyScale, yxScale }) };
}

/** The origin of vertical text is given from the ascender down. */
function parseLayer(layer: Dict, { ascender }: { ascender: number }): GlyphLayer {
  const shapes = dictsOf(layer.shapes);
  const paths = [...dictsOf(layer.paths), ...shapes.filter((shape) => shape.nodes !== undefined)];
  const components = [...dictsOf(layer.components), ...shapes.filter((shape) => shape.ref !== undefined)];
  return {
    advanceWidth: numberOf(layer.width, 600),
    ...(layer.vertWidth !== undefined && { advanceHeight: numberOf(layer.vertWidth) }),
    ...(layer.vertOrigin !== undefined && { verticalOrigin: ascender - numberOf(layer.vertOrigin) }),
    contours: paths.flatMap((path) => parsePath(path) ?? []),
    anchors: dictsOf(layer.anchors).flatMap((anchor): GlyphAnchor[] => {
      const name = textOf(anchor.name);
      const [x, y] = pairOf(anchor.pos ?? anchor.position, 0);
      return name ? [{ name, x, y }] : [];
    }),
    components: components.map((component) => {
      const settings = Object.entries(dictOf(component.piece)).map(([axis, value]) => [axis.replace(/[^A-Za-z0-9-]/g, ""), numberOf(value)] as const);
      return { ...parseComponent(component), ...(settings.length > 0 && { smart: Object.fromEntries(settings) }) };
    }),
  };
}

/** Characters: hexadecimal text in version 1, numbers in version 3. */
function parseUnicodes(value: Value | undefined, isHex: boolean): number[] {
  const items = Array.isArray(value) ? value : (textOf(value)?.split(",") ?? []);
  return items.map((item) => (isHex ? parseInt(String(item), 16) : numberOf(item, -1))).filter((cp) => cp >= 0 && cp <= 0x10ffff);
}

/** The places in the design that an intermediate layer is for: `{75, 600}`. */
function braceLocation(layer: Dict): number[] | null {
  const coordinates = listOf(dictOf(layer.attr).coordinates);
  if (coordinates.length > 0) return coordinates.map((value) => numberOf(value));
  const inName = /^[^{]*\{([-\d., ]+)\}\s*$/.exec(textOf(layer.name) ?? "")?.[1];
  return inName === undefined ? null : inName.split(",").map(Number);
}

/** An alternate layer that holds from a place on one axis to its end: `[600]`, or a rule with a least value only. */
function alternateFrom(layer: Dict): { axis: number; from: number } | null {
  const rules = listOf(dictOf(layer.attr).axisRules).map(dictOf);
  const used = rules.flatMap((rule, axis) => (rule.min !== undefined || rule.max !== undefined ? [{ rule, axis }] : []));
  if (used.length > 0) return used.length === 1 && used[0].rule.max === undefined ? { axis: used[0].axis, from: numberOf(used[0].rule.min) } : null;
  const inName = /\[(\d+)\]\s*$/.exec(textOf(layer.name) ?? "")?.[1];
  return inName === undefined ? null : { axis: 0, from: Number(inName) };
}

interface ParsedAxes {
  axes: DesignAxis[];
  /** Axis values, from places in the design in axis order. */
  locationOf(values: number[]): Record<string, number>;
}

function parseAxes(font: Dict, masters: Dict[], isVersion3: boolean): ParsedAxes {
  const fontParameters = parameters(font);
  const valuesOf = (master: Dict): number[] =>
    isVersion3 ? listOf(master.axesValues).map((value) => numberOf(value)) : MASTER_AXIS_KEYS.map((key, i) => numberOf(master[key], MASTER_AXIS_DEFAULTS[i]));
  const places = masters.map(valuesOf);
  const declared = isVersion3
    ? dictsOf(font.axes).map(({ name, tag }) => ({ name: textOf(name) ?? "", tag: textOf(tag) ?? "" }))
    : dictsOf(fontParameters.get("Axes")).map(({ Name, Tag }) => ({ name: textOf(Name) ?? "", tag: textOf(Tag) ?? "" }));
  // Without a list, those axes count that some masters differ on
  const usual = [["Weight", "wght"], ["Width", "wdth"], ["Custom", "XXXX"]].map(([name, tag]) => ({ name, tag }));
  const all = declared.length > 0 ? declared : usual;

  const origin = textOf(fontParameters.get("Variable Font Origin"));
  const originIndex = Math.max(0, masters.findIndex((master) => textOf(master.id) === origin));
  const found = all.flatMap(({ name, tag }, i) => {
    const own = places.map((values) => values[i] ?? MASTER_AXIS_DEFAULTS[i] ?? 0);
    let min = own[0];
    let max = own[0];
    for (const v of own) {
      if (v < min) min = v;
      if (v > max) max = v;
    }
    if (min === max) return [];
    const mappings = dictOf(dictOf(fontParameters.get("Axis Mappings"))[tag]);
    const fromMasters = masters.flatMap((master, m): [number, number][] => {
      const place = dictsOf(parameters(master).get("Axis Location")).find((location) => location.Axis === name);
      return place ? [[numberOf(place.Location), own[m]]] : [];
    });
    const pairs = Object.keys(mappings).length > 0 ? Object.entries(mappings).map(([user, design]): [number, number] => [Number(user), numberOf(design)]) : fromMasters;
    const { userValue } = mappedAxis({ tag, name, min: 0, default: 0, max: 1 }, pairs);
    const users = own.map(userValue);
    const range: DesignAxis = { tag: (tag || AXIS_TAGS[name] || "XXXX").slice(0, 4), name: name || tag, min: Math.min(...users), default: users[originIndex], max: Math.max(...users) };
    const axisBounds = dictOf(dictOf(font.userData)["com.artofufuk.ductus.axisBounds"])[range.tag];
    if (Array.isArray(axisBounds) && axisBounds.length >= 2) {
      const bMin = numberOf(axisBounds[0], range.min);
      const bMax = numberOf(axisBounds[1], range.max);
      range.min = Math.min(range.min, bMin);
      range.max = Math.max(range.max, bMax);
    }
    return [{ index: i, ...mappedAxis(range, pairs) }];
  });
  return {
    axes: found.map(({ axis }) => axis),
    locationOf: (values) => Object.fromEntries(found.map(({ axis, index, userValue }) => [axis.tag, values[index] === undefined ? axis.default : userValue(values[index])])),
  };
}

const EXTRA_METRIC_PARAMS: readonly (keyof FontVerticalMetrics)[] = [
  "underlinePosition",
  "underlineThickness",
  "strikeoutSize",
  "strikeoutPosition",
  "subscriptXSize",
  "subscriptYSize",
  "subscriptXOffset",
  "subscriptYOffset",
  "superscriptXSize",
  "superscriptYSize",
  "superscriptXOffset",
  "superscriptYOffset",
];

function parseMetrics(font: Dict, master: Dict, isVersion3: boolean): FontVerticalMetrics {
  const custom = parameters(master);
  const fontCustom = parameters(font);
  const param = (key: string) => custom.get(key) ?? fontCustom.get(key);
  const values = new Map<string, number>();
  if (isVersion3) {
    const stored = listOf(master.metricValues);
    dictsOf(font.metrics).forEach((metric, i) => {
      const type = textOf(metric.type) ?? textOf(metric.name) ?? "";
      if (!values.has(type) && metric.filter === undefined) values.set(type, numberOf(dictOf(stored[i]).pos));
    });
  } else {
    for (const [type, key] of [["ascender", "ascender"], ["cap height", "capHeight"], ["descender", "descender"], ["x-height", "xHeight"], ["italic angle", "italicAngle"]]) {
      if (master[key] !== undefined) values.set(type, numberOf(master[key]));
    }
  }
  const ascender = values.get("ascender") ?? numberOf(param("typoAscender"), 800);
  const descender = values.get("descender") ?? numberOf(param("typoDescender"), -200);
  const lineGap = numberOf(param("typoLineGap"), 0);
  const hasHhea = param("hheaAscender") !== undefined || param("hheaDescender") !== undefined || param("hheaLineGap") !== undefined;
  const hasTypo = param("typoAscender") !== undefined || param("typoDescender") !== undefined || param("typoLineGap") !== undefined;
  const hasWin = param("winAscent") !== undefined || param("winDescent") !== undefined;
  const hheaLine = hasHhea
    ? {
        ascender: numberOf(param("hheaAscender"), ascender),
        descender: numberOf(param("hheaDescender"), descender),
        lineGap: numberOf(param("hheaLineGap"), lineGap),
      }
    : undefined;
  const typoLine = hasTypo
    ? {
        ascender: numberOf(param("typoAscender"), ascender),
        descender: numberOf(param("typoDescender"), descender),
        lineGap: numberOf(param("typoLineGap"), lineGap),
      }
    : undefined;
  const winLine = hasWin
    ? {
        ascent: numberOf(param("winAscent"), Math.max(0, Math.round(ascender))),
        descent: numberOf(param("winDescent"), Math.max(0, Math.abs(Math.round(descender)))),
      }
    : undefined;
  const useTypoRaw = param("Use Typo Metrics");
  const useTypo = useTypoRaw !== undefined ? Boolean(numberOf(useTypoRaw, 0)) : undefined;
  const sameAsBase = (l: { ascender: number; descender: number; lineGap: number }) =>
    l.ascender === ascender && l.descender === descender && l.lineGap === lineGap;
  const lines = {
    ...(hheaLine && !sameAsBase(hheaLine) && { hhea: hheaLine }),
    ...(typoLine && !sameAsBase(typoLine) && { typo: typoLine }),
    // Also where they are those of the font: without them they would follow the tallest letter
    ...(winLine && { win: winLine }),
    ...(useTypo !== undefined && { useTypo }),
  };
  const extraMetrics: Record<string, number> = {};
  for (const field of EXTRA_METRIC_PARAMS) {
    const raw = param(field);
    if (raw !== undefined) {
      const val = numberOf(raw, NaN);
      if (Number.isFinite(val)) extraMetrics[field] = val;
    }
  }
  return {
    unitsPerEm: numberOf(font.unitsPerEm, 1000),
    ascender,
    descender,
    capHeight: values.get("cap height") ?? 700,
    xHeight: values.get("x-height") ?? 500,
    baseline: 0,
    // Glyphs counts clockwise, OpenType the other way
    italicAngle: -(values.get("italic angle") ?? 0) + 0,
    lineGap,
    ...(Object.keys(lines).length > 0 && { lines }),
    ...extraMetrics,
  };
}

/** The anchors of a glyph of components alone, which it has from them: a mark moves on the anchor it sits on. */
function inheritedAnchors(layer: GlyphLayer, anchorsOf: (name: string) => GlyphAnchor[]): GlyphAnchor[] {
  const result = new Map<string, GlyphAnchor>();
  (layer.components ?? []).forEach((component, i) => {
    const { xScale = 1, yScale = 1, xyScale = 0, yxScale = 0, xOffset, yOffset } = component;
    const own = anchorsOf(component.baseGlyph).map(({ name, x, y }) => ({
      name,
      x: Math.round(xScale * x + yxScale * y + xOffset),
      y: Math.round(xyScale * x + yScale * y + yOffset),
    }));
    const attached = new Set(own.filter(({ name }) => name.startsWith("_")).map(({ name }) => name.slice(1)));
    for (const anchor of own) {
      if (i === 0 || attached.has(anchor.name)) result.set(anchor.name, anchor);
    }
  });
  return [...result.values()];
}

function propagateAnchors(glyphs: Record<string, GlyphData>, masterIds: (string | null)[]): void {
  for (const masterId of masterIds) {
    const layerOf = (name: string): GlyphLayer | undefined => (masterId === null ? glyphs[name] : glyphs[name]?.layers?.[masterId]);
    const done = new Map<string, GlyphAnchor[]>();
    const anchorsOf = (name: string, depth = 0): GlyphAnchor[] => {
      const known = done.get(name);
      if (known) return known;
      if (depth > 64) return [];
      const layer = layerOf(name);
      if (!layer) return [];
      done.set(name, layer.anchors); // a glyph that leads back to itself ends here
      if (layer.contours.length > 0 || (layer.components ?? []).length === 0) return layer.anchors;
      const own = new Map([...inheritedAnchors(layer, (child) => anchorsOf(child, depth + 1)), ...layer.anchors].map((anchor) => [anchor.name, anchor]));
      layer.anchors = [...own.values()];
      done.set(name, layer.anchors);
      return layer.anchors;
    };
    for (const name of Object.keys(glyphs)) anchorsOf(name);
  }
}

function parseFeatures(font: Dict): { features: OpenTypeFeatureSpec[]; header: string } {
  const isOff = ({ disabled }: Dict) => numberOf(disabled) !== 0;
  const features = dictsOf(font.features).flatMap((feature): OpenTypeFeatureSpec[] => {
    const tag = textOf(feature.tag) ?? textOf(feature.name);
    const code = (textOf(feature.code) ?? "").trim();
    return tag && code ? [{ tag, title: tag, enabled: !isOff(feature), autoGenerate: false, code }] : [];
  });
  const classes = dictsOf(font.classes)
    .filter((own) => !isOff(own))
    .map((own) => `@${textOf(own.name) ?? "class"} = [${(textOf(own.code) ?? "").trim()}];`);
  const prefixes = dictsOf(font.featurePrefixes)
    .filter((own) => !isOff(own))
    // The two that every font has are written anyway
    .map((own) => (textOf(own.code) ?? "").replace(/languagesystem\s+(DFLT|latn)\s+dflt\s*;/g, "").trim());
  return { features, header: [...prefixes, ...classes].filter(Boolean).join("\n") };
}

/** Reads the text of a .glyphs file. */
export function parseGlyphs(source: string): OpenedFont {
  const font = parseOpenStep(source);
  if (!isDict(font) || (font.fontMaster === undefined && font.glyphs === undefined)) throw new Error("This is not a Glyphs file");
  return readGlyphsFont(font);
}

/** Reads the files of a .glyphspackage, by their path in it. */
export function parseGlyphsPackage(files: ReadonlyMap<string, string>): OpenedFont {
  const info = files.get("fontinfo.plist");
  if (info === undefined) throw new Error("The Glyphs package has no fontinfo.plist");
  const glyphs = [...files].filter(([path]) => /^glyphs\/.*\.glyph$/.test(path)).map(([, text]) => parseOpenStep(text));
  const order = files.has("order.plist") ? listOf(parseOpenStep(files.get("order.plist")!)).map(textOf) : [];
  const rank = new Map(order.map((name, i) => [name, i]));
  const rankOf = (glyph: Value) => rank.get(textOf(dictOf(glyph).glyphname)) ?? order.length;
  return readGlyphsFont({ ...dictOf(parseOpenStep(info)), glyphs: glyphs.sort((a, b) => rankOf(a) - rankOf(b)) });
}

function readGlyphsFont(font: Dict): OpenedFont {
  const warnings: string[] = [];
  const isVersion3 = numberOf(font[".formatVersion"]) >= 3;
  const sources = dictsOf(font.fontMaster);
  const { axes, locationOf } = parseAxes(font, sources, isVersion3);
  const originId = textOf(parameters(font).get("Variable Font Origin"));
  const nameOfMaster = (master: Dict): string => {
    const parts = [master.weight, master.width, master.custom].flatMap((part) => textOf(part) ?? []);
    return textOf(master.name) ?? textOf(parameters(master).get("Master Name")) ?? (parts.join(" ") || "Regular");
  };
  const placeOf = (master: Dict) =>
    isVersion3 ? listOf(master.axesValues).map((value) => numberOf(value)) : MASTER_AXIS_KEYS.map((key, i) => numberOf(master[key], MASTER_AXIS_DEFAULTS[i]));
  const fontStems = dictsOf(font.stems);
  const masters = sources.map((master, i): FontMaster => {
    const masterUserData = dictOf(master.userData);
    const savedHinting = masterUserData["com.artofufuk.ductus.hinting"];
    const metrics = parseMetrics(font, master, isVersion3);
    const savedVhea = dictOf(masterUserData["com.artofufuk.ductus.vhea"]);
    if (Object.keys(savedVhea).length > 0) {
      metrics.lines = {
        ...metrics.lines,
        vhea: {
          ascender: numberOf(savedVhea.ascender, Math.round(metrics.unitsPerEm / 2)),
          descender: numberOf(savedVhea.descender, -Math.round(metrics.unitsPerEm / 2)),
          lineGap: numberOf(savedVhea.lineGap, metrics.lineGap),
        },
      };
    }
    const savedWin = dictOf(masterUserData["com.artofufuk.ductus.winBounds"]);
    if (metrics.lines?.win && (savedWin.top !== undefined || savedWin.bottom !== undefined)) {
      metrics.lines.win = {
        ...metrics.lines.win,
        ...(savedWin.top !== undefined && { top: numberOf(savedWin.top) }),
        ...(savedWin.bottom !== undefined && { bottom: numberOf(savedWin.bottom) }),
      };
    }
    let hinting: FontMaster["hinting"] = isDict(savedHinting) ? (savedHinting as unknown as FontMaster["hinting"]) : undefined;
    if (!hinting) {
      // Read native Glyphs 3 metricValues.over & stems/stemValues, or Glyphs 2 alignmentZones/horizontalStems/verticalStems.
      const zones: { position: number; overshoot: number }[] = [];
      if (isVersion3) {
        for (const mv of dictsOf(master.metricValues)) {
          const over = numberOf(mv.over, 0);
          if (over !== 0) zones.push({ position: numberOf(mv.pos, 0), overshoot: over });
        }
      } else {
        for (const raw of listOf(master.alignmentZones)) {
          const nums = numbersIn(raw);
          if (nums.length >= 2) zones.push({ position: nums[0], overshoot: nums[1] });
        }
      }
      const hStems: number[] = [];
      const vStems: number[] = [];
      if (isVersion3 && fontStems.length > 0) {
        const stemVals = listOf(master.stemValues).map((v) => numberOf(v, 0));
        fontStems.forEach((st, idx) => {
          const val = stemVals[idx];
          if (!val) return;
          if (numberOf(st.horizontal, 0) !== 0) hStems.push(val);
          else vStems.push(val);
        });
      } else if (!isVersion3) {
        for (const v of listOf(master.horizontalStems)) if (numberOf(v, 0)) hStems.push(numberOf(v, 0));
        for (const v of listOf(master.verticalStems)) if (numberOf(v, 0)) vStems.push(numberOf(v, 0));
      }
      if (zones.length > 0 || hStems.length > 0 || vStems.length > 0) {
        hinting = {
          ...(zones.length > 0 && { zones }),
          ...(hStems.length > 0 && { horizontalStems: hStems }),
          ...(vStems.length > 0 && { verticalStems: vStems }),
        };
      }
    }
    return {
      id: textOf(master.id) ?? `master-${i + 1}`,
      name: nameOfMaster(master),
      location: locationOf(placeOf(master)),
      metrics,
      ...(hinting && { hinting }),
    };
  });
  if (masters.length === 0) throw new Error("The Glyphs file has no masters");
  const base = masters.find(({ id }) => id === originId) ?? masters[0];
  const baseSource = sources[masters.indexOf(base)];

  // Glyphs, with intermediate layers as masters that only some glyphs have
  const between = new Map<string, FontMaster>();
  const skipped = new Set<string>();
  const glyphs: Record<string, GlyphData> = {};
  /** Where the axes of smart parts begin and end, by the name of the extreme. */
  const smartRanges = new Map<string, [bottom: number, top: number]>();
  const leftClass: Record<string, string[]> = {};
  const rightClass: Record<string, string[]> = {};
  const runsBackwards = new Set<string>();
  const named = Object.fromEntries(
    dictsOf(font.glyphs).map((source) => {
      const [unicode = null, ...unicodes] = parseUnicodes(source.unicode, !isVersion3);
      return [textOf(source.glyphname) ?? "", { name: textOf(source.glyphname) ?? "", unicode, unicodes } as GlyphData];
    })
  );
  for (const name of rightToLeftGlyphs({ glyphs: named, features: [] })) runsBackwards.add(name);
  for (const source of dictsOf(font.glyphs)) {
    const name = textOf(source.glyphname);
    if (!name) continue;
    const layers: Record<string, GlyphLayer> = {};
    const alternates: Record<string, Record<string, GlyphLayer>> = {};
    const extremes: typeof alternates = {};
    for (const layer of dictsOf(source.layers)) {
      const id = textOf(layer.layerId) ?? "";
      if (dictsOf(layer.hints).some((hint) => /Corner|Cap|Segment|Brush/.test(textOf(hint.type) ?? ""))) skipped.add("corner and cap components");
      if (masters.some((master) => master.id === id)) {
        if (numberOf(dictOf(layer.userData)["com.artofufuk.ductus.missing"]) !== 0) continue;
        layers[id] = parseLayer(layer, masters.find((master) => master.id === id)!.metrics);
        continue;
      }
      // An extreme of a smart part, with the other axes at their beginning
      const selection = Object.entries(dictOf(layer.partSelection)).filter(([, side]) => numberOf(side) === 2);
      const master = textOf(layer.associatedMasterId) ?? "";
      if (dictsOf(source.partsSettings).length > 0 && selection.length > 0) {
        if (selection.length > 1 || !name.startsWith("_")) skipped.add("smart parts with corners, or whose name does not begin with _");
        else if (masters.some((own) => own.id === master)) (extremes[`${name}.${selection[0][0].replace(/[^A-Za-z0-9-]/g, "")}`] ??= {})[master] ??= parseLayer(layer, masters.find((own) => own.id === master)!.metrics);
        continue;
      }
      const place = braceLocation(layer);
      if (place && axes.length > 0) {
        const location = locationOf(place);
        const key = `{${place.join(", ")}}`;
        const known = masters.find((master) => axes.every(({ tag }) => master.location[tag] === location[tag])) ?? between.get(key);
        const master = known ?? { id: `layer-${place.join("-")}`, name: key, location, metrics: base.metrics };
        if (!known) between.set(key, master);
        layers[master.id] ??= parseLayer(layer, base.metrics);
        continue;
      }
      const alternate = alternateFrom(layer);
      // From a place on an axis upwards the glyph looks different, which is a glyph of its own here
      const changed = alternate && placeOf(baseSource).map((value, i) => (i === alternate.axis ? alternate.from : value));
      const moved = changed ? locationOf(changed) : base.location;
      const tag = Object.keys(moved).find((own) => moved[own] !== base.location[own]);
      if (tag) {
        if (masters.some((own) => own.id === master)) (alternates[`${name}.${tag}${Math.round(moved[tag])}`] ??= {})[master] = parseLayer(layer, masters.find((own) => own.id === master)!.metrics);
      } else if (listOf(dictOf(layer.attr).axisRules).length > 0 || /\[[^\]]+\]/.test(textOf(layer.name) ?? "")) skipped.add("alternate layers ([...]) that end somewhere or are about two axes");
      else if (dictOf(layer.attr).color !== undefined || dictOf(layer.attr).colorPalette !== undefined || /^Color \d|^svg$|^iColor/i.test(textOf(layer.name) ?? "")) skipped.add("color layers");
    }
    const { [base.id]: own = { advanceWidth: 600, contours: [], anchors: [], components: [] }, ...others } = layers;
    const [unicode = null, ...unicodes] = parseUnicodes(source.unicode, !isVersion3);
    const text = (...keys: string[]) => keys.map((key) => textOf(source[key])).find((value) => value !== undefined && value !== "");
    const [leftKey, rightKey, widthKey, note] = [text("metricLeft", "leftMetricsKey"), text("metricRight", "rightMetricsKey"), text("metricWidth", "widthMetricsKey"), text("note")];
    const ownData = dictOf(source.userData);
    const [rawCat, rawSubCat] = [text("category"), text("subCategory")];
    const category =
      rawCat === "Mark" && rawSubCat === "Nonspacing"
        ? ("mark" as const)
        : rawSubCat === "Ligature"
          ? ("ligature" as const)
          : rawCat === "Component" || rawSubCat === "Component"
            ? ("component" as const)
            : rawCat && rawCat !== "Mark" && unicode !== null && /\p{Mn}/u.test(String.fromCodePoint(unicode))
              ? ("base" as const)
              : CATEGORIES.find((own) => own === textOf(ownData["com.artofufuk.ductus.category"]));
    const savedStatus = textOf(ownData["com.artofufuk.ductus.status"]);
    const nudges = dictsOf(ownData["com.artofufuk.ductus.nudges"]).flatMap(({ size, at, by }): HintNudge[] => {
      const own = [size, at, by].map((value) => numberOf(value, NaN));
      return own.every(Number.isFinite) ? [{ size: own[0], at: own[1], by: own[2] }] : [];
    });
    glyphs[name] = {
      name,
      unicode,
      ...(unicodes.length > 0 && { unicodes }),
      ...(unicode !== null && { character: String.fromCodePoint(unicode) }),
      status: savedStatus === "approved" || savedStatus === "review" ? savedStatus : "draft",
      ...own,
      components: own.components ?? [],
      ...(leftKey && { leftMetricsKey: metricsKey(leftKey) }),
      ...(rightKey && { rightMetricsKey: metricsKey(rightKey) }),
      ...(widthKey && { widthMetricsKey: metricsKey(widthKey) }),
      ...(numberOf(source.export, 1) === 0 && { export: false }),
      ...(category !== undefined && { category }),
      ...(nudges.length > 0 && { nudges }),
      ...(source.color !== undefined && Number.isFinite(numberOf(source.color, NaN)) && { label: numberOf(source.color) }),
      ...(note && { note }),
      ...(Object.keys(others).length > 0 && { layers: others }),
    };
    for (const setting of dictsOf(source.partsSettings)) {
      const axis = (textOf(setting.name) ?? "").replace(/[^A-Za-z0-9-]/g, "");
      smartRanges.set(`${name}.${axis}`, [numberOf(setting.bottomValue, 0), numberOf(setting.topValue, 100)]);
    }
    for (const [extreme, { [base.id]: drawn, ...own }] of Object.entries(extremes)) {
      if (drawn) glyphs[extreme] = { name: extreme, unicode: null, status: "draft", export: false, ...drawn, components: drawn.components ?? [], ...(Object.keys(own).length > 0 && { layers: own }) };
    }
    for (const [alternate, own] of Object.entries(alternates)) {
      const { [base.id]: drawn, ...others } = own;
      // A master without an alternate layer keeps its own drawing
      const { advanceWidth, contours, anchors, components, layers } = glyphs[name];
      const missing = Object.fromEntries(Object.entries(layers ?? {}).filter(([id]) => !own[id]));
      glyphs[alternate] = { name: alternate, unicode: null, status: "draft", ...(drawn ?? { advanceWidth, contours, anchors }), components: (drawn ? drawn.components : components) ?? [], layers: { ...missing, ...others } };
    }
    // The right side of a letter is what stands first in a pair, or its left side from right to left
    const sides = [text("kernRight", "rightKerningGroup"), text("kernLeft", "leftKerningGroup")];
    const [first, second] = runsBackwards.has(name) ? sides.reverse() : sides;
    if (first) (leftClass[`@MMK_L_${first}`] ??= []).push(name);
    if (second) (rightClass[`@MMK_R_${second}`] ??= []).push(name);
  }
  // Settings are in the units of their axis until all parts are known
  for (const glyph of Object.values(glyphs)) {
    for (const { components } of [glyph, ...Object.values(glyph.layers ?? {})]) {
      for (const component of components ?? []) {
        if (!component.smart) continue;
        const settings = Object.entries(component.smart).flatMap(([axis, value]) => {
          const [bottom, top] = smartRanges.get(`${component.baseGlyph}.${axis}`) ?? [0, 0];
          return top !== bottom && glyphs[`${component.baseGlyph}.${axis}`] ? [[axis, (value - bottom) / (top - bottom)] as const] : [];
        });
        if (settings.length > 0) component.smart = Object.fromEntries(settings);
        else delete component.smart;
      }
    }
  }
  const allMasters = [...masters, ...between.values()];
  propagateAnchors(glyphs, allMasters.map(({ id }) => (id === base.id ? null : id)));

  const kerningByMaster = dictOf(font.kerningLTR ?? font.kerning);
  const pairsIn = (source: Dict, nameOf: (side: string) => string) =>
    Object.entries(source).flatMap(([left, rights]) =>
      Object.entries(dictOf(rights)).flatMap(([right, value]): KerningPair[] => {
        if (typeof value === "object") return [];
        const isException = !left.startsWith("@") || !right.startsWith("@");
        const num = numberOf(value);
        if (num === 0 && !isException) return [];
        return [{ left: nameOf(left), right: nameOf(right), value: num, exception: isException }];
      })
    );
  // From right to left the first letter of a pair meets the second with its left side, whose class it is named by
  const flipped = (side: string) => side.replace(/^@MMK_([LR])_/, (_, own: string) => `@MMK_${own === "L" ? "R" : "L"}_`);
  const pairsOf = (id: string) => [
    ...pairsIn(dictOf(kerningByMaster[id]), (side) => side),
    ...pairsIn(dictOf(dictOf(font.kerningRTL)[id]), flipped),
  ];
  const kerning = pairsOf(base.id);
  const vertByMaster = dictOf(font.kerningVertical);
  const vertPairsOf = (id: string) => pairsIn(dictOf(vertByMaster[id]), (side) => side);
  const verticalKerning = vertPairsOf(base.id);
  if (masters.some(({ id }) => JSON.stringify(vertPairsOf(id)) !== JSON.stringify(verticalKerning))) {
    for (const master of masters) if (master !== base) master.verticalKerning = vertPairsOf(master.id);
  }
  // Where one master differs, one that does not has to say so, or it would lie between them
  if (masters.some(({ id }) => JSON.stringify(pairsOf(id)) !== JSON.stringify(kerning))) {
    for (const master of masters) if (master !== base) master.kerning = pairsOf(master.id);
  }
  for (const what of skipped) warnings.push(`Not read: ${what}`);

  const instances = dictsOf(font.instances)
    .filter((instance) => numberOf(instance.exports ?? instance.active, 1) !== 0 && (textOf(instance.type) ?? "single") === "single")
    .map((instance): FontInstance => {
      const values = isVersion3 ? listOf(instance.axesValues).map((value) => numberOf(value)) : INSTANCE_AXIS_KEYS.map((key, i) => numberOf(instance[key], MASTER_AXIS_DEFAULTS[i]));
      const postscriptName = property(instance, "postscriptFontName") ?? textOf(parameters(instance).get("postscriptFontName"));
      return { name: textOf(instance.name) ?? "Regular", ...(postscriptName && { postscriptName }), location: locationOf(values) };
    });
  const { features, header } = parseFeatures(font);
  const fontParameters = parameters(font);
  const fontUserData = dictOf(font.userData);
  const disabledFeatures = listOf(fontUserData["com.artofufuk.ductus.disabledFeatures"]).flatMap((v) => textOf(v) ?? []);
  for (const tag of disabledFeatures) {
    if (!features.some((f) => f.tag === tag)) {
      features.push({ tag, title: tag, enabled: false, autoGenerate: true, code: "" });
    }
  }
  const panoseRaw = fontParameters.get("panose");
  const panose = Array.isArray(panoseRaw) ? panoseRaw.map((v) => numberOf(v)) : undefined;
  const fsTypeRaw = fontParameters.get("fsType");
  const embedding = fsTypeRaw !== undefined
    ? Array.isArray(fsTypeRaw)
      ? fsTypeRaw.reduce<number>((mask, bit) => mask | (1 << numberOf(bit)), 0)
      : numberOf(fsTypeRaw)
    : undefined;
  const weightClassRaw = fontUserData["com.artofufuk.ductus.weightClass"];
  const widthClassRaw = fontUserData["com.artofufuk.ductus.widthClass"];
  const fontNote = textOf(font.note);
  const verticalClasses = dictOf(fontUserData["com.artofufuk.ductus.verticalKerningClasses"]);
  const membersOf = (side: "left" | "right") => Object.fromEntries(Object.entries(dictOf(verticalClasses[side])).map(([name, members]) => [name, listOf(members).flatMap((member) => textOf(member) ?? [])]));
  const familyName = textOf(font.familyName) ?? property(font, "familyNames") ?? "Untitled";
  const info = Object.fromEntries(
    INFO.flatMap(([field, key, old]) => {
      const value = property(font, key) ?? textOf(font[old]) ?? textOf(fontParameters.get(old));
      return value ? [[field, value]] : [];
    })
  ) as Partial<FontProject>;
  const uvsParam = listOf(fontParameters.get("Unicode Variation Sequences"));
  const variationSequences: VariationSequence[] = uvsParam.flatMap((item): VariationSequence[] => {
    const parts = (textOf(item) ?? "").trim().split(/\s+/);
    if (parts.length < 2) return [];
    const base = parseInt(parts[0], 16);
    const selector = parseInt(parts[1], 16);
    if (!Number.isInteger(base) || !Number.isInteger(selector) || base < 0 || selector < 0) return [];
    return [parts[2] ? { base, selector, glyph: parts[2] } : { base, selector }];
  });
  const order = listOf(fontParameters.get("glyphOrder")).flatMap((name) => textOf(name) ?? []);
  const familyClassRaw = fontParameters.get("openTypeOS2FamilyClass");
  const familyClassList = Array.isArray(familyClassRaw) ? familyClassRaw.map((v) => numberOf(v, NaN)) : null;
  const familyClass =
    familyClassList && familyClassList.length === 2 && familyClassList.every(Number.isFinite)
      ? ((familyClassList[0] & 0xff) << 8) | (familyClassList[1] & 0xff)
      : undefined;
  const parseBitList = (name: string): number[] | undefined => {
    const raw = fontParameters.get(name);
    if (!Array.isArray(raw)) return undefined;
    const bits = raw.map((v) => numberOf(v, NaN)).filter((n) => Number.isInteger(n) && n >= 0);
    return bits.length > 0 ? bits : undefined;
  };
  const unicodeRanges = parseBitList("unicodeRanges");
  const codePages = parseBitList("codePageRanges") ?? [];
  const codePageBits = [...new Set([...codePages.flatMap((page) => CODE_PAGE_BITS[page] ?? []), ...listOf(fontUserData["com.artofufuk.ductus.codePageBits"]).map((bit) => numberOf(bit, -1)).filter((bit) => bit >= 0 && bit < 64)])].sort((a, b) => a - b);
  const codePageRanges = codePageBits.length > 0 ? codePageBits : undefined;
  const localizedNames = [
    ...localizedProperties(font),
    ...dictsOf(fontUserData["com.artofufuk.ductus.localizedNames"]).flatMap((own) => {
      const [nameID, language, value] = [numberOf(own.nameID, NaN), textOf(own.language), textOf(own.value)];
      return Number.isInteger(nameID) && language && value ? [{ nameID, language, value }] : [];
    }),
  ];
  const namesOf = (value: Value | undefined) => Object.fromEntries(Object.entries(dictOf(value)).flatMap(([language, name]) => (textOf(name) ? [[language, textOf(name)!]] : [])));
  for (const axis of axes) {
    const names = namesOf(dictOf(fontUserData["com.artofufuk.ductus.axisNames"])[axis.tag]);
    if (Object.keys(names).length > 0) axis.localizedNames = names;
  }
  for (const { name, names } of dictsOf(fontUserData["com.artofufuk.ductus.styleNames"])) {
    const instance = instances.find((own) => own.name === textOf(name));
    if (instance && Object.keys(namesOf(names)).length > 0) instance.localizedNames = namesOf(names);
  }
  const plain = (text: string) => text.replace(/[^A-Za-z0-9]/g, "");
  const project: FontProject = {
    schemaVersion: "1.0",
    id: `${familyName}-${base.name}`.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
    familyName,
    styleName: base.name,
    postscriptName: `${plain(familyName)}-${plain(base.name)}`,
    versionMajor: numberOf(font.versionMajor, 1),
    versionMinor: numberOf(font.versionMinor, 0),
    ...info,
    ...(localizedNames.length > 0 && { localizedNames }),
    ...(panose && panose.length === 10 && { panose }),
    ...(familyClass !== undefined && familyClass !== 0 && { familyClass }),
    ...(unicodeRanges && { unicodeRanges }),
    ...(codePageRanges && { codePageRanges }),
    ...(embedding !== undefined && { embedding }),
    ...(weightClassRaw !== undefined && { weightClass: numberOf(weightClassRaw) }),
    ...(widthClassRaw !== undefined && { widthClass: numberOf(widthClassRaw) }),
    ...(fontNote && { note: fontNote }),
    ...((numberOf(fontUserData["com.artofufuk.ductus.verticalText"]) !== 0 || Object.values(glyphs).some((glyph) => glyph.advanceHeight !== undefined || glyph.verticalOrigin !== undefined)) && { verticalText: true }),
    ...(instances.length > 0 && axes.length > 0 && { instances }),
    glyphOrder: order.length > 0 ? order : Object.keys(glyphs),
    metrics: base.metrics,
    axes,
    masters: allMasters,
    activeMasterId: base.id,
    glyphs,
    kerning,
    kerningClasses: { left: leftClass, right: rightClass },
    ...(verticalKerning.length > 0 && { verticalKerning }),
    ...(Object.keys(verticalClasses).length > 0 && { verticalKerningClasses: { left: membersOf("left"), right: membersOf("right") } }),
    ...(variationSequences.length > 0 && { variationSequences }),
    features,
    ...(header && { rawFeaHeader: header }),
  };
  return { project: asOpened(project), warnings };
}

/** `H` alone means the same side of H, which a project writes as `=H`. */
const metricsKey = (key: string) => (key.startsWith("=") ? key : `=${key}`);
