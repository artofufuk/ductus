/** Axes, masters and styles of a family: Thin to Black, Condensed to Expanded, upright and italic. */
import { styleFlags, verticalFields } from "@ductus/compiler";
import type { DesignAxis, FontInstance, FontMaster, FontProject, FontVerticalMetrics, GlyphData, GlyphLayer } from "@ductus/shared";
import { contoursBounds, roundContours, transformContours } from "../outline/contour.js";
import { growContours, keepHeights, slantContours } from "../outline/restyle.js";
import { countStrokes, measureStems } from "../stems.js";
import { instantiateProject, interpolateGlyph } from "./instance.js";
import { postscriptNameOf } from "../postscript-name.js";
import { defaultLayer, defaultMasterId, masterLayer } from "./masters.js";

type Location = Record<string, number>;

export const WEIGHTS: readonly { value: number; name: string }[] = [
  { value: 100, name: "Thin" },
  { value: 200, name: "ExtraLight" },
  { value: 300, name: "Light" },
  { value: 400, name: "Regular" },
  { value: 500, name: "Medium" },
  { value: 600, name: "SemiBold" },
  { value: 700, name: "Bold" },
  { value: 800, name: "ExtraBold" },
  { value: 900, name: "Black" },
];

/** In percent of the normal width, in the order of usWidthClass. */
export const WIDTHS: readonly { value: number; name: string }[] = [
  { value: 50, name: "UltraCondensed" },
  { value: 62.5, name: "ExtraCondensed" },
  { value: 75, name: "Condensed" },
  { value: 87.5, name: "SemiCondensed" },
  { value: 100, name: "Normal" },
  { value: 112.5, name: "SemiExpanded" },
  { value: 125, name: "Expanded" },
  { value: 150, name: "ExtraExpanded" },
  { value: 200, name: "UltraExpanded" },
];

/** How far an italic leans unless said otherwise, in degrees. */
export const ITALIC_ANGLE = 12;

/** Axes as they are registered. The slant is negative to the right, as in the font. */
export const STANDARD_AXES: readonly DesignAxis[] = [
  { tag: "wght", name: "Weight", min: 100, default: 400, max: 900 },
  { tag: "wdth", name: "Width", min: 75, default: 100, max: 125 },
  { tag: "slnt", name: "Slant", min: -ITALIC_ANGLE, default: 0, max: 0 },
  { tag: "ital", name: "Italic", min: 0, default: 0, max: 1 },
  { tag: "opsz", name: "Optical Size", min: 8, default: 14, max: 144 },
];

/** Stem widths of common families by weight, with Regular as 1. */
const STEMS: readonly [weight: number, stem: number][] = [[1, 0.2], [100, 0.28], [200, 0.48], [300, 0.72], [400, 1], [500, 1.2], [600, 1.45], [700, 1.72], [800, 2], [900, 2.3], [1000, 2.6]];

function stemAt(weight: number): number {
  const found = STEMS.findIndex(([at]) => at >= weight);
  const i = found < 0 ? STEMS.length - 1 : Math.max(1, found);
  const [[from, thin], [to, thick]] = [STEMS[i - 1], STEMS[i]];
  return thin + ((Math.max(1, Math.min(1000, weight)) - from) / (to - from)) * (thick - thin);
}

const nearest = (list: readonly { value: number; name: string }[], value: number) =>
  list.reduce((best, own) => (Math.abs(own.value - value) < Math.abs(best.value - value) ? own : best));

/** The usual name of a place in the design space, such as "Condensed Bold Italic". */
export function styleNameAt(location: Location): string {
  const { wght = 400, wdth = 100, slnt = 0, ital = 0 } = location;
  const weight = nearest(WEIGHTS, wght).name;
  const width = nearest(WIDTHS, wdth).name;
  const isItalic = ital >= 0.5 || slnt < 0;
  const parts = [width !== "Normal" && width, weight !== "Regular" && weight, isItalic && "Italic"].filter(Boolean);
  return parts.join(" ") || "Regular";
}

export const widthClassAt = (width: number): number => WIDTHS.indexOf(nearest(WIDTHS, width)) + 1;

