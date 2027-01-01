/** Glyphs and whole projects at a location between the masters. */
import { isDrawnElsewhereOnly, mapValue, masterKerning, normalizeValue, resolvedKerning, VariationModel, verticalFields } from "@ductus/compiler";
import type { DesignAxis, FontMaster, FontProject, FontVerticalMetrics, Gradient, GlyphData, GlyphLayer, KerningClasses, KerningPair } from "@ductus/shared";
import { defaultLayer, defaultMasterId, masterLayer, normalizeLocation } from "./masters.js";
import { conditionalEntries } from "../features/variations.js";
import { postscriptNameOf } from "../postscript-name.js";
import { masterWeights } from "./weights.js";

type Location = Record<string, number>;

const TRANSFORM_FIELDS = [
  ["xScale", 1],
  ["yScale", 1],
  ["xyScale", 0],
  ["yxScale", 0],
] as const;

function haveSameNodes(a: GlyphLayer, b: GlyphLayer): boolean {
  return (
    a.contours.length === b.contours.length &&
    a.contours.every(
      (contour, i) =>
        contour.closed === b.contours[i].closed &&
        contour.nodes.length === b.contours[i].nodes.length &&
        contour.nodes.every((node, n) => node.degree === b.contours[i].nodes[n].degree)
    )
  );
}

/** The colors of `base`, where the masters have the gradient between them. */
function mixGradients(base: Gradient, others: Gradient[], weights: number[]): Gradient {
  const mix = (point: "start" | "end" | "side"): [number, number] =>
    [0, 1].map((axis) => others.reduce((sum, other, i) => sum + weights[i] * (other.type === base.type ? other : base)[point][axis], 0)) as [number, number];
  return { ...base, start: mix("start"), end: mix("end"), side: mix("side") };
}

/** The weighted sum of `layers`, which have the nodes of `base`. */
function mixLayers(base: GlyphLayer, layers: GlyphLayer[], weights: number[]): GlyphLayer {
  const mix = (valueOf: (layer: GlyphLayer) => number) => layers.reduce((sum, layer, i) => sum + weights[i] * valueOf(layer), 0);
  return {
    advanceWidth: mix((layer) => layer.advanceWidth),
    ...(base.advanceHeight !== undefined && { advanceHeight: Math.round(mix((layer) => layer.advanceHeight ?? base.advanceHeight!)) }),
    ...(base.verticalOrigin !== undefined && { verticalOrigin: Math.round(mix((layer) => layer.verticalOrigin ?? base.verticalOrigin!)) }),
    contours: base.contours.map(({ closed, nodes, fill, gradient, blend }, c) => ({
      closed,
      ...(fill !== undefined && { fill }),
      ...(blend && { blend }),
      ...(gradient && { gradient: mixGradients(gradient, layers.map((layer) => layer.contours[c].gradient ?? gradient), weights) }),
      nodes: nodes.map(({ degree, smooth }, n) => {
        const coordinate = (field: "x" | "y" | "inX" | "inY" | "outX" | "outY") => mix((layer) => layer.contours[c].nodes[n][field]);
        return {
          x: coordinate("x"),
          y: coordinate("y"),
          inX: coordinate("inX"),
          inY: coordinate("inY"),
          outX: coordinate("outX"),
          outY: coordinate("outY"),
          degree,
          ...(smooth !== undefined && { smooth }),
        };
      }),
    })),
    // A master without the anchor, or with another component in its place, counts as the default one.
    anchors: base.anchors.map((anchor) => {
      const inLayer = (layer: GlyphLayer) => layer.anchors.find(({ name }) => name === anchor.name) ?? anchor;
      return { name: anchor.name, x: mix((layer) => inLayer(layer).x), y: mix((layer) => inLayer(layer).y) };
    }),
    components: (base.components ?? []).map((component, i) => {
      const inLayer = (layer: GlyphLayer) => {
        const other = layer.components?.[i];
        return other?.baseGlyph === component.baseGlyph ? other : component;
      };
      const axes = [...new Set(layers.flatMap((layer) => Object.keys(inLayer(layer).smart ?? {})))];
      const isTransformed = layers.some((layer) => TRANSFORM_FIELDS.some(([field]) => inLayer(layer)[field] !== undefined));
      const transform = TRANSFORM_FIELDS.map(([field, standard]) => [field, mix((layer) => inLayer(layer)[field] ?? standard)]);
      return {
        baseGlyph: component.baseGlyph,
        xOffset: mix((layer) => inLayer(layer).xOffset),
        yOffset: mix((layer) => inLayer(layer).yOffset),
        ...(isTransformed && Object.fromEntries(transform)),
        ...(axes.length > 0 && { smart: Object.fromEntries(axes.map((axis) => [axis, mix((layer) => inLayer(layer).smart?.[axis] ?? 0)])) }),
      };
    }),
  };
}

