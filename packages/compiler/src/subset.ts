/**
 * Font subsetting: reduces a FontProject to the glyphs a set of characters
 * and glyph names needs, before it is compiled.
 *
 * The closure keeps `.notdef` and `space` (the compiler always writes both), the glyphs the requested code points map to,
 * the requested glyphs, every glyph they use as a component (in any master,
 * recursively) and, while features are kept, every glyph a GSUB substitution
 * can make from kept glyphs, repeated until nothing changes (a ligature only
 * when all its components are kept). Kerning pairs and classes, anchors and
 * feature rules that mention a glyph left out are pruned afterwards, so the
 * compiled font holds no empty lookup, class or coverage.
 */
import type { FontProject, GlyphData, KerningClasses } from "@ductus/shared";
import { compileFeaLayout } from "./fea/index.js";
import { resolveOrderedGlyphs } from "./glyf.js";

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

function codepointsOf(g: GlyphData): number[] {
  const out: number[] = [];
  if (typeof g.unicode === "number") out.push(g.unicode);
  for (const u of g.unicodes ?? []) out.push(u);
  return out;
}

function componentNames(g: GlyphData): string[] {
  const names = (g.components ?? []).map((c) => c.baseGlyph);
  for (const layer of Object.values(g.layers ?? {})) {
    for (const c of layer.components ?? []) names.push(c.baseGlyph);
  }
  return names;
}

/**
 * Reduces `project` to the glyphs `subset` asks for and their closure.
 * `features` is the feature source the font would be compiled with; GSUB
 * closure comes from it. Throws when the caller asked for characters or
 * glyphs and none of them is in the font.
 */