/** The place of the default master before the project had the axis. */
function placeOf(project: FontProject, tag: string): number {
  if (tag === "wght") return styleFlags(project).weightClass;
  if (tag === "wdth") return WIDTHS[styleFlags(project).widthClass - 1].value;
  return STANDARD_AXES.find((axis) => axis.tag === tag)?.default ?? 0;
}

/** Adds an axis where the font has none, with all masters and styles at its default. */
export function addAxis(project: FontProject, tag: string): FontProject {
  if (project.axes.some((axis) => axis.tag === tag)) return project;
  const at = placeOf(project, tag);
  const standard = STANDARD_AXES.find((axis) => axis.tag === tag) ?? { tag, name: tag, min: at, default: at, max: at + 100 };
  const axis = { ...standard, min: Math.min(standard.min, at), default: at, max: Math.max(standard.max, at) };
  const placed = <Item extends { location: Location }>(item: Item): Item => ({ ...item, location: { ...item.location, [tag]: item.location[tag] ?? at } });
  return { ...project, axes: [...project.axes, axis], masters: project.masters.map(placed), instances: project.instances?.map(placed) };
}

/** Takes an axis away, with the masters and styles that only it leads to. */
export function removeAxis(project: FontProject, tag: string): FontProject {
  const axis = project.axes.find((own) => own.tag === tag);
  if (!axis) return project;
  const isAtDefault = ({ location }: { location: Location }) => (location[tag] ?? axis.default) === axis.default;
  const without = <Item extends { location: Location }>(item: Item): Item => {
    const { [tag]: _gone, ...location } = item.location;
    return { ...item, location };
  };
  const kept = project.masters.filter((master) => !isAtDefault(master)).reduce((own, { id }) => removeMaster(own, id), project);
  return {
    ...kept,
    axes: kept.axes.filter((own) => own !== axis),
    masters: kept.masters.map(without),
    instances: kept.instances?.filter(isAtDefault).map(without),
  };
}

/**
 * Changes the ends, the default or the name of an axis. The ends include every
 * master. A new default takes along the masters and styles that are at the old
 * one, as it only says what that place is called.
 */
export function setAxis(project: FontProject, tag: string, change: Partial<Pick<DesignAxis, "min" | "default" | "max" | "name">>): FontProject {
  const axis = project.axes.find((own) => own.tag === tag);
  if (!axis) return project;
  const at = change.default ?? axis.default;
  const moved = <Item extends { location: Location }>(item: Item): Item =>
    (item.location[tag] ?? axis.default) === axis.default ? { ...item, location: { ...item.location, [tag]: at } } : item;
  const masters = project.masters.map(moved);
  const places = [at, ...masters.map(({ location }) => location[tag] ?? at)];
  const next = { ...axis, ...change, default: at, min: Math.min(change.min ?? axis.min, ...places), max: Math.max(change.max ?? axis.max, ...places) };
  const within = (instance: FontInstance): FontInstance => {
    const value = moved(instance).location[tag] ?? at;
    return { ...instance, location: { ...instance.location, [tag]: Math.max(next.min, Math.min(next.max, value)) } };
  };
  return { ...project, axes: project.axes.map((own) => (own === axis ? next : own)), masters, instances: project.instances?.map(within) };
}

/** The usual width of the upright strokes of a master, or null when too little is drawn. */
export function masterStem(project: FontProject, masterId = defaultMasterId(project)): number | null {
  const stemOf = (name: string) => measureStems(masterLayer(project, name, masterId)?.contours ?? []).vertical;
  const typical = (names: string[]) => {
    const stems = names.map(stemOf).filter((stem): stem is number => stem !== null).sort((a, b) => a - b);
    return stems.length > 0 ? stems[Math.floor(stems.length / 2)] : null;
  };
  return typical(["H", "I", "E", "T", "L", "n", "i", "l", "h", "m"].filter((name) => project.glyphs[name])) ?? typical(Object.keys(project.glyphs).slice(0, 60));
}

export interface StyleChange {
  /** By how many units every upright stroke becomes thicker, or thinner when negative. */
  stem?: number | undefined;
  /** The new width in relation to the old one. */
  width?: number | undefined;
  /** By how many degrees more the letters lean to the right. */
  slant?: number | undefined;
}

