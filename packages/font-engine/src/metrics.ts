import type { FontProject, GlyphData, GlyphLayer } from "@ductus/shared";
import { decomposeGlyph } from "./components.js";
import { defaultMasterId, masterLayer } from "./interpolation.js";
import { contoursBounds, transformContours, type BoundingBox } from "./outline.js";

/** Exact bounding box of a glyph (own contours + resolved components) for the given master. */
export function glyphBounds(
  project: FontProject,
  glyphName: string,
  masterId?: string
): BoundingBox | null {
  const contours = decomposeGlyph(project, glyphName, masterId);
  return contoursBounds(contours);
}

/** Returns left sidebearing, right sidebearing, and advance width for a glyph. */
export function getSidebearings(
  project: FontProject,
  glyphName: string,
  masterId?: string
): { lsb: number; rsb: number; advanceWidth: number } {
  const targetMaster = masterId ?? defaultMasterId(project);
  const layer = masterLayer(project, glyphName, targetMaster);
  if (!layer) {
    return { lsb: 0, rsb: 0, advanceWidth: 0 };
  }
  const bounds = glyphBounds(project, glyphName, targetMaster);
  if (!bounds) {
    return { lsb: 0, rsb: 0, advanceWidth: layer.advanceWidth };
  }
  const lsb = bounds.xMin;
  const rsb = layer.advanceWidth - bounds.xMax;
  return { lsb, rsb, advanceWidth: layer.advanceWidth };
}

function updateGlyphLayer(
  project: FontProject,
  glyphName: string,
  masterId: string | undefined,
  updater: (layer: GlyphLayer) => GlyphLayer
): FontProject {
  const glyph = project.glyphs[glyphName];
  if (!glyph) return project;
  const defId = defaultMasterId(project);
  const targetMaster = masterId ?? defId;

  if (targetMaster === defId) {
    const updated = updater({
      advanceWidth: glyph.advanceWidth,
      contours: glyph.contours,
      anchors: glyph.anchors,
      components: glyph.components
    });
    const nextGlyph: GlyphData = {
      ...glyph,
      advanceWidth: updated.advanceWidth,
      contours: updated.contours,
      anchors: updated.anchors,
      components: updated.components ?? []
    };
    return {
      ...project,
      glyphs: {
        ...project.glyphs,
        [glyphName]: nextGlyph
      }
    };
  }

  const existingLayer = glyph.layers?.[targetMaster];
  if (!existingLayer) return project;
  const updated = updater(existingLayer);
  const nextGlyph: GlyphData = {
    ...glyph,
    layers: {
      ...glyph.layers,
      [targetMaster]: updated
    }
  };
  return {
    ...project,
    glyphs: {
      ...project.glyphs,
      [glyphName]: nextGlyph
    }
  };
}

/** Sets left and/or right sidebearings of a glyph immutably. */
export function setSidebearings(
  project: FontProject,
  glyphName: string,
  values: { lsb?: number; rsb?: number },
  masterId?: string
): FontProject {
  const targetMaster = masterId ?? defaultMasterId(project);
  const bounds = glyphBounds(project, glyphName, targetMaster);
  if (!bounds) return project;

  return updateGlyphLayer(project, glyphName, targetMaster, (layer) => {
    let dx = 0;
    let nextContours = layer.contours;
    let nextAnchors = layer.anchors;
    let nextComponents = layer.components ?? [];
    let nextAdvance = layer.advanceWidth;

    if (values.lsb !== undefined) {
      dx = values.lsb - bounds.xMin;
      if (dx !== 0) {
        nextContours = transformContours(layer.contours, [1, 0, 0, 1, dx, 0]);
        nextAnchors = layer.anchors.map((a) => ({ ...a, x: a.x + dx }));
        nextComponents = nextComponents.map((c) => ({ ...c, xOffset: c.xOffset + dx }));
        nextAdvance += dx;
      }
    }

    if (values.rsb !== undefined) {
      const shiftedXMax = bounds.xMax + dx;
      nextAdvance = shiftedXMax + values.rsb;
    }

    return {
      ...layer,
      advanceWidth: nextAdvance,
      contours: nextContours,
      anchors: nextAnchors,
      components: nextComponents
    };
  });
}