/**
 * Interpolates a glyph at the given user-space location using fontTools VariationModel semantics.
 */
export function interpolateGlyph(project: FontProject, glyphName: string, location: Location): GlyphLayer | null {
  const glyph = project.glyphs[glyphName];
  if (!glyph) return null;
  const { axes, masters } = project;
  const base = defaultLayer(glyph);
  if (axes.length === 0 || masters.length <= 1) return structuredClone({ ...base, components: base.components ?? [] });

  const defaultId = defaultMasterId(project);
  const sources = masters.flatMap(({ id, location: at }) => {
    const layer = masterLayer(project, glyphName, id);
    if (!layer || (id !== defaultId && !haveSameNodes(base, layer))) return [];
    return [{ id, layer, location: normalizeLocation(at, axes) }];
  });
  const defaultIndex = sources.findIndex(({ id }) => id === defaultId);
  const weights = masterWeights(sources.map((source) => source.location), defaultIndex, normalizeLocation(location, axes));
  return mixLayers(base, sources.map(({ layer }) => layer), weights);
}

function interpolateMetrics(project: FontProject, location: Location): FontVerticalMetrics {
  const { axes, masters, metrics } = project;
  const defaultId = defaultMasterId(project);
  if (masters.length === 0) return { ...metrics };
  const locations = masters.map((master) => normalizeLocation(master.location, axes));
  const defaultIndex = masters.findIndex(({ id }) => id === defaultId);
  const weights = masterWeights(locations, defaultIndex, normalizeLocation(location, axes));
  const mixBy = (pick: (m: FontVerticalMetrics) => number) => masters.reduce((sum, master, i) => sum + weights[i] * pick(master.metrics), 0);
  const roundBy = (pick: (m: FontVerticalMetrics) => number) => Math.round(mixBy(pick));
  const hasLines = masters.some((master) => master.metrics.lines !== undefined);
  const defaultLines = masters[defaultIndex]?.metrics.lines ?? metrics.lines;
  /** Outlines between masters go no further than those of the masters. */
  const mostOf = (side: "top" | "bottom") => {
    const own = masters.flatMap((master) => master.metrics.lines?.win?.[side] ?? []);
    return own.length > 0 ? { [side]: Math.max(...own) } : {};
  };
  const lines = hasLines
    ? {
        ...(masters.some((m) => m.metrics.lines?.hhea) && {
          hhea: {
            ascender: roundBy((m) => m.lines?.hhea?.ascender ?? m.ascender),
            descender: roundBy((m) => m.lines?.hhea?.descender ?? m.descender),
            lineGap: roundBy((m) => m.lines?.hhea?.lineGap ?? m.lineGap),
          },
        }),
        ...(masters.some((m) => m.metrics.lines?.typo) && {
          typo: {
            ascender: roundBy((m) => m.lines?.typo?.ascender ?? m.ascender),
            descender: roundBy((m) => m.lines?.typo?.descender ?? m.descender),
            lineGap: roundBy((m) => m.lines?.typo?.lineGap ?? m.lineGap),
          },
        }),
        ...(masters.some((m) => m.metrics.lines?.win) && {
          win: {
            ascent: roundBy((m) => m.lines?.win?.ascent ?? Math.max(0, Math.round(m.ascender))),
            descent: roundBy((m) => m.lines?.win?.descent ?? Math.max(0, Math.abs(Math.round(m.descender)))),
            ...mostOf("top"),
            ...mostOf("bottom"),
          },
        }),
        ...(defaultLines?.useTypo !== undefined && { useTypo: defaultLines.useTypo }),
      }
    : undefined;
  const extra: Partial<FontVerticalMetrics> = {};
  const extraDefaults = (m: FontVerticalMetrics) => {
    const upm = m.unitsPerEm || 1000;
    const em = (f: number) => Math.round(upm * f);
    return {
      underlinePosition: Math.round((m.descender || -200) * 0.5),
      underlineThickness: Math.max(1, Math.round(upm * 0.05)),
      subscriptXSize: em(0.65),
      subscriptYSize: em(0.6),
      subscriptXOffset: 0,
      subscriptYOffset: em(0.075),
      superscriptXSize: em(0.65),
      superscriptYSize: em(0.6),
      superscriptXOffset: 0,
      superscriptYOffset: em(0.35),
      strikeoutSize: em(0.05),
      strikeoutPosition: Math.round((m.xHeight || upm * 0.5) * 0.5),
    };
  };
  for (const field of ["underlinePosition", "underlineThickness", "strikeoutSize", "strikeoutPosition", "subscriptXSize", "subscriptYSize", "subscriptXOffset", "subscriptYOffset", "superscriptXSize", "superscriptYSize", "superscriptXOffset", "superscriptYOffset"] as const) {
    if (masters.some((m) => m.metrics[field] !== undefined)) {
      extra[field] = roundBy((m) => m[field] ?? extraDefaults(m)[field]);
    }
  }
  return {
    unitsPerEm: metrics.unitsPerEm,
    ascender: roundBy((m) => m.ascender),
    descender: roundBy((m) => m.descender),
    capHeight: roundBy((m) => m.capHeight),
    xHeight: roundBy((m) => m.xHeight),
    baseline: roundBy((m) => m.baseline),
    italicAngle: mixBy((m) => m.italicAngle),
    lineGap: roundBy((m) => m.lineGap),
    ...(lines && Object.keys(lines).length > 0 && { lines }),
    ...extra,
  };
}