/** Level strokes change less than upright ones. */
const LEVEL = 0.65;
/** Bolder letters stand closer: they get this share of their growth as space. */
const SPACE = 0.75;
/** Bolder letters become wider by this share of what their strokes take from the space within. */
const WIDENING = 0.45;
/** The most that strokes may fill of the width and the height of a letter. */
const FULLEST = { wide: 0.8, high: 0.64 };

/** A layer in another weight, width or slope. Its points stay, so it fits the one it came from. */
export function restyleLayer(layer: GlyphLayer, metrics: FontVerticalMetrics, stem: number | null, { stem: growth = 0, width = 1, slant = 0 }: StyleChange): GlyphLayer {
  const { vertical, horizontal } = measureStems(layer.contours);
  let { contours, anchors, components = [], advanceWidth } = layer;
  const scaleX = (factor: number) => {
    contours = transformContours(contours, [factor, 0, 0, 1, 0, 0]);
    anchors = anchors.map((anchor) => ({ ...anchor, x: anchor.x * factor }));
    components = components.map((component) => ({ ...component, xOffset: component.xOffset * factor }));
    advanceWidth *= factor;
  };
  if (width !== 1) scaleX(width);
  // Narrower letters keep most of the thickness of their strokes
  const kept = stem === null ? 0 : stem * (Math.pow(width, 0.3) - width);
  const grow = (total: number, level: number) => {
    if (total === 0 || contours.length === 0) return;
    // A stroke does not vanish, however light the letter becomes
    const least = (thickness: number | null) => -0.42 * (thickness ?? stem ?? 0);
    let side = Math.max(least(vertical === null ? null : vertical * width), total / 2);
    let rise = Math.max(least(horizontal), side * level);
    const box = contoursBounds(contours);
    if (side > 0 && box) {
      const strokes = countStrokes(contours);
      if (strokes.vertical > 1) scaleX(1 + (WIDENING * 2 * side * (strokes.vertical - 1)) / Math.max(1, box.xMax - box.xMin));
      // Nor does the space within it, however bold
      const wide = contoursBounds(contours) ?? box;
      const room = (size: number, count: number, thickness: number | null, fullest: number) =>
        count > 1 && thickness !== null ? Math.max(0, ((fullest * size) / count - thickness) / 2) : Infinity;
      side = Math.min(side, room(wide.xMax - wide.xMin, strokes.vertical, vertical, FULLEST.wide));
      rise = Math.min(rise, room(box.yMax - box.yMin, strokes.horizontal, horizontal, FULLEST.high));
    }
    contours = keepHeights(growContours(contours, side, rise), contours);
    contours = transformContours(contours, [1, 0, 0, 1, side * SPACE, 0]);
    anchors = anchors.map((anchor) => ({ ...anchor, x: anchor.x + side * SPACE }));
    advanceWidth += 2 * side * SPACE;
  };
  grow(kept, 0);
  grow(growth, LEVEL);
  if (slant !== 0) {
    const slope = Math.tan((slant * Math.PI) / 180);
    const about = (metrics.xHeight || metrics.unitsPerEm / 2) / 2;
    contours = slantContours(contours, slant, about);
    anchors = anchors.map((anchor) => ({ ...anchor, x: anchor.x + (anchor.y - about) * slope }));
    components = components.map((component) => ({ ...component, xOffset: component.xOffset + component.yOffset * slope }));
  }
  const round = (value: number) => Math.round(value) + 0;
  return {
    advanceWidth: Math.max(0, round(advanceWidth)),
    ...verticalFields(layer),
    contours: roundContours(contours),
    anchors: anchors.map((anchor) => ({ ...anchor, x: round(anchor.x), y: round(anchor.y) })),
    components: components.map((component) => ({ ...component, xOffset: round(component.xOffset), yOffset: round(component.yOffset) })),
  };
}

const withLayerOf = (glyph: GlyphData, masterId: string, isDefault: boolean, layer: GlyphLayer): GlyphData =>
  isDefault ? { ...glyph, ...layer, components: layer.components ?? [] } : { ...glyph, layers: { ...glyph.layers, [masterId]: layer } };

