import type {
  DesignAxis,
  FontMaster,
  FontProject,
  FontVerticalMetrics,
  GlyphAnchor,
  GlyphComponent,
  GlyphContour,
  GlyphData,
  GlyphLayer,
  GlyphNode,
  QADiagnostic
} from "@ductus/shared";

/**
 * Returns the ID of the default master (the master located at every axis default,
 * or project.masters[0] if none matches).
 */
export function defaultMasterId(project: FontProject): string {
  if (project.masters.length === 0) {
    return project.activeMasterId || "default";
  }
  if (project.axes.length > 0) {
    const match = project.masters.find((m) =>
      project.axes.every((axis) => (m.location[axis.tag] ?? axis.default) === axis.default)
    );
    if (match) return match.id;
  }
  return project.masters[0].id;
}

/**
 * Returns the GlyphLayer for a given glyph and masterId, or null if missing.
 */
export function masterLayer(
  project: FontProject,
  glyphName: string,
  masterId: string
): GlyphLayer | null {
  const glyph = project.glyphs[glyphName];
  if (!glyph) return null;
  if (masterId === defaultMasterId(project)) {
    return {
      advanceWidth: glyph.advanceWidth,
      contours: glyph.contours,
      anchors: glyph.anchors,
      components: glyph.components
    };
  }
  return glyph.layers?.[masterId] ?? null;
}

/**
 * Checks interpolation compatibility across all masters for a glyph.
 */
export function checkCompatibility(project: FontProject, glyphName: string): QADiagnostic[] {
  const glyph = project.glyphs[glyphName];
  if (!glyph || !glyph.layers) return [];
  const diagnostics: QADiagnostic[] = [];
  const defId = defaultMasterId(project);
  const baseAnchorNames = new Set(glyph.anchors.map((a) => a.name));

  for (const [masterId, layer] of Object.entries(glyph.layers)) {
    if (masterId === defId) continue;

    if (layer.contours.length !== glyph.contours.length) {
      diagnostics.push({
        code: "MASTER_CONTOUR_MISMATCH",
        severity: "error",
        glyphName,
        message: `Master '${masterId}' has ${layer.contours.length} contours vs default ${glyph.contours.length}.`
      });
    } else {
      for (let ci = 0; ci < glyph.contours.length; ci++) {
        const baseC = glyph.contours[ci];
        const masterC = layer.contours[ci];
        if (masterC.nodes.length !== baseC.nodes.length) {
          diagnostics.push({
            code: "MASTER_NODE_MISMATCH",
            severity: "error",
            glyphName,
            contourIndex: ci,
            message: `Master '${masterId}' contour #${ci} has ${masterC.nodes.length} nodes vs default ${baseC.nodes.length}.`
          });
          continue;
        }
        for (let ni = 0; ni < baseC.nodes.length; ni++) {
          if (masterC.nodes[ni].degree !== baseC.nodes[ni].degree) {
            diagnostics.push({
              code: "MASTER_SEGMENT_MISMATCH",
              severity: "error",
              glyphName,
              contourIndex: ci,
              nodeIndex: ni,
              message: `Master '${masterId}' contour #${ci} node #${ni} has degree ${masterC.nodes[ni].degree} vs default ${baseC.nodes[ni].degree}.`
            });
          }
        }
      }
    }

    const layerAnchorNames = new Set(layer.anchors.map((a) => a.name));
    const missingAnchors = [...baseAnchorNames].filter((n) => !layerAnchorNames.has(n));
    const extraAnchors = [...layerAnchorNames].filter((n) => !baseAnchorNames.has(n));
    if (missingAnchors.length > 0 || extraAnchors.length > 0) {
      diagnostics.push({
        code: "MASTER_ANCHOR_MISMATCH",
        severity: "warning",
        glyphName,
        message: `Master '${masterId}' anchors differ from default (missing: [${missingAnchors.join(", ")}], extra: [${extraAnchors.join(", ")}]).`
      });
    }
  }

  return diagnostics;
}

/** Alias kept for backwards compatibility. */
export const auditMasterCompatibility = checkCompatibility;

/**
 * Normalizes a user-space design location to [-1, 1] per OpenType fvar semantics.
 */