/** Sets advance width of a glyph immutably. */
export function setAdvanceWidth(
  project: FontProject,
  glyphName: string,
  width: number,
  masterId?: string
): FontProject {
  return updateGlyphLayer(project, glyphName, masterId, (layer) => ({
    ...layer,
    advanceWidth: width
  }));
}

interface ParsedMetricKey {
  literal?: number;
  refGlyph?: string;
  opposite: boolean;
  op?: "+" | "-" | "*" | "/";
  operand?: number;
}

/**
 * Parses metric key expressions such as:
 *   =H, =|H, =H+10, =O*0.95, =O-5, =|n+10, =50
 */
function parseMetricKey(raw: string): ParsedMetricKey | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  // Strip leading '=' or '=='
  const body = trimmed.replace(/^={1,2}/, "").trim();
  if (!body) return null;

  // Pure numeric literal
  if (/^[+-]?\d+(\.\d+)?$/.test(body)) {
    return { literal: Number(body), opposite: false };
  }

  // Reference expression: optional '|', glyph name, optional operator + number
  const m = /^(\|)?([A-Za-z0-9._]+)\s*(?:([+\-*/])\s*([+-]?\d+(?:\.\d+)?))?$/.exec(body);
  if (!m) return null;

  return {
    opposite: Boolean(m[1]),
    refGlyph: m[2],
    op: m[3] as "+" | "-" | "*" | "/" | undefined,
    operand: m[4] !== undefined ? Number(m[4]) : undefined
  };
}

function evalParsedKey(
  project: FontProject,
  parsed: ParsedMetricKey,
  slot: "lsb" | "rsb" | "width"
): { value: number } | { error: string } {
  if (parsed.literal !== undefined) {
    return { value: Math.round(parsed.literal) };
  }
  const refName = parsed.refGlyph!;
  if (!project.glyphs[refName]) {
    return { error: `Referenced glyph '${refName}' does not exist.` };
  }

  const sb = getSidebearings(project, refName);
  let baseVal: number;
  if (slot === "width") {
    baseVal = sb.advanceWidth;
  } else if (slot === "lsb") {
    baseVal = parsed.opposite ? sb.rsb : sb.lsb;
  } else {
    baseVal = parsed.opposite ? sb.lsb : sb.rsb;
  }

  let result = baseVal;
  if (parsed.op && parsed.operand !== undefined) {
    if (parsed.op === "+") result = baseVal + parsed.operand;
    else if (parsed.op === "-") result = baseVal - parsed.operand;
    else if (parsed.op === "*") result = baseVal * parsed.operand;
    else if (parsed.op === "/") {
      if (parsed.operand === 0) return { error: "Division by zero in metrics key." };
      result = baseVal / parsed.operand;
    }
  }
  return { value: Math.round(result) };
}

/**
 * Applies leftMetricsKey, rightMetricsKey, and widthMetricsKey across the specified
 * glyphs (or all glyphs in the project) in topological dependency order, with cycle detection.
 */