/** Changes the weight, width or slope of letters that are drawn: all of a master, or those named. */
export function restyleMaster(project: FontProject, masterId: string, change: StyleChange, glyphNames = Object.keys(project.glyphs)): FontProject {
  const isDefault = masterId === defaultMasterId(project);
  const { metrics } = project.masters.find(({ id }) => id === masterId) ?? project;
  const stem = masterStem(project, masterId);
  const glyphs = { ...project.glyphs };
  for (const name of glyphNames) {
    const layer = masterLayer(project, name, masterId);
    if (layer && (layer.contours.length > 0 || (layer.components?.length ?? 0) > 0)) glyphs[name] = withLayerOf(glyphs[name], masterId, isDefault, restyleLayer(layer, metrics, stem, change));
  }
  return { ...project, glyphs };
}

/** What makes one place of another. */
function changeBetween(from: Location, to: Location, stem: number | null, angles: [from: number, to: number]): StyleChange {
  const [fromWeight, toWeight] = [from.wght ?? 400, to.wght ?? 400];
  return {
    stem: stem === null || fromWeight === toWeight ? 0 : stem * (stemAt(toWeight) / stemAt(fromWeight) - 1),
    width: (to.wdth ?? 100) / (from.wdth ?? 100),
    slant: angles[0] - angles[1],
  };
}

/** Makes letters for one master from those of another. */
function drafter(project: FontProject, from: FontMaster, to: FontMaster): (layer: GlyphLayer) => GlyphLayer {
  const stem = masterStem(project, from.id);
  const change = changeBetween(from.location, to.location, stem, [from.metrics.italicAngle, to.metrics.italicAngle]);
  return (layer) => restyleLayer(layer, to.metrics, stem, change);
}

const hasDrawing = (layer: GlyphLayer | null): layer is GlyphLayer => layer !== null && (layer.contours.length > 0 || (layer.components?.length ?? 0) > 0);

/** Letters that some other master has and this one has not. */
export function undrawnGlyphs(project: FontProject, masterId: string): string[] {
  return Object.keys(project.glyphs).filter(
    (name) => !hasDrawing(masterLayer(project, name, masterId)) && project.masters.some(({ id }) => hasDrawing(masterLayer(project, name, id)))
  );
}

/** Drafts letters of a master from the default one, or from another that has them. */
export function draftGlyphs(project: FontProject, masterId: string, glyphNames = undrawnGlyphs(project, masterId)): FontProject {
  const target = project.masters.find(({ id }) => id === masterId);
  if (!target || glyphNames.length === 0) return project;
  const defaultId = defaultMasterId(project);
  const others = [...project.masters].filter((master) => master !== target).sort((a, b) => Number(b.id === defaultId) - Number(a.id === defaultId));
  const drafters = new Map(others.map((master) => [master.id, drafter(project, master, target)]));
  const glyphs = { ...project.glyphs };
  for (const name of glyphNames) {
    const source = others.find(({ id }) => hasDrawing(masterLayer(project, name, id)));
    if (source) glyphs[name] = withLayerOf(glyphs[name], masterId, masterId === defaultId, drafters.get(source.id)!(masterLayer(project, name, source.id)!));
  }
  return { ...project, glyphs };
}

/** A name, an ID or a layer name that no other master has. */
function freeName(taken: ReadonlySet<string>, wanted: string, before = " "): string {
  let name = wanted;
  for (let n = 2; taken.has(name); n++) name = `${wanted}${before}${n}`;
  return name;
}

export interface NewMaster {
  /** Values of the axes; those left out are at the default. An axis that the font does not have is added. */
  location: Location;
  name?: string | undefined;
  /** The master that the letters are made from, or the default one. Between masters the letters are what lies between them. */
  from?: string | undefined;
  /** Take the letters of `from` as they are. */
  isCopy?: boolean | undefined;
}