/** The kerning at `location`: every pair of any master, with values between theirs. */
function interpolateKerning(project: FontProject, location: Location): KerningPair[] {
  const { axes, masters, kerning, kerningClasses } = project;
  const defaultId = defaultMasterId(project);
  const own = masters.flatMap((master) => {
    const pairs = masterKerning(project, master, master.id === defaultId);
    return pairs ? [{ pairs, isDefault: master.id === defaultId, location: normalizeLocation(master.location, axes), valueOf: resolvedKerning(pairs, kerningClasses) }] : [];
  });
  if (own.length < 2) return kerning;
  const weights = masterWeights(own.map((master) => master.location), own.findIndex(({ isDefault }) => isDefault), normalizeLocation(location, axes));
  const all = new Map([...own].reverse().flatMap(({ pairs }) => pairs.map((pair) => [`${pair.left}\0${pair.right}`, pair] as const)));
  return [...all.values()].map((pair) => ({
    ...pair,
    value: Math.round(own.reduce((sum, { valueOf }, i) => sum + weights[i] * valueOf(pair.left, pair.right), 0)),
  }));
}

/** Vertical kerning at `location`. */
function interpolateVerticalKerning(project: FontProject, location: Location): KerningPair[] | undefined {
  const { axes, masters, verticalKerning, verticalKerningClasses } = project;
  if (!verticalKerning && !masters.some((m) => m.verticalKerning !== undefined)) return undefined;
  const base = verticalKerning ?? [];
  const defaultId = defaultMasterId(project);
  const classes = verticalKerningClasses ?? { left: {}, right: {} };
  const own = masters.flatMap((master) => {
    const pairs = master.id === defaultId ? base : master.verticalKerning;
    return pairs ? [{ pairs, isDefault: master.id === defaultId, location: normalizeLocation(master.location, axes), valueOf: resolvedKerning(pairs, classes) }] : [];
  });
  if (own.length < 2) return base;
  const weights = masterWeights(own.map((master) => master.location), own.findIndex(({ isDefault }) => isDefault), normalizeLocation(location, axes));
  const all = new Map([...own].reverse().flatMap(({ pairs }) => pairs.map((pair) => [`${pair.left}\0${pair.right}`, pair] as const)));
  return [...all.values()].map((pair) => ({
    ...pair,
    value: Math.round(own.reduce((sum, { valueOf }, i) => sum + weights[i] * valueOf(pair.left, pair.right), 0)),
  }));
}

/** The same for its vertical kerning. */
export function verticalKerningOfMaster(project: FontProject, masterId: string): KerningPair[] {
  const master = project.masters.find(({ id }) => id === masterId);
  if (!master || masterId === defaultMasterId(project)) return project.verticalKerning ?? [];
  return master.verticalKerning ?? interpolateVerticalKerning(project, master.location) ?? [];
}

/** The kerning between masters, for the masters that it lies between: other edits of the font leave it as it is. */
const masterKerningCache = new WeakMap<FontMaster[], Pick<FontProject, "kerning" | "kerningClasses" | "axes"> & { byMaster: Map<string, KerningPair[]> }>();