export function subsetProject(project: FontProject, subset: SubsetOptions, features?: string): SubsetResult {
  const warnings: string[] = [];
  const keepFeatures = subset.keepFeatures ?? true;
  const ordered = resolveOrderedGlyphs(project);
  const exported = new Set(ordered.map((g) => g.name));

  const byCodepoint = new Map<number, string>();
  for (const g of ordered) {
    for (const cp of codepointsOf(g)) if (!byCodepoint.has(cp)) byCodepoint.set(cp, g.name);
  }

  // The compiler always writes .notdef and space (synthesized when missing).
  const requested = new Set<string>([".notdef", "space"]);
  const unmappedCodepoints: number[] = [];
  const unknownGlyphs: string[] = [];
  for (const cp of subset.codepoints ?? []) {
    const name = Number.isInteger(cp) ? byCodepoint.get(cp) : undefined;
    if (name === undefined) {
      if (!unmappedCodepoints.includes(cp)) unmappedCodepoints.push(cp);
    } else {
      requested.add(name);
    }
  }
  for (const name of subset.glyphs ?? []) {
    if (exported.has(name)) requested.add(name);
    else if (!unknownGlyphs.includes(name)) unknownGlyphs.push(name);
  }
  if (unmappedCodepoints.length > 0) {
    const list = unmappedCodepoints.map((cp) => (Number.isInteger(cp) && cp >= 0 ? `U+${cp.toString(16).toUpperCase().padStart(4, "0")}` : String(cp)));
    warnings.push(`Subset: no glyph maps ${list.join(", ")}; left out`);
  }
  if (unknownGlyphs.length > 0) {
    warnings.push(`Subset: ${unknownGlyphs.map((n) => `'${n}'`).join(", ")} ${unknownGlyphs.length === 1 ? "is" : "are"} not an exported glyph of the font; left out`);
  }
  const askedFor = (subset.codepoints?.length ?? 0) + (subset.glyphs?.length ?? 0) > 0;
  const always = new Set([".notdef", "space"]);
  if (askedFor && [...requested].every((n) => always.has(n)) && !(subset.glyphs ?? []).some((n) => always.has(n)) && !(subset.codepoints ?? []).includes(0x20)) {
    throw new Error("Subset: none of the requested characters or glyphs is in the font");
  }

  // Closure over components (all glyphs, exported or not) and GSUB outputs.
  const kept = new Set(requested);
  const addComponents = (start: Iterable<string>) => {
    const stack = [...start];
    while (stack.length > 0) {
      const g = project.glyphs[stack.pop()!];
      if (!g) continue;
      for (const c of componentNames(g)) {
        if (!kept.has(c) && project.glyphs[c]) {
          kept.add(c);
          stack.push(c);
        }
      }
    }
  };
  addComponents(kept);

  let substitutions: { input: number[]; output: number[] }[] = [];
  const idToName = ordered.map((g) => g.name);
  if (keepFeatures && features !== undefined) {
    const ids = new Map(ordered.map((g, i) => [g.name, i] as [string, number]));
    substitutions = compileFeaLayout(features, ids).substitutions;
  }
  for (let changed = substitutions.length > 0; changed; ) {
    changed = false;
    const added: string[] = [];
    for (const s of substitutions) {
      if (!s.input.every((g) => kept.has(idToName[g]))) continue;
      for (const g of s.output) {
        const name = idToName[g];
        if (!kept.has(name)) {
          kept.add(name);
          added.push(name);
          changed = true;
        }
      }
    }
    addComponents(added);
  }

  // Prune the project. Non-exported glyphs stay only as components.
  // As fontTools' subsetter: a glyph asked for by name keeps its code points,
  // any other glyph only the requested ones.
  const byName = new Set([".notdef", "space", ...(subset.glyphs ?? [])]);
  const wanted = new Set(subset.codepoints ?? []);
  const glyphs: Record<string, GlyphData> = {};
  for (const [name, g] of Object.entries(project.glyphs)) {
    if (!kept.has(name)) continue;
    const cps = codepointsOf(g);
    if (byName.has(name) || cps.every((cp) => wanted.has(cp))) {
      glyphs[name] = g;
      continue;
    }
    const left = cps.filter((cp) => wanted.has(cp));
    glyphs[name] = { ...g, unicode: left[0] ?? null, unicodes: left.length > 1 ? left.slice(1) : undefined };
  }
  const keptExported = ordered.filter((g) => kept.has(g.name)).map((g) => g.name);
  const omitted = ordered.filter((g) => !kept.has(g.name)).map((g) => g.name);
  for (const name of Object.keys(project.glyphs)) if (!kept.has(name) && !exported.has(name)) omitted.push(name);

  const pruneClasses = (classes: Record<string, string[]>) => {
    const out: Record<string, string[]> = {};
    for (const [cls, members] of Object.entries(classes)) {
      const left = members.filter((m) => kept.has(m));
      if (left.length > 0) out[cls] = left;
    }
    return out;
  };
  const kerningClasses: KerningClasses = {
    left: pruneClasses(project.kerningClasses?.left ?? {}),
    right: pruneClasses(project.kerningClasses?.right ?? {}),
  };
  const sideKept = (side: string, classes: Record<string, string[]>, original: Record<string, string[]>) =>
    side in original ? side in classes : kept.has(side);
  const kerning = (project.kerning ?? []).filter(
    (p) =>
      sideKept(p.left, kerningClasses.left, project.kerningClasses?.left ?? {}) &&
      sideKept(p.right, kerningClasses.right, project.kerningClasses?.right ?? {})
  );

  const pruned: FontProject = {
    ...project,
    glyphs,
    glyphOrder: project.glyphOrder?.filter((n) => kept.has(n)),
    kerning,
    kerningClasses,
  };

  const addedByClosure = keptExported.filter((n) => !requested.has(n));
  return {
    project: pruned,
    omitted,
    features: keepFeatures ? features : undefined,
    warnings,
    report: {
      glyphs: keptExported,
      omittedGlyphs: ordered.length - keptExported.length,
      unmappedCodepoints,
      unknownGlyphs,
      addedByClosure,
    },
  };
}