/** Adds a master with a draft of every letter, and returns its id. */
export function addMaster(project: FontProject, { location, name, from = defaultMasterId(project), isCopy = false }: NewMaster): { project: FontProject; masterId: string } {
  const tags = Object.keys(location);
  let next = tags.reduce(addAxis, project);
  // An axis goes as far as there are masters: beyond them nothing would change
  const isNew = (tag: string) => !project.axes.some((axis) => axis.tag === tag);
  next = { ...next, axes: next.axes.map((axis) => (isNew(axis.tag) ? { ...axis, min: axis.default, max: axis.default } : axis)) };
  const place = Object.fromEntries(next.axes.map((axis) => [axis.tag, location[axis.tag] ?? axis.default]));
  const isTaken = next.masters.some((master) => next.axes.every((axis) => (master.location[axis.tag] ?? axis.default) === place[axis.tag]));
  if (isTaken) throw new Error(`The font has a master at ${styleNameAt(place)} already. Choose another weight, width or angle.`);
  const isBetween = !isCopy && next.masters.length > 1 && next.axes.every(({ tag }) => {
    const values = next.masters.map((master) => master.location[tag]);
    return place[tag] >= Math.min(...values) && place[tag] <= Math.max(...values);
  });
  for (const axis of next.axes) next = setAxis(next, axis.tag, { min: Math.min(axis.min, place[axis.tag]), max: Math.max(axis.max, place[axis.tag]) });

  const source = next.masters.find(({ id }) => id === from) ?? next.masters[0];
  const own = freeName(new Set(next.masters.map((master) => master.name)), name?.trim() || styleNameAt(place));
  const plain = own.replace(/[^A-Za-z0-9]+/g, "") || "Master";
  const id = freeName(new Set(next.masters.map((master) => master.id)), plain.toLowerCase(), "-");
  const layerName = freeName(new Set(next.masters.map((master) => master.illustratorLayerName ?? "")), `Master_${plain}`, "_");
  const italicAngle = place.slnt !== undefined && place.slnt !== 0 ? place.slnt : place.ital ? source.metrics.italicAngle || -ITALIC_ANGLE : 0;
  const metrics = { ...(isBetween ? instantiateProject({ ...next, glyphs: {} }, place).metrics : source.metrics), italicAngle };
  const master: FontMaster = { id, name: own, illustratorLayerName: layerName, location: place, metrics };
  const drafted = drafter(next, source, master);
  const glyphs = Object.entries(next.glyphs).map(([glyphName, glyph]): [string, GlyphData] => {
    const layer = masterLayer(next, glyphName, source.id) ?? defaultLayer(glyph);
    const draft = isBetween ? restyleLayer(interpolateGlyph(next, glyphName, place) ?? layer, metrics, null, {}) : isCopy ? structuredClone(layer) : drafted(layer);
    return [glyphName, { ...glyph, layers: { ...glyph.layers, [id]: draft } }];
  });
  return { project: { ...next, masters: [...next.masters, master], glyphs: Object.fromEntries(glyphs) }, masterId: id };
}

/** Takes a master away with its letters. The default one stays, as the others are made from it. */
export function removeMaster(project: FontProject, masterId: string): FontProject {
  const defaultId = defaultMasterId(project);
  if (masterId === defaultId || !project.masters.some(({ id }) => id === masterId)) return project;
  const glyphs = Object.entries(project.glyphs).map(([name, glyph]): [string, GlyphData] => {
    if (!glyph.layers?.[masterId]) return [name, glyph];
    const { [masterId]: _gone, ...layers } = glyph.layers;
    return [name, { ...glyph, layers: Object.keys(layers).length > 0 ? layers : undefined }];
  });
  return {
    ...project,
    masters: project.masters.filter(({ id }) => id !== masterId),
    activeMasterId: project.activeMasterId === masterId ? defaultId : project.activeMasterId,
    ...(project.artboardMasterId === masterId && { artboardMasterId: undefined }),
    glyphs: Object.fromEntries(glyphs),
  };
}

export interface MasterChange {
  name?: string | undefined;
  location?: Location | undefined;
  metrics?: Partial<Omit<FontVerticalMetrics, "unitsPerEm">> | undefined;
}

/**
 * Metrics with some of them changed. Another ascender, descender or line gap
 * counts for the whole font, so what an opened font said for single tables goes.
 */
export function changedMetrics({ lines, ...base }: FontVerticalMetrics, change: Partial<FontVerticalMetrics>): FontVerticalMetrics {
  const keeps = (["ascender", "descender", "lineGap"] as const).every((name) => change[name] === undefined || change[name] === base[name]);
  return { ...base, ...(lines && keeps && { lines }), ...change };
}