export function normalizeLocation(
  location: Record<string, number>,
  axes: DesignAxis[]
): Record<string, number> {
  const result: Record<string, number> = {};
  for (const axis of axes) {
    const raw = location[axis.tag] ?? axis.default;
    const clamped = Math.max(axis.min, Math.min(axis.max, raw));
    if (clamped < axis.default) {
      result[axis.tag] =
        axis.default === axis.min ? 0 : (clamped - axis.default) / (axis.default - axis.min);
    } else if (clamped > axis.default) {
      result[axis.tag] =
        axis.max === axis.default ? 0 : (clamped - axis.default) / (axis.max - axis.default);
    } else {
      result[axis.tag] = 0;
    }
  }
  return result;
}

interface AxisTent {
  min: number;
  peak: number;
  max: number;
}

type Support = Record<string, AxisTent>;

function nonZeroAxes(loc: Record<string, number>): string[] {
  return Object.entries(loc)
    .filter(([, v]) => Math.abs(v) > 1e-9)
    .map(([k]) => k)
    .sort();
}

function supportScalar(loc: Record<string, number>, support: Support): number {
  let scalar = 1;
  for (const [axis, { min, peak, max }] of Object.entries(support)) {
    if (peak === 0) continue;
    const v = loc[axis] ?? 0;
    if (v === peak) continue;
    if (v <= min || v >= max) return 0;
    if (v < peak) {
      scalar *= (v - min) / (peak - min);
    } else {
      scalar *= (max - v) / (max - peak);
    }
  }
  return scalar;
}

/**
 * fontTools VariationModel: given normalized master locations, computes
 * sorted master order and linear weights for evaluating any target location.
 */
function computeVariationWeights(
  masterNormLocs: Record<string, number>[],
  targetNormLoc: Record<string, number>
): number[] {
  const count = masterNormLocs.length;
  if (count === 0) return [];
  if (count === 1) return [1];

  // Sort indices by number of non-zero axes (default master first), then axis names
  const order = Array.from({ length: count }, (_, i) => i).sort((a, b) => {
    const nzA = nonZeroAxes(masterNormLocs[a]);
    const nzB = nonZeroAxes(masterNormLocs[b]);
    if (nzA.length !== nzB.length) return nzA.length - nzB.length;
    const keyA = nzA.join(",");
    const keyB = nzB.join(",");
    if (keyA !== keyB) return keyA < keyB ? -1 : 1;
    // Tie-break by L1 norm
    const sumA = nzA.reduce((acc, k) => acc + Math.abs(masterNormLocs[a][k]), 0);
    const sumB = nzB.reduce((acc, k) => acc + Math.abs(masterNormLocs[b][k]), 0);
    return sumA - sumB;
  });

  // Compute tent supports for each master in sorted order
  const supports: Support[] = [];
  for (let i = 0; i < order.length; i++) {
    const loc = masterNormLocs[order[i]];
    const nz = nonZeroAxes(loc);
    const box: Support = {};
    for (const axis of nz) {
      const peak = loc[axis];
      box[axis] = peak > 0 ? { min: 0, peak, max: 1 } : { min: -1, peak, max: 0 };
    }

    // Tighten support against other masters sharing the same non-zero axis subspace
    for (let j = 0; j < order.length; j++) {
      if (i === j) continue;
      const other = masterNormLocs[order[j]];
      const otherNz = nonZeroAxes(other);
      if (otherNz.length === 0) continue;
      // Only tighten when other's non-zero axes are a subset of loc's non-zero axes
      if (!otherNz.every((a) => nz.includes(a))) continue;
      // If multi-axis, only tighten along an axis if all other axes match
      for (const axis of nz) {
        const otherVal = other[axis] ?? 0;
        const peak = loc[axis];
        if (otherVal === 0 || otherVal === peak) continue;
        // Check other axes agree
        const sameOtherAxes = nz.every((a) => a === axis || Math.abs((other[a] ?? 0) - loc[a]) < 1e-9);
        if (!sameOtherAxes && otherNz.length !== 1) continue;
        if (sameOtherAxes) {
          if (peak > 0 && otherVal > 0) {
            if (otherVal < peak) box[axis].min = Math.max(box[axis].min, otherVal);
            else box[axis].max = Math.min(box[axis].max, otherVal);
          } else if (peak < 0 && otherVal < 0) {
            if (otherVal > peak) box[axis].max = Math.min(box[axis].max, otherVal);
            else box[axis].min = Math.max(box[axis].min, otherVal);
          }
        }
      }
    }

    supports.push(box);
  }

  // Delta decomposition: delta[i] = val[i] - sum_{j < i} scalar(loc[i], support[j]) * delta[j]
  // We express delta[i] as a linear combination of original master values: deltaRow[i][k]
  const deltaRows: number[][] = [];
  for (let i = 0; i < order.length; i++) {
    const row = new Array<number>(count).fill(0);
    row[order[i]] = 1;
    const locI = masterNormLocs[order[i]];
    for (let j = 0; j < i; j++) {
      const s = supportScalar(locI, supports[j]);
      if (s === 0) continue;
      const prevRow = deltaRows[j];
      for (let k = 0; k < count; k++) {
        row[k] -= s * prevRow[k];
      }
    }
    deltaRows.push(row);
  }

  // Target value = sum_i scalar(target, support[i]) * delta[i]
  const weights = new Array<number>(count).fill(0);
  for (let i = 0; i < order.length; i++) {
    const s = supportScalar(targetNormLoc, supports[i]);
    if (s === 0) continue;
    const row = deltaRows[i];
    for (let k = 0; k < count; k++) {
      weights[k] += s * row[k];
    }
  }

  return weights;
}

