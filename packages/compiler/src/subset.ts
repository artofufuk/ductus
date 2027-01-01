/**
 * Font subsetting: reduces a FontProject to the glyphs a set of characters
 * and glyph names needs, before it is compiled.
 *
 * The closure keeps `.notdef` and `space` (the compiler always writes both),
 * the glyphs the requested code points map to, the requested glyphs, every
 * glyph they use as a component (in any master, recursively) and, while
 * features are kept, every glyph a GSUB substitution can make from kept
 * glyphs, repeated until nothing changes (a ligature only when all its
 * components are kept). Kerning pairs and classes, anchors and
 * feature rules that mention a glyph left out are pruned afterwards, so the
 * compiled font holds no empty lookup, class or coverage.
 */
import type { FontProject, GlyphData, KerningClasses } from "@ductus/shared";
import { compileFeaLayout } from "./fea/index.js";
import { mapValue, normalizeValue } from "./variable/model.js";
import { resolveOrderedGlyphs } from "./glyphs/order.js";
import { codepointsOf, namedVariationSequences } from "./tables/cmap.js";

export interface SubsetOptions {
  /** Unicode code points to keep, with the glyphs they map to. */
  codepoints?: number[];
  /** Glyph names to keep. */
  glyphs?: string[];
  /**
   * Keep the OpenType features (default true): glyphs that GSUB can
   * substitute for kept glyphs join the subset, and feature rules are pruned
   * to the kept glyphs. With false, substitutions and feature code are left
   * out; kerning and mark attachment from project data stay.
   */
  keepFeatures?: boolean;
}

export interface SubsetReport {
  /** Glyphs in the subset font, `.notdef` included, in glyph order. */
  glyphs: string[];
  /** Exported glyphs of the project that the subset left out. */
  omittedGlyphs: number;
  /** Requested code points that no glyph of the project maps. */
  unmappedCodepoints: number[];
  /** Requested glyph names that are not exported glyphs of the project. */
  unknownGlyphs: string[];
  /** Glyphs added by the closure: components and GSUB outputs. */
  addedByClosure: string[];
}

export interface SubsetResult {
  project: FontProject;
  /** Glyph names the subset left out, for compileFeaLayout's omitGlyphs. */
  omitted: string[];
  /** Feature source to compile (undefined when features are not kept). */
  features: string | undefined;
  report: SubsetReport;
  warnings: string[];
}

/** Glyphs the compiler always writes, synthesized when missing. */
const ALWAYS_KEPT = [".notdef", "space"];
const SPACE = 0x20;

interface Request {
  /** Glyphs asked for by name or code point, and the ones always kept. */
  names: Set<string>;
  unmappedCodepoints: number[];
  unknownGlyphs: string[];
}

/** The glyphs `subset` names; throws when it asks for some and the font has none of them. */
function resolveRequest(ordered: GlyphData[], { codepoints = [], glyphs = [] }: SubsetOptions): Request {
  const byCodepoint = new Map<number, string>();
  for (const glyph of ordered) {
    for (const cp of codepointsOf(glyph)) if (!byCodepoint.has(cp)) byCodepoint.set(cp, glyph.name);
  }
  const exported = new Set(ordered.map((glyph) => glyph.name));
  const mapped = codepoints.flatMap((cp) => byCodepoint.get(cp) ?? []);
  const known = glyphs.filter((name) => exported.has(name));
  // The font always has a space, mapped or not.
  const found = mapped.length + known.length > 0 || codepoints.includes(SPACE);
  if (codepoints.length + glyphs.length > 0 && !found) {
    throw new Error("Subset: none of the requested characters or glyphs is in the font");
  }
  return {
    names: new Set([...ALWAYS_KEPT, ...mapped, ...known]),
    unmappedCodepoints: [...new Set(codepoints)].filter((cp) => !byCodepoint.has(cp)),
    unknownGlyphs: [...new Set(glyphs)].filter((name) => !exported.has(name)),
  };
}

function describeCodepoint(cp: number): string {
  return Number.isInteger(cp) && cp >= 0 ? `U+${cp.toString(16).toUpperCase().padStart(4, "0")}` : String(cp);
}

