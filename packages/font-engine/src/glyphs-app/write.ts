/** A project as a source of the Glyphs app, in version 3 of its file format. */
import { CODE_PAGE_BITS, isMarkCharacter, pairDirection, rightToLeftGlyphs } from "@ductus/compiler";
import type { FontMaster, FontProject, GlyphComponent, GlyphContour, GlyphData, GlyphLayer } from "@ductus/shared";
import { decomposeGlyph } from "../components.js";
import { outlineOf } from "../packed-glyph.js";
import { featureSources } from "../features/index.js";
import { defaultMasterId, kerningOfMaster, masterLayer, verticalKerningOfMaster, widthClassAt } from "../interpolation/index.js";
import { isLeftClass, isRightClass } from "../kerning.js";
import { denormalize, designValue } from "../ufo/axis-map.js";
import { glyphsLanguage } from "./languages.js";
import { NAME_ID_OF_PROPERTY } from "./names.js";
import { Tuple, writeOpenStep, type Writable } from "./plist.js";

const round = (v: number) => Math.round(v * 1000) / 1000 + 0;

const PROPERTIES = [
  ["copyright", "copyrights", true],
  ["description", "descriptions", true],
  ["designer", "designers", true],
  ["designerURL", "designerURL", false],
  ["license", "licenses", true],
  ["licenseURL", "licenseURL", false],
  ["manufacturer", "manufacturers", true],
  ["manufacturerURL", "manufacturerURL", false],
  ["sampleText", "sampleTexts", true],
  ["trademark", "trademarks", true],
  ["vendorID", "vendorID", false],
] as const satisfies readonly (readonly [keyof FontProject, string, boolean])[];

function writePath({ closed, nodes, fill, gradient, blend }: GlyphContour): Writable {
  const written: Tuple[] = [];
  const at = (x: number, y: number, kind: string) => written.push(new Tuple([round(x), round(y), kind]));
  // The first node of a closed path stands last, after the points that lead into it
  const order = closed ? [...nodes.slice(1), nodes[0]] : nodes;
  order.forEach((node, i) => {
    const before = closed ? nodes[i] : nodes[i - 1];
    const suffix = node.smooth ? "s" : "";
    if (!before || before.degree === 1) {
      at(node.x, node.y, `l${suffix}`);
      return;
    }
    if (before.degree === 2) at(before.outX, before.outY, "o");
    else {
      at(before.outX, before.outY, "o");
      at(node.inX, node.inY, "o");
    }
    at(node.x, node.y, `${before.degree === 2 ? "q" : "c"}${suffix}`);
  });
  const colorMeta =
    fill !== undefined || gradient || blend
      ? { userData: { "com.artofufuk.ductus.color": { ...(fill !== undefined && { fill }), ...(gradient && { gradient: gradient as unknown as Writable }), ...(blend && { blend }) } } }
      : {};
  return { closed: closed ? 1 : 0, nodes: written, ...colorMeta };
}

/** The settings of a smart part go from 0 to this in Glyphs. */
const SMART_TOP = 100;

/** Position, scale, angle and slant; null for a matrix that these cannot make. */
function writeComponent({ baseGlyph, xOffset, yOffset, xScale: a = 1, xyScale: b = 0, yxScale: c = 0, yScale: d = 1, smart }: GlyphComponent): Writable | null {
  const place = {
    ...(smart && { piece: Object.fromEntries(Object.entries(smart).map(([axis, amount]) => [axis, round(amount * SMART_TOP)])) }),
    ref: baseGlyph, ...((xOffset || yOffset) && { pos: new Tuple([round(xOffset), round(yOffset)]) }) };
  const make = (angle: number, sx: number, sy: number, slant: number): Writable => {
    const degrees = (radians: number) => round((radians * 180) / Math.PI);
    return {
      ...place,
      ...(angle && { angle: degrees(angle) }),
      ...((round(sx) !== 1 || round(sy) !== 1) && { scale: new Tuple([round(sx), round(sy)]) }),
      ...(Math.abs(slant) > 1e-6 && { slant: new Tuple([degrees(Math.atan(slant)), 0]) }),
    };
  };
  if (Math.abs(b) < 1e-9) return d === 0 ? null : make(0, a, d, c / d);
  // Scaled, turned and then slanted: b = sin * sx and d = cos * sy, and the area stays sx * sy
  const area = a * d - b * c;
  const doubled = (2 * b * d) / area;
  if (area === 0 || Math.abs(doubled) > 1 + 1e-9) return null;
  const angle = Math.asin(Math.max(-1, Math.min(1, doubled))) / 2;
  for (const turn of [angle, Math.PI / 2 - angle]) {
    const [sin, cos] = [Math.sin(turn), Math.cos(turn)];
    const sx = Math.abs(sin) > 1e-9 ? b / sin : a / cos;
    const sy = area / sx;
    const slant = Math.abs(sin * sx) > 1e-9 ? (a - cos * sx) / (sin * sx) : 0;
    if (Math.abs(-sin * sy + slant * cos * sy - c) < 1e-3 && Math.abs(cos * sy - d) < 1e-3) return make(turn, sx, sy, slant);
  }
  return null;
}