function isLayerCompatible(base: GlyphLayer, other: GlyphLayer): boolean {
  if (base.contours.length !== other.contours.length) return false;
  for (let ci = 0; ci < base.contours.length; ci++) {
    if (base.contours[ci].nodes.length !== other.contours[ci].nodes.length) return false;
  }
  return true;
}

/**
 * Interpolates a glyph at the given user-space location using fontTools VariationModel semantics.
 */
export function interpolateGlyph(
  project: FontProject,
  glyphName: string,
  location: Record<string, number>
): GlyphLayer | null {
  const defId = defaultMasterId(project);
  const baseLayer = masterLayer(project, glyphName, defId);
  if (!baseLayer) return null;

  if (project.axes.length === 0 || project.masters.length <= 1) {
    return {
      advanceWidth: baseLayer.advanceWidth,
      contours: baseLayer.contours.map((c) => ({
        closed: c.closed,
        nodes: c.nodes.map((n) => ({ ...n }))
      })),
      anchors: baseLayer.anchors.map((a) => ({ ...a })),
      components: (baseLayer.components ?? []).map((c) => ({ ...c }))
    };
  }

  const participating: { master: FontMaster; layer: GlyphLayer; normLoc: Record<string, number> }[] =
    [];

  for (const master of project.masters) {
    const layer = masterLayer(project, glyphName, master.id);
    if (!layer) continue;
    if (master.id !== defId && !isLayerCompatible(baseLayer, layer)) continue;
    participating.push({
      master,
      layer,
      normLoc: normalizeLocation(master.location, project.axes)
    });
  }

  if (participating.length === 0) return null;

  const targetNorm = normalizeLocation(location, project.axes);
  const weights = computeVariationWeights(
    participating.map((p) => p.normLoc),
    targetNorm
  );

  // Interpolate advanceWidth
  let advanceWidth = 0;
  for (let k = 0; k < participating.length; k++) {
    advanceWidth += weights[k] * participating[k].layer.advanceWidth;
  }

  // Interpolate contours
  const contours: GlyphContour[] = baseLayer.contours.map((baseC, ci) => {
    const nodes: GlyphNode[] = baseC.nodes.map((baseN, ni) => {
      let x = 0;
      let y = 0;
      let inX = 0;
      let inY = 0;
      let outX = 0;
      let outY = 0;
      for (let k = 0; k < participating.length; k++) {
        const w = weights[k];
        const mn = participating[k].layer.contours[ci].nodes[ni];
        x += w * mn.x;
        y += w * mn.y;
        inX += w * mn.inX;
        inY += w * mn.inY;
        outX += w * mn.outX;
        outY += w * mn.outY;
      }
      return {
        x,
        y,
        inX,
        inY,
        outX,
        outY,
        degree: baseN.degree,
        ...(baseN.smooth !== undefined ? { smooth: baseN.smooth } : {})
      };
    });
    return { closed: baseC.closed, nodes };
  });

  // Interpolate anchors (by name)
  const anchors: GlyphAnchor[] = baseLayer.anchors.map((baseA) => {
    let x = 0;
    let y = 0;
    for (let k = 0; k < participating.length; k++) {
      const w = weights[k];
      const match = participating[k].layer.anchors.find((a) => a.name === baseA.name) ?? baseA;
      x += w * match.x;
      y += w * match.y;
    }
    return { name: baseA.name, x, y };
  });

  // Interpolate components (when counts and baseGlyph match)
  const baseComps = baseLayer.components ?? [];
  const components: GlyphComponent[] = baseComps.map((baseComp, ci) => {
    let xOffset = 0;
    let yOffset = 0;
    let xScale = 0;
    let yScale = 0;
    let xyScale = 0;
    let yxScale = 0;
    let hasTransform = false;

    for (let k = 0; k < participating.length; k++) {
      const w = weights[k];
      const comps = participating[k].layer.components ?? [];
      const mc = comps[ci] && comps[ci].baseGlyph === baseComp.baseGlyph ? comps[ci] : baseComp;
      xOffset += w * mc.xOffset;
      yOffset += w * mc.yOffset;
      xScale += w * (mc.xScale ?? 1);
      yScale += w * (mc.yScale ?? 1);
      xyScale += w * (mc.xyScale ?? 0);
      yxScale += w * (mc.yxScale ?? 0);
      if (
        mc.xScale !== undefined ||
        mc.yScale !== undefined ||
        mc.xyScale !== undefined ||
        mc.yxScale !== undefined
      ) {
        hasTransform = true;
      }
    }

    return {
      baseGlyph: baseComp.baseGlyph,
      xOffset,
      yOffset,
      ...(hasTransform ? { xScale, yScale, xyScale, yxScale } : {})
    };
  });

  return {
    advanceWidth,
    contours,
    anchors,
    components
  };
}