function requestWarnings({ unmappedCodepoints, unknownGlyphs }: Request): string[] {
  const warnings: string[] = [];
  if (unmappedCodepoints.length > 0) {
    warnings.push(`Subset: no glyph maps ${unmappedCodepoints.map(describeCodepoint).join(", ")}; left out`);
  }
  if (unknownGlyphs.length > 0) {
    const verb = unknownGlyphs.length === 1 ? "is" : "are";
    warnings.push(`Subset: ${unknownGlyphs.map((name) => `'${name}'`).join(", ")} ${verb} not an exported glyph of the font; left out`);
  }
  return warnings;
}

/** The glyphs `glyph` refers to in any master, including smart part extremes. */
function componentNames(glyph: GlyphData): string[] {
  const layers = Object.values(glyph.layers ?? {});
  return [glyph, ...layers].flatMap(({ components }) =>
    (components ?? []).flatMap((c) => [c.baseGlyph, ...Object.keys(c.smart ?? {}).map((axis) => `${c.baseGlyph}.${axis}`)])
  );
}

/** A substitution by glyph name. */
interface NamedSubstitution {
  input: string[];
  output: string[];
}

/** `start` with the components, UVS targets and substitutes of its glyphs, and of theirs. */
function closure(
  glyphs: FontProject["glyphs"],
  start: Set<string>,
  substitutions: NamedSubstitution[],
  variationSequences: FontProject["variationSequences"] = [],
  keptCodepoints: (kept: ReadonlySet<string>) => Set<number> = () => new Set()
): Set<string> {
  const kept = new Set(start);
  const pending = [...start];
  const keep = (name: string) => {
    if (kept.has(name)) return;
    kept.add(name);
    pending.push(name);
  };
  let changed = true;
  while (changed) {
    changed = false;
    while (pending.length > 0) {
      for (let name = pending.pop(); name !== undefined; name = pending.pop()) {
        const glyph = glyphs[name];
        for (const component of glyph ? componentNames(glyph) : []) if (glyphs[component]) keep(component);
      }
      for (const { input, output } of substitutions) if (input.every((name) => kept.has(name))) output.forEach(keep);
    }
    if (variationSequences.length > 0) {
      const bases = keptCodepoints(kept);
      for (const { base, glyph } of variationSequences) {
        if (glyph && glyphs[glyph] && bases.has(base) && !kept.has(glyph)) {
          keep(glyph);
          changed = true;
        }
      }
    }
  }
  return kept;
}

/**
 * The kept glyphs. As in fontTools' subsetter, a glyph asked for by name
 * keeps its code points, any other glyph only the requested ones.
 */
function pruneGlyphs(project: FontProject, kept: Set<string>, { codepoints = [], glyphs = [] }: SubsetOptions): Record<string, GlyphData> {
  const byName = new Set([...ALWAYS_KEPT, ...glyphs]);
  const wanted = new Set(codepoints);
  const entries = Object.entries(project.glyphs).filter(([name]) => kept.has(name));
  return Object.fromEntries(
    entries.map(([name, glyph]) => {
      const all = codepointsOf(glyph);
      const [first = null, ...others] = all.filter((cp) => wanted.has(cp));
      if (byName.has(name) || all.every((cp) => wanted.has(cp))) return [name, glyph];
      return [name, { ...glyph, unicode: first, unicodes: others.length > 0 ? others : undefined }];
    })
  );
}