/**
 * The kerning that a master has in the font: that of the project for the
 * default master, its own, or the values between those masters that have some.
 */
export function kerningOfMaster(project: FontProject, masterId: string): KerningPair[] {
  const master = project.masters.find(({ id }) => id === masterId);
  if (!master || masterId === defaultMasterId(project)) return project.kerning;
  if (master.kerning) return master.kerning;
  const { masters, kerning, kerningClasses, axes } = project;
  let known = masterKerningCache.get(masters);
  if (!known || known.kerning !== kerning || known.kerningClasses !== kerningClasses || known.axes !== axes) {
    known = { kerning, kerningClasses, axes, byMaster: new Map() };
    masterKerningCache.set(masters, known);
  }
  let pairs = known.byMaster.get(masterId);
  if (!pairs) {
    pairs = interpolateKerning(project, master.location);
    known.byMaster.set(masterId, pairs);
  }
  return pairs;
}

/**
 * The letters that a variable font would show at `location`: those with a form
 * for it, like `A.wght600` from 600 upwards, trade places with that form. All
 * that names either of them follows, so that a composite keeps the drawing it
 * has in the variable font and the form keeps its own kerning.
 */
function withConditionalForms(project: FontProject, location: Location, instance: FontProject): FontProject {
  const active = conditionalEntries(project)
    .filter(({ conditions }) => conditions.every(({ axis, from }) => (location[axis.tag] ?? axis.default) >= from))
    .sort((a, b) => {
      if (b.conditions.length !== a.conditions.length) return b.conditions.length - a.conditions.length;
      for (let i = 0; i < a.conditions.length; i++) {
        const [one, other] = [a.conditions[i], b.conditions[i]];
        if (one.axis !== other.axis) return one.axis.tag < other.axis.tag ? -1 : 1;
        if (one.from !== other.from) return other.from - one.from;
      }
      return 0;
    });
  const places = new Map<string, string>();
  for (const { base, target } of active) {
    if (places.has(base) || places.has(target)) continue;
    places.set(base, target).set(target, base);
  }
  if (places.size === 0) return instance;

  const placeOf = (name: string) => places.get(name) ?? name;
  const classes = ({ left, right }: KerningClasses): KerningClasses => {
    const moved = (side: Record<string, string[]>) => Object.fromEntries(Object.entries(side).map(([name, members]) => [name, members.map(placeOf)]));
    return { left: moved(left), right: moved(right) };
  };
  const pairs = (kerning: KerningPair[]) => kerning.map((pair) => ({ ...pair, left: placeOf(pair.left), right: placeOf(pair.right) }));
  const glyphs = Object.entries(instance.glyphs).map(([name, glyph]): [string, GlyphData] => {
    const { advanceWidth, contours, anchors, components, ...drawing } = instance.glyphs[placeOf(name)];
    const { advanceHeight: _height, verticalOrigin: _origin, ...rest } = glyph;
    return [
      name,
      {
        ...rest,
        ...verticalFields(drawing),
        advanceWidth,
        contours,
        anchors,
        components: components.map((component) => ({ ...component, baseGlyph: placeOf(component.baseGlyph) })),
      },
    ];
  });
  return {
    ...instance,
    kerning: pairs(instance.kerning),
    kerningClasses: classes(instance.kerningClasses),
    ...(instance.verticalKerning && { verticalKerning: pairs(instance.verticalKerning) }),
    ...(instance.verticalKerningClasses && { verticalKerningClasses: classes(instance.verticalKerningClasses) }),
    glyphs: Object.fromEntries(glyphs),
  };
}

const IN_PARENTHESES = /\(([^()]*)\)/g;
/** One place and its value, such as `wght=400,wdth=100:5`. */
const SCALAR_ENTRY = /^\w+=-?\d+(?:\.\d+)?(?:,\w+=-?\d+(?:\.\d+)?)*:-?\d+(?:\.\d+)?$/;