/**
 * Instantiates a static single-master FontProject at the specified design-space location.
 */
export function instantiateProject(
  project: FontProject,
  location: Record<string, number>,
  styleName?: string
): FontProject {
  const targetNorm = normalizeLocation(location, project.axes);
  const masterNormLocs = project.masters.map((m) => normalizeLocation(m.location, project.axes));
  const weights =
    project.masters.length > 0
      ? computeVariationWeights(masterNormLocs, targetNorm)
      : [];

  // Interpolate vertical metrics
  let metrics: FontVerticalMetrics = { ...project.metrics };
  if (project.masters.length > 0 && weights.length === project.masters.length) {
    const interpNum = (getter: (m: FontVerticalMetrics) => number) =>
      Math.round(
        project.masters.reduce((acc, m, i) => acc + weights[i] * getter(m.metrics), 0)
      );
    const interpFloat = (getter: (m: FontVerticalMetrics) => number) =>
      project.masters.reduce((acc, m, i) => acc + weights[i] * getter(m.metrics), 0);
    metrics = {
      unitsPerEm: project.metrics.unitsPerEm,
      ascender: interpNum((m) => m.ascender),
      descender: interpNum((m) => m.descender),
      capHeight: interpNum((m) => m.capHeight),
      xHeight: interpNum((m) => m.xHeight),
      baseline: interpNum((m) => m.baseline),
      italicAngle: interpFloat((m) => m.italicAngle),
      lineGap: interpNum((m) => m.lineGap)
    };
  }

  const nextStyle = styleName ?? project.styleName;
  const safeFamily = project.familyName.replace(/[^A-Za-z0-9]/g, "");
  const safeStyle = nextStyle.replace(/[^A-Za-z0-9]/g, "");
  const nextPostscript = `${safeFamily}-${safeStyle || "Regular"}`;

  const nextGlyphs: Record<string, GlyphData> = {};
  for (const [name, glyph] of Object.entries(project.glyphs)) {
    const interp = interpolateGlyph(project, name, location);
    if (interp) {
      nextGlyphs[name] = {
        ...glyph,
        advanceWidth: Math.round(interp.advanceWidth),
        contours: interp.contours,
        anchors: interp.anchors,
        components: interp.components ?? [],
        layers: undefined
      };
    } else {
      nextGlyphs[name] = {
        ...glyph,
        layers: undefined
      };
    }
  }

  const staticMasterId = "static";
  const staticMaster: FontMaster = {
    id: staticMasterId,
    name: nextStyle,
    location: { ...location },
    metrics
  };

  return {
    ...project,
    styleName: nextStyle,
    postscriptName: nextPostscript,
    metrics,
    axes: [],
    masters: [staticMaster],
    activeMasterId: staticMasterId,
    instances: undefined,
    glyphs: nextGlyphs
  };
}