/** Changes the name, the place or the metrics of a master. The place of the default one is the default of the axes. The em is that of the whole font, see setUnitsPerEm(). */
export function setMaster(project: FontProject, masterId: string, { name, location, metrics }: MasterChange): FontProject {
  const isDefault = masterId === defaultMasterId(project);
  let next = project;
  if (location) {
    for (const [tag, value] of Object.entries(location)) {
      if (!next.axes.some((axis) => axis.tag === tag)) continue;
      if (isDefault) {
        next = setAxis(next, tag, { default: value });
        continue;
      }
      const before = next.masters.find(({ id }) => id === masterId)?.location[tag];
      const masters = next.masters.map((master) => (master.id === masterId ? { ...master, location: { ...master.location, [tag]: value } } : master));
      // Italic styles lean as the italic is drawn
      const follows = tag === "slnt" && !masters.some(({ location: own }) => own[tag] === before);
      const instances = next.instances?.map((instance) => (follows && instance.location[tag] === before ? { ...instance, location: { ...instance.location, [tag]: value } } : instance));
      next = setAxis({ ...next, masters, instances }, tag, {});
    }
    const places = next.masters.map((master) => next.axes.map((axis) => master.location[axis.tag] ?? axis.default).join());
    if (new Set(places).size < places.length) throw new Error("Two masters cannot be at the same place.");
  }
  const masters = next.masters.map((master) => (master.id === masterId ? { ...master, ...(name !== undefined && { name }), ...(metrics && { metrics: changedMetrics(master.metrics, metrics) }) } : master));
  return { ...next, masters, ...(isDefault && metrics && { metrics: changedMetrics(next.metrics, metrics) }) };
}

/** Another name for the default master is one for the font, in the menu and in PostScript. */
export function renameStyle(project: FontProject, styleName: string): FontProject {
  const usual = (style: string) => postscriptNameOf(project.familyName, style);
  // Up to 0.3.1 letters such as ı and ş were left out, and documents have names from then
  const plain = (name: string) => name.replace(/[^A-Za-z0-9]/g, "");
  const earlier = `${plain(project.familyName)}-${plain(project.styleName) || "Regular"}`;
  const followed = ["", earlier, usual(project.styleName)].includes(project.postscriptName);
  return { ...project, styleName, ...(followed && { postscriptName: usual(styleName) }) };
}

/** Renames a master; the default one has the name of the font's style. */
export function renameMaster(project: FontProject, masterId: string, name: string): FontProject {
  const next = setMaster(project, masterId, { name });
  return masterId === defaultMasterId(project) ? renameStyle(next, name) : next;
}

/** Weight, width and slant of a master, also where the font has no axis for them. The slant is negative to the right. */
export function masterPlace(project: FontProject, masterId: string): { wght: number; wdth: number; slnt: number } {
  const master = project.masters.find(({ id }) => id === masterId);
  const at = (tag: string) => master?.location[tag] ?? project.axes.find((axis) => axis.tag === tag)?.default ?? placeOf(project, tag);
  return { wght: at("wght"), wdth: at("wdth"), slnt: master?.metrics.italicAngle ?? project.metrics.italicAngle };
}

/**
 * Says what weight, width or slant a master has. Names such as "Light" follow
 * it, others stay. A font without the axis keeps the value for the font itself.
 */
export function setMasterPlace(project: FontProject, masterId: string, tag: "wght" | "wdth" | "slnt", value: number): FontProject {
  const before = masterPlace(project, masterId);
  const hasAxis = project.axes.some((axis) => axis.tag === tag);
  let next = hasAxis ? setMaster(project, masterId, { location: { [tag]: value } }) : project;
  if (tag === "slnt") next = setMaster(next, masterId, { metrics: { italicAngle: value } });
  else if (!hasAxis) next = tag === "wght" ? { ...next, weightClass: value } : { ...next, widthClass: widthClassAt(value) };
  const { name } = project.masters.find(({ id }) => id === masterId) ?? { name: project.styleName };
  return name === styleNameAt(before) ? renameMaster(next, masterId, styleNameAt({ ...before, [tag]: value })) : next;
}

const keyOf = (location: Location, axes: readonly DesignAxis[]) => axes.map(({ tag, default: at }) => location[tag] ?? at).join();