/** Evaluates FEA variable scalars `(wght=400:5 wght=700:20)` at a static `location`. */
export function evaluateFeatureScalars(code: string, axes: readonly DesignAxis[], location: Location): string {
  if (!code.includes(":")) return code;
  const byTag = new Map(axes.map((a) => [a.tag, a]));
  const normAt: Location = {};
  for (const axis of axes) {
    const n = mapValue(axis.map, normalizeValue(location[axis.tag] ?? axis.default, axis.min, axis.default, axis.max));
    if (n !== 0) normAt[axis.tag] = n;
  }
  const axisOrder = axes.map((a) => a.tag);
  return code.replace(IN_PARENTHESES, (match, body: string) => {
    // Spaces may stand between all parts of an entry
    const entries = body.split(/([=,:])/).map((part) => part.trim()).join("").split(/\s+/);
    if (!entries.every((entry) => SCALAR_ENTRY.test(entry))) return match;
    const locs: Location[] = [];
    const vals: number[] = [];
    for (const entry of entries) {
      const colon = entry.indexOf(":");
      if (colon < 0) return match;
      const val = Number(entry.slice(colon + 1));
      if (!Number.isFinite(val)) return match;
      const loc: Location = {};
      for (const pair of entry.slice(0, colon).split(",")) {
        const eq = pair.indexOf("=");
        const tag = pair.slice(0, eq);
        const coord = Number(pair.slice(eq + 1));
        const axis = byTag.get(tag);
        if (!axis || !Number.isFinite(coord)) return match;
        const n = mapValue(axis.map, normalizeValue(coord, axis.min, axis.default, axis.max));
        if (n !== 0) loc[tag] = n;
      }
      locs.push(loc);
      vals.push(val);
    }
    if (locs.length === 0) return match;
    if (!locs.some((loc) => Object.keys(loc).length === 0)) {
      const axisKeys = new Set(locs.flatMap((loc) => Object.keys(loc)));
      if (axisKeys.size !== 1) return match;
      const [onlyAxis] = axisKeys;
      const sorted = locs.map((loc, idx) => ({ n: loc[onlyAxis] ?? 0, v: vals[idx] })).sort((a, b) => a.n - b.n);
      const below = [...sorted].reverse().find((p) => p.n < 0);
      const above = sorted.find((p) => p.n > 0);
      if (!below || !above) return match;
      const t = -below.n / (above.n - below.n);
      locs.push({});
      vals.push(below.v + (above.v - below.v) * t);
    }
    const model = new VariationModel(locs, axisOrder);
    const scalars = model.masterScalars(normAt);
    return String(Math.round(scalars.reduce((sum, w, idx) => sum + w * vals[idx], 0)));
  });
}

