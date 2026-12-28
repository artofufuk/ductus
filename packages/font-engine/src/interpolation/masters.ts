/** The masters of a project, and their layers. */
import { mapValue, normalizeValue, verticalFields } from "@ductus/compiler";
import { outlineOf, withOutlineOf } from "../packed-glyph.js";
import type { DesignAxis, FontProject, GlyphData, GlyphLayer, QADiagnostic } from "@ductus/shared";

/**
 * Returns the ID of the default master (the master located at every axis default,
 * or project.masters[0] if none matches).
 */
export function defaultMasterId({ axes, masters, activeMasterId }: Pick<FontProject, "axes" | "masters" | "activeMasterId">): string {
  if (masters.length === 0) return activeMasterId || "default";
  const atDefault = masters.find(({ location }) => axes.every((axis) => (location[axis.tag] ?? axis.default) === axis.default));
  return (atDefault ?? masters[0]).id;
}

/** The outline of the default master, which a glyph holds itself. */
export function defaultLayer(glyph: GlyphData): GlyphLayer {
  const { advanceWidth, anchors, components } = glyph;
  return withOutlineOf({ advanceWidth, ...verticalFields(glyph), anchors, components }, glyph);
}

/** What holds the drawing of a glyph in a master: the glyph itself for the default one, or else its layer. */
export function masterDrawing(project: FontProject, glyphName: string, masterId: string): GlyphData | GlyphLayer | null {
  const glyph = project.glyphs[glyphName];
  if (!glyph) return null;
  return masterId === defaultMasterId(project) ? glyph : (glyph.layers?.[masterId] ?? null);
}

/**
 * Returns the GlyphLayer for a given glyph and masterId, or null if missing.
 */
export function masterLayer(project: FontProject, glyphName: string, masterId: string): GlyphLayer | null {
  const glyph = project.glyphs[glyphName];
  if (!glyph) return null;
  return masterId === defaultMasterId(project) ? defaultLayer(glyph) : (glyph.layers?.[masterId] ?? null);
}

/**
 * Normalizes a user-space design location to [-1, 1] per OpenType fvar and avar semantics.
 */
export function normalizeLocation(location: Record<string, number>, axes: DesignAxis[]): Record<string, number> {
  return Object.fromEntries(
    axes.map(({ tag, min, default: def, max, map }) => {
      const value = Math.max(min, Math.min(max, location[tag] ?? def));
      return [tag, mapValue(map, normalizeValue(value, min, def, max))];
    })
  );
}

/** Differences between the outline of one master and the default one. */
function compareLayers(glyphName: string, masterId: string, base: GlyphLayer, layer: GlyphLayer): QADiagnostic[] {
  const baseContours = outlineOf(base);
  const layerContours = outlineOf(layer);
  const contourCount = baseContours.length;
  if (layerContours.length !== contourCount) {
    const message = `Master '${masterId}' has ${layerContours.length} contours vs default ${contourCount}.`;
    return [{ code: "MASTER_CONTOUR_MISMATCH", severity: "error", glyphName, message }];
  }
  return baseContours.flatMap(({ nodes: expected }, contourIndex): QADiagnostic[] => {
    const { nodes } = layerContours[contourIndex];
    const contour = `Master '${masterId}' contour #${contourIndex}`;
    if (nodes.length !== expected.length) {
      const message = `${contour} has ${nodes.length} nodes vs default ${expected.length}.`;
      return [{ code: "MASTER_NODE_MISMATCH", severity: "error", glyphName, contourIndex, message }];
    }
    return expected.flatMap(({ degree }, nodeIndex): QADiagnostic[] => {
      if (nodes[nodeIndex].degree === degree) return [];
      const message = `${contour} node #${nodeIndex} has degree ${nodes[nodeIndex].degree} vs default ${degree}.`;
      return [{ code: "MASTER_SEGMENT_MISMATCH", severity: "error", glyphName, contourIndex, nodeIndex, message }];
    });
  });
}

function compareAnchors(glyphName: string, masterId: string, base: GlyphLayer, layer: GlyphLayer): QADiagnostic[] {
  const expected = new Set(base.anchors.map(({ name }) => name));
  const actual = new Set(layer.anchors.map(({ name }) => name));
  const missing = [...expected].filter((name) => !actual.has(name));
  const extra = [...actual].filter((name) => !expected.has(name));
  if (missing.length === 0 && extra.length === 0) return [];
  const message = `Master '${masterId}' anchors differ from default (missing: [${missing.join(", ")}], extra: [${extra.join(", ")}]).`;
  return [{ code: "MASTER_ANCHOR_MISMATCH", severity: "warning", glyphName, message }];
}

/**
 * Checks interpolation compatibility across all masters for a glyph.
 */
export function checkCompatibility(project: FontProject, glyphName: string): QADiagnostic[] {
  const glyph = project.glyphs[glyphName];
  if (!glyph?.layers) return [];
  const defaultId = defaultMasterId(project);
  return Object.entries(glyph.layers).flatMap(([masterId, layer]) =>
    masterId === defaultId
      ? []
      : [...compareLayers(glyphName, masterId, glyph, layer), ...compareAnchors(glyphName, masterId, glyph, layer)]
  );
}

/** Alias kept for backwards compatibility. */
export const auditMasterCompatibility = checkCompatibility;