function pruneKerning(
  project: FontProject,
  kept: Set<string>
): Pick<FontProject, "kerning" | "kerningClasses" | "verticalKerning" | "verticalKerningClasses" | "masters"> {
  const { kerning = [], kerningClasses = { left: {}, right: {} }, verticalKerning, verticalKerningClasses } = project;
  const pruneClasses = (source: KerningClasses) => {
    const prune = (groups: Record<string, string[]> = {}) => {
      const members = Object.entries(groups).map(([name, glyphs]) => [name, glyphs.filter((glyph) => kept.has(glyph))] as const);
      return Object.fromEntries(members.filter(([, glyphs]) => glyphs.length > 0));
    };
    const pruned: KerningClasses = { left: prune(source.left), right: prune(source.right) };
    const remains = (name: string, side: keyof KerningClasses) => (name in (source[side] ?? {}) ? name in pruned[side] : kept.has(name));
    const keepPairs = (pairs: FontProject["kerning"]) => pairs.filter((pair) => remains(pair.left, "left") && remains(pair.right, "right"));
    return { pruned, keepPairs };
  };
  const h = pruneClasses(kerningClasses);
  const v = pruneClasses(verticalKerningClasses ?? { left: {}, right: {} });
  const masters = project.masters.map((master) => ({
    ...master,
    ...(master.kerning && { kerning: h.keepPairs(master.kerning) }),
    ...(master.verticalKerning && { verticalKerning: v.keepPairs(master.verticalKerning) }),
  }));
  return {
    kerning: h.keepPairs(kerning),
    kerningClasses: h.pruned,
    ...(verticalKerning && { verticalKerning: v.keepPairs(verticalKerning) }),
    ...(verticalKerningClasses && { verticalKerningClasses: v.pruned }),
    masters,
  };
}

/**
 * Reduces `project` to the glyphs `subset` asks for and their closure.
 * `features` is the feature source the font would be compiled with; GSUB
 * closure comes from it. Throws when the caller asked for characters or
 * glyphs and none of them is in the font.
 */
export function subsetProject(project: FontProject, subset: SubsetOptions, features?: string): SubsetResult {
  const source = (subset.keepFeatures ?? true) ? features : undefined;
  const ordered = resolveOrderedGlyphs(project);
  const names = ordered.map((glyph) => glyph.name);
  const request = resolveRequest(ordered, subset);
  const axes = project.axes.length > 0 ? project.axes.map(({ tag, min, max, default: initial, map }) => ({ tag, min, max, normalize: (v: number) => mapValue(map, normalizeValue(v, min, initial, max)) })) : undefined;
  const substitutions = source === undefined ? [] : compileFeaLayout(source, new Map(names.map((name, gid) => [name, gid])), axes ? { axes } : undefined).substitutions;
  const byName = new Set([...ALWAYS_KEPT, ...(subset.glyphs ?? [])]);
  const wanted = new Set(subset.codepoints ?? []);
  const keptCodepoints = (keptSet: ReadonlySet<string>) => {
    const cps = new Set<number>();
    for (const name of keptSet) {
      const glyph = project.glyphs[name];
      if (!glyph) continue;
      for (const cp of codepointsOf(glyph)) {
        if (byName.has(name) || wanted.has(cp)) cps.add(cp);
      }
    }
    return cps;
  };
  const kept = closure(
    project.glyphs,
    request.names,
    substitutions.map(({ input, output }) => ({ input: input.map((gid) => names[gid]), output: output.map((gid) => names[gid]) })),
    [...(project.variationSequences ?? []), ...namedVariationSequences(Object.keys(project.glyphs))],
    keptCodepoints
  );
  const prunedGlyphs = pruneGlyphs(project, kept, subset);
  const finalBases = new Set(Object.values(prunedGlyphs).flatMap(codepointsOf));
  const variationSequences = project.variationSequences?.filter((seq) => finalBases.has(seq.base) && (!seq.glyph || kept.has(seq.glyph)));

  const glyphs = names.filter((name) => kept.has(name));
  const everyName = new Set([...names, ...Object.keys(project.glyphs)]);
  return {
    project: {
      ...project,
      glyphs: prunedGlyphs,
      glyphOrder: project.glyphOrder?.filter((name) => kept.has(name)),
      ...(variationSequences !== undefined && { variationSequences: variationSequences.length > 0 ? variationSequences : undefined }),
      ...pruneKerning(project, kept),
      // What the whole font is made for says nothing about a few letters of it
      ...(glyphs.length < names.length && { unicodeRanges: undefined, codePageRanges: undefined }),
    },
    omitted: [...everyName].filter((name) => !kept.has(name)),
    features: source,
    warnings: requestWarnings(request),
    report: {
      glyphs,
      omittedGlyphs: names.length - glyphs.length,
      unmappedCodepoints: request.unmappedCodepoints,
      unknownGlyphs: request.unknownGlyphs,
      addedByClosure: glyphs.filter((name) => !request.names.has(name)),
    },
  };
}