export function applyMetricsKeys(
  project: FontProject,
  glyphNames?: string[]
): { project: FontProject; changed: string[]; errors: { glyph: string; message: string }[] } {
  const targetNames = glyphNames ?? Object.keys(project.glyphs);
  const errors: { glyph: string; message: string }[] = [];
  const parsedMap = new Map<
    string,
    { left?: ParsedMetricKey; right?: ParsedMetricKey; width?: ParsedMetricKey }
  >();
  const deps = new Map<string, Set<string>>();

  // 1. Parse keys and build dependency graph
  for (const name of targetNames) {
    const g = project.glyphs[name];
    if (!g) {
      errors.push({ glyph: name, message: `Glyph '${name}' not found.` });
      continue;
    }
    const entry: { left?: ParsedMetricKey; right?: ParsedMetricKey; width?: ParsedMetricKey } = {};
    const gDeps = new Set<string>();

    const handleKey = (slot: "left" | "right" | "width", raw?: string) => {
      if (!raw || !raw.trim()) return;
      const parsed = parseMetricKey(raw);
      if (!parsed) {
        errors.push({ glyph: name, message: `Invalid ${slot} metrics key '${raw}'.` });
        return;
      }
      entry[slot] = parsed;
      if (parsed.refGlyph) {
        gDeps.add(parsed.refGlyph);
      }
    };

    handleKey("left", g.leftMetricsKey);
    handleKey("right", g.rightMetricsKey);
    handleKey("width", g.widthMetricsKey);

    if (entry.left || entry.right || entry.width) {
      parsedMap.set(name, entry);
      deps.set(name, gDeps);
    }
  }

  // 2. Topological sort with 3-color DFS cycle detection
  const WHITE = 0;
  const GRAY = 1;
  const BLACK = 2;
  const color = new Map<string, number>();
  const cyclic = new Set<string>();
  const order: string[] = [];

  const visit = (node: string, stack: string[]) => {
    const c = color.get(node) ?? WHITE;
    if (c === BLACK) return;
    if (c === GRAY) {
      const cycleStart = stack.indexOf(node);
      const cycleNodes = cycleStart >= 0 ? stack.slice(cycleStart) : [node];
      for (const cn of cycleNodes) {
        if (!cyclic.has(cn)) {
          cyclic.add(cn);
          errors.push({
            glyph: cn,
            message: `Cyclic metrics key dependency involving '${cycleNodes.join(" -> ")} -> ${node}'.`
          });
        }
      }
      return;
    }

    color.set(node, GRAY);
    const nodeDeps = deps.get(node);
    if (nodeDeps) {
      for (const dep of nodeDeps) {
        if (dep === node) {
          if (!cyclic.has(node)) {
            cyclic.add(node);
            errors.push({
              glyph: node,
              message: `Self-referential metrics key on '${node}'.`
            });
          }
          continue;
        }
        if (parsedMap.has(dep)) {
          visit(dep, [...stack, node]);
        }
      }
    }
    color.set(node, BLACK);
    if (!cyclic.has(node)) {
      order.push(node);
    }
  };

  for (const name of parsedMap.keys()) {
    if ((color.get(name) ?? WHITE) === WHITE) {
      visit(name, []);
    }
  }

  // 3. Apply keys in dependency order
  let currentProject = project;
  const changed: string[] = [];

  for (const name of order) {
    const keys = parsedMap.get(name);
    if (!keys) continue;

    const before = getSidebearings(currentProject, name);
    let targetLsb: number | undefined;
    let targetRsb: number | undefined;
    let targetWidth: number | undefined;

    if (keys.left) {
      const res = evalParsedKey(currentProject, keys.left, "lsb");
      if ("error" in res) {
        errors.push({ glyph: name, message: res.error });
      } else {
        targetLsb = res.value;
      }
    }

    if (keys.right) {
      const res = evalParsedKey(currentProject, keys.right, "rsb");
      if ("error" in res) {
        errors.push({ glyph: name, message: res.error });
      } else {
        targetRsb = res.value;
      }
    }

    if (keys.width) {
      const res = evalParsedKey(currentProject, keys.width, "width");
      if ("error" in res) {
        errors.push({ glyph: name, message: res.error });
      } else {
        targetWidth = res.value;
      }
    }

    let nextProject = currentProject;
    if (targetLsb !== undefined || targetRsb !== undefined) {
      nextProject = setSidebearings(nextProject, name, {
        ...(targetLsb !== undefined ? { lsb: targetLsb } : {}),
        ...(targetRsb !== undefined ? { rsb: targetRsb } : {})
      });
    }
    if (targetWidth !== undefined) {
      nextProject = setAdvanceWidth(nextProject, name, targetWidth);
    }

    const after = getSidebearings(nextProject, name);
    if (
      Math.abs(after.lsb - before.lsb) > 1e-6 ||
      Math.abs(after.rsb - before.rsb) > 1e-6 ||
      Math.abs(after.advanceWidth - before.advanceWidth) > 1e-6
    ) {
      changed.push(name);
    }
    currentProject = nextProject;
  }

  return { project: currentProject, changed, errors };
}