/** The usual styles that the masters reach and the font does not have yet: every named weight, in each named width, upright and italic. */
export function missingStyles(project: FontProject): FontInstance[] {
  const { axes, masters, instances = [] } = project;
  const axisOf = (tag: string) => axes.find((axis) => axis.tag === tag);
  const named = (tag: string, list: readonly { value: number }[]) => {
    const axis = axisOf(tag);
    if (!axis) return [undefined];
    const places = masters.map(({ location }) => location[tag] ?? axis.default);
    const [least, most] = [Math.max(axis.min, Math.min(...places)), Math.min(axis.max, Math.max(...places))];
    const values = list.map(({ value }) => value).filter((value) => value >= least && value <= most);
    return values.length > 0 ? values : [axis.default];
  };
  const slant = axisOf("slnt");
  const italic = axisOf("ital");
  const steepest = Math.min(0, ...masters.map(({ location }) => location.slnt ?? 0));
  const slopes: Location[] = [{}, ...(italic && masters.some(({ location }) => location.ital === 1) ? [{ ital: 1 }] : slant && steepest < 0 ? [{ slnt: steepest }] : [])];
  const names = new Set(instances.map(({ name }) => name));
  const known = new Set(instances.map(({ location }) => keyOf(location, axes)));
  if (axes.length === 0) return [];
  const found: FontInstance[] = [];
  for (const wdth of named("wdth", WIDTHS)) {
    for (const slope of slopes) {
      for (const wght of named("wght", WEIGHTS)) {
        const location = Object.fromEntries(axes.map(({ tag, default: at }) => [tag, ({ wdth, wght, ...slope } as Record<string, number | undefined>)[tag] ?? at]));
        const key = keyOf(location, axes);
        const name = styleNameAt(location);
        // Two styles of one name would be one in the font menu
        if (known.has(key) || names.has(name)) continue;
        known.add(key);
        names.add(name);
        found.push({ name, location });
      }
    }
  }
  return found;
}

/** Styles or masters in the order of a font menu: by width, then upright before italic, then by weight. */
export function sortedStyles<Item extends { location: Location }>(items: readonly Item[]): Item[] {
  const rank = ({ location: { wght = 400, wdth = 100, slnt = 0, ital = 0 } }: Item) => [Math.abs(wdth - 100), wdth, ital >= 0.5 || slnt < 0 ? 1 : 0, wght];
  return [...items].sort((a, b) => {
    const [first, second] = [rank(a), rank(b)];
    const i = first.findIndex((value, k) => value !== second[k]);
    return i < 0 ? 0 : first[i] - second[i];
  });
}

/** What was set for the master of a style. Between masters the letters are measured. */
function hintingAt({ axes, masters }: FontProject, location: Location): FontMaster["hinting"] {
  return masters.find((master) => axes.every((axis) => (master.location[axis.tag] ?? axis.default) === (location[axis.tag] ?? axis.default)))?.hinting;
}

/** The static font of one style, with its name, weight and width for the font menu. */
export function styleProject(project: FontProject, { name, location, postscriptName }: FontInstance): FontProject {
  const own = instantiateProject(project, location, name);
  const hinting = hintingAt(project, location);
  if (hinting) own.masters = own.masters.map((master) => ({ ...master, hinting }));
  const has = (tag: string) => project.axes.some((axis) => axis.tag === tag);
  return {
    ...own,
    ...(postscriptName && { postscriptName }),
    ...(has("wght") && location.wght !== undefined && { weightClass: Math.round(location.wght) }),
    ...(has("wdth") && location.wdth !== undefined && { widthClass: widthClassAt(location.wdth) }),
  };
}

/** One master as a font of its own, exactly as it is drawn. */
export function masterProject(project: FontProject, masterId: string): FontProject {
  const master = project.masters.find(({ id }) => id === masterId);
  if (!master || project.masters.length < 2) return project;
  const isDefault = masterId === defaultMasterId(project);
  const own = styleProject(project, { name: isDefault ? project.styleName : master.name, ...(isDefault && { postscriptName: project.postscriptName }), location: master.location });
  // As drawn, also where the masters do not fit together
  const glyphs = Object.entries(own.glyphs).map(([name, glyph]): [string, GlyphData] => {
    const layer = masterLayer(project, name, masterId);
    return [name, layer ? { ...glyph, ...layer, components: layer.components ?? [] } : glyph];
  });
  return { ...own, glyphs: Object.fromEntries(glyphs) };
}