/** Glyphs knows its masters by UUIDs; other IDs are turned into some that stay the same from export to export. */
function masterUuid(id: string, index: number): string {
  if (/^[0-9A-F]{8}(-[0-9A-F]{4}){3}-[0-9A-F]{12}$/.test(id)) return id;
  let hash = 0x811c9dc5 ^ index;
  let hex = "";
  for (let round = 0; hex.length < 32; round++) {
    for (const char of `${round}${id}`) hash = Math.imul(hash ^ char.charCodeAt(0), 0x01000193) >>> 0;
    hex += hash.toString(16).padStart(8, "0");
  }
  const digits = hex.toUpperCase();
  return [digits.slice(0, 8), digits.slice(8, 12), digits.slice(12, 16), digits.slice(16, 20), digits.slice(20, 32)].join("-");
}

const METRICS = [
  ["ascender", "ascender"],
  ["cap height", "capHeight"],
  ["x-height", "xHeight"],
  ["baseline", "baseline"],
  ["descender", "descender"],
  ["italic angle", "italicAngle"],
] as const;

/** Pre-indexes smart part axes in a single O(N) pass over all glyph names. */
function indexSmartAxes(glyphs: Record<string, GlyphData>): Map<string, string[]> {
  const index = new Map<string, string[]>();
  for (const name of Object.keys(glyphs)) {
    if (!name.startsWith("_")) continue;
    const dot = name.lastIndexOf(".");
    if (dot <= 1) continue;
    const base = name.slice(0, dot);
    const axis = name.slice(dot + 1);
    if (!axis || !glyphs[base]) continue;
    const list = index.get(base);
    if (list) list.push(axis);
    else index.set(base, [axis]);
  }
  for (const list of index.values()) list.sort();
  return index;
}

const CODE_PAGE_OF_BIT = new Map(Object.entries(CODE_PAGE_BITS).map(([page, bit]) => [bit, Number(page)]));

/** Names in other languages: those that Glyphs has a place and a word for, by property, and the others. */
function localizedProperties(names: NonNullable<FontProject["localizedNames"]>): { properties: Map<string, { language: string; value: string }[]>; others: NonNullable<FontProject["localizedNames"]> } {
  const keyOf = new Map(NAME_ID_OF_PROPERTY.map(([key, nameID]) => [nameID, key]));
  const properties = new Map<string, { language: string; value: string }[]>();
  const others: NonNullable<FontProject["localizedNames"]> = [];
  for (const entry of names) {
    if (!entry.value) continue;
    const [key, language] = [keyOf.get(entry.nameID), glyphsLanguage(entry.language)];
    if (!key || !language || language === "ENG") others.push(entry);
    else properties.set(key, [...(properties.get(key) ?? []), { language, value: entry.value }]);
  }
  return { properties, others };
}

