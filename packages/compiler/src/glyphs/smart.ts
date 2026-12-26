/**
 * Smart parts: a glyph such as `_part.arch` with others beside it that show its
 * extremes, `_part.arch.Width` and `_part.arch.Height`. A component of it says
 * how far it goes towards each of them, so that one drawing serves an n, an m
 * and an h. The extremes are glyphs like others and are drawn in every master.
 */
import type { FontProject, GlyphComponent, GlyphContour, GlyphData, GlyphLayer, GlyphNode } from "@ductus/shared";

/** The names of the axes that a part has. */
export function smartAxes(glyphs: Readonly<Record<string, unknown>>, part: string): string[] {
  if (!part.startsWith("_") || !glyphs[part]) return [];
  const start = `${part}.`;
  return Object.keys(glyphs).flatMap((name) => (name.startsWith(start) && !name.includes(".", start.length) && name.length > start.length ? [name.slice(start.length)] : [])).sort();
}

const COORDINATES = ["x", "y", "inX", "inY", "outX", "outY"] as const;

export function sameNodes(a: readonly GlyphContour[], b: readonly GlyphContour[]): boolean {
  return a.length === b.length && a.every(({ nodes }, i) => nodes.length === b[i].nodes.length && nodes.every(({ degree }, k) => degree === b[i].nodes[k].degree));
}

/** The outline of a part with its settings, or null when there is no such glyph. An extreme with other nodes is passed over. */
export function smartLayer(layerOf: (name: string) => GlyphLayer | null, part: string, settings: Readonly<Record<string, number>> | undefined): GlyphLayer | null {
  const base = layerOf(part);
  if (!base || !settings) return base;
  const moves = Object.entries(settings).flatMap(([axis, amount]) => {
    const extreme = amount !== 0 && Number.isFinite(amount) ? layerOf(`${part}.${axis}`) : null;
    return extreme && sameNodes(base.contours, extreme.contours) ? [{ amount, extreme }] : [];
  });
  if (moves.length === 0) return base;
  const contours = base.contours.map((contour, c): GlyphContour => ({
    ...contour,
    nodes: contour.nodes.map((node, n): GlyphNode => {
      const moved = { ...node };
      for (const key of COORDINATES) moved[key] = moves.reduce((sum, { amount, extreme }) => sum + amount * (extreme.contours[c].nodes[n][key] - node[key]), node[key]);
      return moved;
    }),
  }));
  return { ...base, contours };
}

const isSmart = ({ smart }: GlyphComponent) => smart !== undefined && Object.values(smart).some((amount) => amount !== 0);

/** The project with a hidden glyph for every use of a part that has settings. */
export function withSmartParts(project: FontProject): FontProject {
  const uses = Object.values(project.glyphs).filter(({ components, layers = {} }) => [components, ...Object.values(layers).map((layer) => layer.components ?? [])].some((own) => own.some(isSmart)));
  if (uses.length === 0) return project;
  const glyphs = { ...project.glyphs };
  const layerIn = (id: string | null) => (name: string): GlyphLayer | null => {
    const glyph = project.glyphs[name];
    return glyph ? ((id !== null && glyph.layers?.[id]) || glyph) : null;
  };
  const ids = [...new Set(project.masters.map(({ id }) => id))];
  for (const glyph of uses) {
    const names = glyph.components.map((component, i) => {
      const own = [glyph.components, ...Object.values(glyph.layers ?? {}).map((layer) => layer.components ?? [])].map((list) => list[i]);
      if (!project.glyphs[component.baseGlyph] || !own.some((one) => one && isSmart(one))) return null;
      let name = `_smart.${glyph.name}.${i}`;
      while (glyphs[name]) name += "_";
      const layerOf = (id: string | null, layer: Pick<GlyphLayer, "components">): GlyphLayer => {
        const { advanceWidth, contours, components } = smartLayer(layerIn(id), component.baseGlyph, layer.components?.[i]?.smart)!;
        return { advanceWidth, contours, components: components ?? [], anchors: [] };
      };
      const layers = Object.fromEntries(ids.flatMap((id) => (glyph.layers?.[id] ? [[id, layerOf(id, glyph.layers[id])]] : [])));
      const part: GlyphData = { name, unicode: null, status: "draft", export: false, ...layerOf(null, glyph), components: glyphs[component.baseGlyph].components, layers };
      glyphs[name] = part;
      return name;
    });
    const placed = (components: readonly GlyphComponent[]) => components.map(({ smart: _settings, ...component }, i) => ({ ...component, baseGlyph: names[i] ?? component.baseGlyph }));
    glyphs[glyph.name] = {
      ...glyph,
      components: placed(glyph.components),
      ...(glyph.layers && { layers: Object.fromEntries(Object.entries(glyph.layers).map(([id, layer]) => [id, layer.components ? { ...layer, components: placed(layer.components) } : layer])) }),
    };
  }
  return { ...project, glyphs };
}