/** Evaluates FEA `conditionset` and `variation` blocks at a static `location`. */
function evaluateFeatureVariations(
  axes: readonly DesignAxis[],
  location: Location,
  features: FontProject["features"],
  rawFeaHeader: string | undefined
): { features: FontProject["features"]; rawFeaHeader: string | undefined } {
  if (!rawFeaHeader || (!/\bvariation\s+\w+/.test(rawFeaHeader) && !/\bconditionset\s+\w+/.test(rawFeaHeader))) {
    return { features, rawFeaHeader };
  }
  const byTag = new Map(axes.map((a) => [a.tag, a]));
  const conditionSets = new Map<string, boolean>();
  const winningVariations = new Map<string, string>();
  const keptChunks: string[] = [];

  let i = 0;
  const len = rawFeaHeader.length;
  while (i < len) {
    // Try matching top-level conditionset or variation block.
    const rest = rawFeaHeader.slice(i);
    const match = /^(\s*)(conditionset\s+(\S+)|variation\s+(\S+)\s+(\S+))\s*\{/.exec(rest);
    if (match) {
      const prefix = match[1];
      const condName = match[3];
      const varTag = match[4];
      const varCond = match[5];
      let depth = 1;
      let j = i + match[0].length;
      const bodyStart = j;
      while (j < len && depth > 0) {
        const ch = rawFeaHeader[j];
        if (ch === "#") {
          while (j < len && rawFeaHeader[j] !== "\n") j++;
          continue;
        }
        if (ch === '"') {
          j++;
          while (j < len && rawFeaHeader[j] !== '"') j++;
        } else if (ch === "{") depth++;
        else if (ch === "}") depth--;
        j++;
      }
      const body = rawFeaHeader.slice(bodyStart, j - 1);
      const afterBrace = rawFeaHeader.slice(j);
      const trailerMatch = /^\s*([^;\s]+)\s*;/.exec(afterBrace);
      const end = trailerMatch ? j + trailerMatch[0].length : j;
      if (condName) {
        let holds = true;
        const statements = body.replace(/#[^\n]*/g, "").split(";").map((s) => s.trim()).filter(Boolean);
        for (const stmt of statements) {
          const parts = stmt.split(/\s+/);
          if (parts.length !== 3) {
            holds = false;
            break;
          }
          const axis = byTag.get(parts[0]);
          const min = Number(parts[1]);
          const max = Number(parts[2]);
          if (!axis || !Number.isFinite(min) || !Number.isFinite(max)) {
            holds = false;
            break;
          }
          const at = location[axis.tag] ?? axis.default;
          if (at < min || at > max) {
            holds = false;
            break;
          }
        }
        conditionSets.set(condName, holds);
      } else if (varTag && varCond) {
        if (conditionSets.get(varCond) && !winningVariations.has(varTag)) {
          winningVariations.set(varTag, body.trim());
        }
      }
      if (prefix.includes("\n")) keptChunks.push("\n");
      i = end;
      continue;
    }
    const nl = rawFeaHeader.indexOf("\n", i);
    if (nl < 0) {
      keptChunks.push(rawFeaHeader.slice(i));
      break;
    }
    keptChunks.push(rawFeaHeader.slice(i, nl + 1));
    i = nl + 1;
  }

  let nextFeatures = features;
  const blocks: string[] = [];
  if (winningVariations.size > 0) {
    nextFeatures = [...features];
    for (const [varTag, body] of winningVariations) {
      if (!body) continue;
      const targetTag = varTag === "rvrn" ? "ccmp" : varTag;
      const idx = nextFeatures.findIndex((f) => f.tag === targetTag);
      if (idx < 0 || nextFeatures[idx].autoGenerate) {
        // Beside the rules that are made from the names of the glyphs, and before them
        blocks.push(`feature ${targetTag} {\n${body}\n} ${targetTag};`);
      } else {
        const existing = nextFeatures[idx];
        const combined = existing.code.trim() ? `${existing.code.trim()}\n${body}` : body;
        nextFeatures[idx] = { ...existing, enabled: true, autoGenerate: false, code: combined };
      }
    }
  }
  const cleanedHeader = [keptChunks.join(""), ...blocks].join("\n\n").replace(/\n{3,}/g, "\n\n").trim();
  return { features: nextFeatures, rawFeaHeader: cleanedHeader || undefined };
}

/**
 * Instantiates a static single-master FontProject at the specified design-space location.
 */
export function instantiateProject(project: FontProject, location: Location, styleName = project.styleName): FontProject {
  const metrics = interpolateMetrics(project, location);
  const master: FontMaster = { id: "static", name: styleName, location: { ...location }, metrics };
  // A letter that the default master does not have is only where one that has it is
  const isAt = (other: Location) => project.axes.every((axis) => (other[axis.tag] ?? axis.default) === (location[axis.tag] ?? axis.default));
  const here = project.masters.find((own) => isAt(own.location));
  const glyphs = Object.entries(project.glyphs).flatMap(([name, glyph]): [string, GlyphData][] => {
    const layer = isDrawnElsewhereOnly(glyph) ? here && glyph.layers?.[here.id] : (interpolateGlyph(project, name, location) ?? glyph);
    if (!layer) return [];
    const { advanceWidth, contours, anchors, components = [] } = layer;
    return [[name, { ...glyph, ...verticalFields(layer), advanceWidth: Math.round(advanceWidth), contours, anchors, components, layers: undefined }]];
  });
  const verticalKerning = interpolateVerticalKerning(project, location);
  const evalCode = (code: string) => (project.axes.length > 0 ? evaluateFeatureScalars(code, project.axes, location) : code);
  const scaledFeatures = project.features.map((f) => (f.code.includes(":") ? { ...f, code: evalCode(f.code) } : f));
  const scaledHeader = project.rawFeaHeader ? evalCode(project.rawFeaHeader) : project.rawFeaHeader;
  const { features, rawFeaHeader } = evaluateFeatureVariations(project.axes, location, scaledFeatures, scaledHeader);
  return withConditionalForms(project, location, {
    ...project,
    styleName,
    postscriptName: postscriptNameOf(project.familyName, styleName, location.wght),
    metrics,
    axes: [],
    masters: [master],
    activeMasterId: master.id,
    instances: undefined,
    kerning: interpolateKerning(project, location),
    ...(verticalKerning && { verticalKerning }),
    features,
    ...(rawFeaHeader !== undefined ? { rawFeaHeader } : { rawFeaHeader: undefined }),
    glyphs: Object.fromEntries(glyphs),
  });
}