/** The text of a .glyphs file with every master, kerning, features, instances, and notes on unmapped data. */
export function serializeGlyphsWithNotes(project: FontProject): { text: string; notes: string[] } {
  const notes: string[] = [];
  const { axes } = project;
  const defaultId = defaultMasterId(project);
  const only: FontMaster = { id: defaultId, name: project.styleName || "Regular", location: {}, metrics: project.metrics };
  const all = project.masters.length > 0 ? project.masters : [only];
  // Keep every real master in fontMaster regardless of glyph count; only explicit brace layers stay as layers.
  const isBraceLayer = ({ id, name }: FontMaster) => axes.length > 0 && id.startsWith("layer-") && /^\{[-\d., ]+\}$/.test(name);
  const own = all.filter((master) => !isBraceLayer(master));
  const between = all.filter(isBraceLayer);
  const masters = [...own.filter(({ id }) => id === defaultId), ...own.filter(({ id }) => id !== defaultId)];
  const uuids = new Map(masters.map(({ id }, i) => [id, masterUuid(id, i)]));
  const placeOf = (location: Record<string, number>) => new Tuple(axes.map((axis) => round(designValue(axis, location[axis.tag] ?? axis.default))));

  const backwards = rightToLeftGlyphs(project);
  const isRightToLeft = pairDirection(project);
  const groupOf = new Map<string, { kernLeft?: string; kernRight?: string }>();
  const groups = (side: "kernLeft" | "kernRight", classes: Record<string, string[]>) => {
    for (const [name, members] of Object.entries(classes)) {
      const other = side === "kernLeft" ? "kernRight" : "kernLeft";
      for (const glyph of members) groupOf.set(glyph, { [backwards.has(glyph) ? other : side]: plainGroup(name), ...groupOf.get(glyph) });
    }
  };
  groups("kernRight", project.kerningClasses.left);
  groups("kernLeft", project.kerningClasses.right);

  /** Pairs from right to left are kept apart, and their classes named by the other side. Cached per master. */
  const kerningCache = new Map<string, Record<string, Record<string, number>>>();
  const kerningOf = (master: FontMaster, ofRightToLeft = false): Record<string, Record<string, number>> => {
    const cacheKey = `${master.id}\0${ofRightToLeft ? 1 : 0}`;
    const cached = kerningCache.get(cacheKey);
    if (cached) return cached;
    const kerning: Record<string, Record<string, number>> = {};
    for (const { left, right, value } of kerningOfMaster(project, master.id)) {
      if (isRightToLeft(left, right) !== ofRightToLeft) continue;
      const first = isLeftClass(left) ? `@MMK_${ofRightToLeft ? "R" : "L"}_${plainGroup(left)}` : left;
      const second = isRightClass(right) ? `@MMK_${ofRightToLeft ? "L" : "R"}_${plainGroup(right)}` : right;
      (kerning[first] ??= {})[second] = round(value);
    }
    kerningCache.set(cacheKey, kerning);
    return kerning;
  };

  const writeLayer = (glyph: GlyphData, layer: GlyphLayer, masterId: string, place?: Tuple): Record<string, Writable> => {
    const components = (layer.components ?? []).map(writeComponent);
    const drawn = components.includes(null) ? { contours: decomposeGlyph(project, glyph.name, masterId), components: [] } : { contours: outlineOf(layer), components };
    return {
      ...(layer.anchors.length > 0 && { anchors: layer.anchors.map(({ name, x, y }) => ({ name, pos: new Tuple([round(x), round(y)]) })) }),
      ...(place
        ? { associatedMasterId: uuids.get(defaultId)!, attr: { coordinates: place.items }, layerId: masterUuid(`${masterId} ${glyph.name}`, 0), name: `{${place.items.join(", ")}}` }
        : { layerId: uuids.get(masterId)! }),
      shapes: [...(drawn.components as Writable[]), ...drawn.contours.filter(({ nodes }) => nodes.length > 1).map(writePath)],
      ...(layer.verticalOrigin !== undefined && { vertOrigin: round((all.find(({ id }) => id === masterId)?.metrics ?? project.metrics).ascender - layer.verticalOrigin) }),
      ...(layer.advanceHeight !== undefined && { vertWidth: round(layer.advanceHeight) }),
      width: round(layer.advanceWidth),
    };
  };
  const missingLayer = (masterId: string): Record<string, Writable> => ({
    layerId: uuids.get(masterId)!,
    shapes: [],
    userData: { "com.artofufuk.ductus.missing": 1 },
    width: 0,
  });
  const order = [...new Set([...(project.glyphOrder ?? []), ...Object.keys(project.glyphs)])].filter((name) => project.glyphs[name]);
  const smartIndex = indexSmartAxes(project.glyphs);
  const axesOf = (name: string) => smartIndex.get(name) ?? [];
  const extremes = new Set(order.flatMap((name) => axesOf(name).map((axis) => `${name}.${axis}`)));
  const glyphs = order.filter((name) => !extremes.has(name)).map((name): Writable => {
    const glyph = project.glyphs[name];
    const cps = [glyph.unicode, ...(glyph.unicodes ?? [])].filter((cp) => cp !== null && cp !== undefined);
    const key = (value: string | undefined) => value || undefined;
    const categoryFields =
      glyph.category === "mark"
        ? { category: "Mark", subCategory: "Nonspacing" }
        : glyph.category === "ligature"
          ? { subCategory: "Ligature" }
          : glyph.category === "base" && cps.some(isMarkCharacter)
            ? { category: "Letter" }
            : {};
    // Glyphs works out the kind of a letter itself: one that is written for a figure or a comma would change it
    const ownCategory = Object.keys(categoryFields).length === 0 ? glyph.category : undefined;
    const glyphUserData = {
      ...(glyph.status && glyph.status !== "draft" && { "com.artofufuk.ductus.status": glyph.status }),
      ...(ownCategory && { "com.artofufuk.ductus.category": ownCategory }),
      ...(glyph.nudges && glyph.nudges.length > 0 && { "com.artofufuk.ductus.nudges": glyph.nudges as unknown as Writable }),
    };
    return {
      ...(glyph.label !== undefined && { color: glyph.label }),
      ...(glyph.export === false && { export: 0 }),
      ...categoryFields,
      glyphname: name,
      ...groupOf.get(name),
      layers: [
        ...masters.map(({ id }) => {
          const layer = id === defaultId ? glyph : glyph.layers?.[id];
          if (!layer) return missingLayer(id);
          return { ...writeLayer(glyph, layer, id), ...(axesOf(name).length > 0 && { partSelection: Object.fromEntries(axesOf(name).map((axis) => [axis, 1])) }) };
        }),
        // The extremes of a smart part are further layers of it (skip masters that do not draw the extreme)
        ...axesOf(name).flatMap((extreme) =>
          masters.flatMap(({ id }): Writable[] => {
            const own = project.glyphs[`${name}.${extreme}`];
            const ownLayer = masterLayer(project, own.name, id);
            if (!ownLayer) return [];
            return [{
              ...writeLayer(own, ownLayer, id),
              associatedMasterId: uuids.get(id)!,
              layerId: masterUuid(`${id} ${own.name}`, 0),
              name: extreme,
              partSelection: Object.fromEntries(axesOf(name).map((axis) => [axis, axis === extreme ? 2 : 1])),
            }];
          })
        ),
        ...between.flatMap(({ id, location }) => (glyph.layers?.[id] ? [writeLayer(glyph, glyph.layers[id], id, placeOf(location))] : [])),
      ],
      metricLeft: key(glyph.leftMetricsKey),
      metricRight: key(glyph.rightMetricsKey),
      metricWidth: key(glyph.widthMetricsKey),
      note: key(glyph.note),
      ...(axesOf(name).length > 0 && { partsSettings: axesOf(name).map((axis) => ({ bottomValue: 0, name: axis, topValue: SMART_TOP })) }),
      ...(cps.length === 1 ? { unicode: cps[0] } : cps.length > 1 ? { unicode: new Tuple(cps) } : {}),
      ...(Object.keys(glyphUserData).length > 0 && { userData: glyphUserData }),
    };
  });

  const mappedAxes = axes.filter((axis) => axis.map && axis.map.length > 0);
  const axisMappings = mappedAxes.length > 0
    ? Object.fromEntries(
        mappedAxes.map((axis) => [
          axis.tag,
          Object.fromEntries(
            axis.map!.map(([from, to]) => [String(round(denormalize(axis, from))), round(denormalize(axis, to))])
          ),
        ])
      )
    : null;
  const uvsLines = (project.variationSequences ?? []).map(({ base, selector, glyph }) => {
    const baseHex = base.toString(16).toUpperCase().padStart(4, "0");
    const selHex = selector.toString(16).toUpperCase().padStart(4, "0");
    return glyph ? `${baseHex} ${selHex} ${glyph}` : `${baseHex} ${selHex}`;
  });
  const fontParams: Writable[] = [
    ...(axisMappings ? [{ name: "Axis Mappings", value: axisMappings }] : []),
    ...(project.panose && project.panose.length > 0 ? [{ name: "panose", value: project.panose }] : []),
    ...(project.familyClass !== undefined ? [{ name: "openTypeOS2FamilyClass", value: [(project.familyClass >> 8) & 0xff, project.familyClass & 0xff] }] : []),
    ...(project.unicodeRanges && project.unicodeRanges.length > 0 ? [{ name: "unicodeRanges", value: project.unicodeRanges }] : []),
    ...(project.codePageRanges && project.codePageRanges.length > 0 ? [{ name: "codePageRanges", value: project.codePageRanges.flatMap((bit) => CODE_PAGE_OF_BIT.get(bit) ?? []) }] : []),
    ...(project.embedding !== undefined ? [{ name: "fsType", value: Array.from({ length: 16 }, (_, bit) => bit).filter((bit) => (project.embedding! >> bit) & 1) }] : []),
    ...(uvsLines.length > 0 ? [{ name: "Unicode Variation Sequences", value: uvsLines }] : []),
  ];
  const disabledAutoGen = project.features.filter((f) => f.autoGenerate && !f.enabled).map((f) => f.tag);
  const hasColorGlyphs = order.some((name) => project.glyphs[name].contours.some((c) => c.fill !== undefined || c.gradient || c.blend));
  if (hasColorGlyphs) notes.push("Color fills, gradients, and blend modes are stored in userData for Ductus round-trip");
  const { properties, others } = localizedProperties(project.localizedNames ?? []);
  const unnamedPages = (project.codePageRanges ?? []).filter((bit) => !CODE_PAGE_OF_BIT.has(bit));
  const axisNames = axes.filter(({ localizedNames }) => localizedNames && Object.keys(localizedNames).length > 0);
  const styleNames = (project.instances ?? []).flatMap(({ name, localizedNames }) => (localizedNames && Object.keys(localizedNames).length > 0 ? [{ name, names: localizedNames }] : []));
  const fontUserData: Record<string, Writable> = {
    ...(others.length > 0 && { "com.artofufuk.ductus.localizedNames": others as unknown as Writable }),
    ...(unnamedPages.length > 0 && { "com.artofufuk.ductus.codePageBits": unnamedPages }),
    ...(axisNames.length > 0 && { "com.artofufuk.ductus.axisNames": Object.fromEntries(axisNames.map(({ tag, localizedNames }) => [tag, localizedNames!])) }),
    ...(styleNames.length > 0 && { "com.artofufuk.ductus.styleNames": styleNames }),
    ...(axes.length > 0 && {
      "com.artofufuk.ductus.axisBounds": Object.fromEntries(axes.map((axis) => [axis.tag, [round(axis.min), round(axis.max)]])),
    }),
    ...(project.weightClass !== undefined && { "com.artofufuk.ductus.weightClass": project.weightClass }),
    ...(project.widthClass !== undefined && { "com.artofufuk.ductus.widthClass": project.widthClass }),
    ...(project.verticalText && { "com.artofufuk.ductus.verticalText": 1 }),
    ...(disabledAutoGen.length > 0 && { "com.artofufuk.ductus.disabledFeatures": disabledAutoGen }),
    // The groups of Glyphs for this belong to the glyphs, which cannot say which of two of the same name is meant
    ...(project.verticalKerningClasses && {
      "com.artofufuk.ductus.verticalKerningClasses": {
        left: Object.fromEntries(Object.entries(project.verticalKerningClasses.left).map(([name, members]) => [`@MMK_L_${plainGroup(name)}`, members])),
        right: Object.fromEntries(Object.entries(project.verticalKerningClasses.right).map(([name, members]) => [`@MMK_R_${plainGroup(name)}`, members])),
      },
    }),
  };
  const maxHStems = Math.max(0, ...masters.map((m) => m.hinting?.horizontalStems?.length ?? 0));
  const maxVStems = Math.max(0, ...masters.map((m) => m.hinting?.verticalStems?.length ?? 0));
  const fontStems: Writable[] = [
    ...Array.from({ length: maxHStems }, (_, i) => ({ horizontal: 1, name: `H${i + 1}` })),
    ...Array.from({ length: maxVStems }, (_, i) => ({ name: `V${i + 1}` })),
  ];

  const verticalKerningOf = (master: FontMaster): Record<string, Record<string, number>> => {
    const pairs = verticalKerningOfMaster(project, master.id);
    const out: Record<string, Record<string, number>> = {};
    for (const { left, right, value } of pairs) {
      const first = isLeftClass(left) ? `@MMK_L_${plainGroup(left)}` : left;
      const second = isRightClass(right) ? `@MMK_R_${plainGroup(right)}` : right;
      (out[first] ??= {})[second] = round(value);
    }
    return out;
  };
  const { header, features } = featureSources(project);
  const font: Writable = {
    ".appVersion": "3300",
    ".formatVersion": 3,
    ...(axes.length > 0 && { axes: axes.map(({ name, tag }) => ({ name, tag })) }),
    ...(fontParams.length > 0 && { customParameters: fontParams }),
    ...(header && { featurePrefixes: [{ code: header, name: "Ductus" }] }),
    ...(features.length > 0 && { features: features.map(({ tag, code, enabled }) => ({ code: `${code}\n`, ...(!enabled && { disabled: 1 }), tag })) }),
    familyName: project.familyName,
    ...(project.note && { note: project.note }),
    fontMaster: masters.map((master) => {
      const lines = master.metrics.lines;
      const params: Writable[] = [
        ...(axes.length > 0 ? [{ name: "Axis Location", value: axes.map((axis) => ({ Axis: axis.name, Location: round(master.location[axis.tag] ?? axis.default) })) }] : []),
        // Without one of its own the line gap would be lost: the format has no other place for it
        ...(master.metrics.lineGap && !lines?.hhea ? [{ name: "hheaLineGap", value: round(master.metrics.lineGap) }] : []),
        ...(master.metrics.lineGap && !lines?.typo ? [{ name: "typoLineGap", value: round(master.metrics.lineGap) }] : []),
        ...(lines?.hhea ? [
          { name: "hheaAscender", value: round(lines.hhea.ascender) },
          { name: "hheaDescender", value: round(lines.hhea.descender) },
          { name: "hheaLineGap", value: round(lines.hhea.lineGap) },
        ] : []),
        ...(lines?.typo ? [
          { name: "typoAscender", value: round(lines.typo.ascender) },
          { name: "typoDescender", value: round(lines.typo.descender) },
          { name: "typoLineGap", value: round(lines.typo.lineGap) },
        ] : []),
        ...(lines?.win ? [
          { name: "winAscent", value: round(lines.win.ascent) },
          { name: "winDescent", value: round(lines.win.descent) },
        ] : []),
        ...(lines?.useTypo !== undefined ? [{ name: "Use Typo Metrics", value: lines.useTypo ? 1 : 0 }] : []),
        ...(["underlinePosition", "underlineThickness", "strikeoutSize", "strikeoutPosition", "subscriptXSize", "subscriptYSize", "subscriptXOffset", "subscriptYOffset", "superscriptXSize", "superscriptYSize", "superscriptXOffset", "superscriptYOffset"] as const).flatMap((field) => {
          const val = master.metrics[field];
          return val !== undefined ? [{ name: field, value: round(val) }] : [];
        }),
      ];
      return {
        ...(axes.length > 0 && { axesValues: placeOf(master.location) }),
        // Said for every master, so that no reader has to guess the scale of the axes
        ...(params.length > 0 && { customParameters: params }),
        id: uuids.get(master.id)!,
        metricValues: METRICS.map(([, field]) => {
          const value = round(field === "italicAngle" ? -master.metrics.italicAngle : (master.metrics[field] ?? 0));
          const zone = field !== "italicAngle" ? master.hinting?.zones?.find((z) => Math.round(z.position) === Math.round(value)) : undefined;
          return {
            ...(value !== 0 && { pos: value }),
            ...(zone && zone.overshoot !== 0 && { over: round(zone.overshoot) }),
          };
        }),
        ...(fontStems.length > 0 && {
          stemValues: [
            ...Array.from({ length: maxHStems }, (_, i) => round(master.hinting?.horizontalStems?.[i] ?? 0)),
            ...Array.from({ length: maxVStems }, (_, i) => round(master.hinting?.verticalStems?.[i] ?? 0)),
          ],
        }),
        name: master.name,
        ...((master.hinting || lines?.vhea || lines?.win?.top !== undefined || lines?.win?.bottom !== undefined) && {
          userData: {
            ...(master.hinting && { "com.artofufuk.ductus.hinting": master.hinting as unknown as Writable }),
            ...(lines?.vhea && { "com.artofufuk.ductus.vhea": lines.vhea as unknown as Writable }),
            ...((lines?.win?.top !== undefined || lines?.win?.bottom !== undefined) && {
              "com.artofufuk.ductus.winBounds": {
                ...(lines.win.top !== undefined && { top: round(lines.win.top) }),
                ...(lines.win.bottom !== undefined && { bottom: round(lines.win.bottom) }),
              },
            }),
          },
        }),
      };
    }),
    glyphs,
    ...(axes.length > 0 &&
      (project.instances ?? []).length > 0 && {
        instances: project.instances!.map(({ name, postscriptName, location }) => ({
          axesValues: placeOf(location),
          customParameters: [{ name: "Axis Location", value: axes.map((axis) => ({ Axis: axis.name, Location: round(location[axis.tag] ?? axis.default) })) }],
          name,
          ...(location.wght && { weightClass: Math.round(location.wght) }),
          ...(location.wdth && { widthClass: widthClassAt(location.wdth) }),
          ...(postscriptName && { properties: [{ key: "postscriptFontName", value: postscriptName }] }),
        })),
      }),
    ...(masters.some((master) => Object.keys(kerningOf(master)).length > 0) && {
      kerningLTR: Object.fromEntries(masters.map((master) => [uuids.get(master.id)!, kerningOf(master)])),
    }),
    ...(masters.some((master) => Object.keys(kerningOf(master, true)).length > 0) && {
      kerningRTL: Object.fromEntries(masters.map((master) => [uuids.get(master.id)!, kerningOf(master, true)])),
    }),
    ...(masters.some((master) => Object.keys(verticalKerningOf(master)).length > 0) && {
      kerningVertical: Object.fromEntries(masters.map((master) => [uuids.get(master.id)!, verticalKerningOf(master)])),
    }),
    metrics: METRICS.map(([type]) => ({ type })),
    ...(fontStems.length > 0 && { stems: fontStems }),
    properties: (() => {
      const out: Writable[] = [];
      const emitted = new Set<string>();
      for (const [field, key, isLocal] of PROPERTIES) {
        const value = project[field];
        const extras = isLocal ? properties.get(key) ?? [] : [];
        if (!value && extras.length === 0) continue;
        emitted.add(key);
        if (isLocal) {
          const values = [...(value ? [{ language: "dflt", value }] : []), ...extras];
          out.push({ key, values });
        } else if (value) {
          out.push({ key, value });
        }
      }
      for (const [key, extras] of properties) {
        if (!emitted.has(key)) out.push({ key, values: extras });
      }
      return out;
    })(),
    ...(project.postscriptName && { postscriptFontName: project.postscriptName }),
    unitsPerEm: project.metrics.unitsPerEm,
    ...(Object.keys(fontUserData).length > 0 && { userData: fontUserData }),
    versionMajor: project.versionMajor,
    versionMinor: project.versionMinor,
  };
  return { text: `${writeOpenStep(font)}\n`, notes };
}

/** The text of a .glyphs file with every master, the kerning, the features and the instances. */
export function serializeGlyphs(project: FontProject): string {
  return serializeGlyphsWithNotes(project).text;
}

const plainGroup = (name: string) => name.replace(/^@MMK_[LR]_|^public\.kern[12]\./, "");
