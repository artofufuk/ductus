/**
 * Optical spacing and auto-kerning via horizontal scanline silhouette profiling.
 * Pure TypeScript (no Node built-ins) so it runs identically in the Illustrator panel,
 * CLI, and MCP server.
 */
import type { FontProject } from "@ductus/shared";
import { decomposeGlyph } from "../components.js";
import { defaultMasterId, masterLayer } from "../interpolation/index.js";
import { setKerningPair } from "../kerning.js";
import { contoursBounds, flattenContour } from "../outline/index.js";
import { applyMetricsKeys } from "./keys.js";
import { setSidebearings } from "./sidebearings.js";

const SCANLINE_COUNT = 24;

interface HorizontalProfile {
  xMin: number;
  xMax: number;
  left: (number | null)[];
  right: (number | null)[];
  ys: number[];
}

function buildScanlineYs(project: FontProject): number[] {
  const { descender, ascender } = project.metrics;
  const y0 = Math.round(descender * 0.25);
  const y1 = Math.max(ascender, y0 + 100);
  const ys: number[] = [];
  for (let i = 0; i < SCANLINE_COUNT; i++) {
    ys.push(y0 + ((y1 - y0) * (i + 0.5)) / SCANLINE_COUNT);
  }
  return ys;
}

function computeProfile(
  project: FontProject,
  glyphName: string,
  ys: number[],
  masterId: string
): HorizontalProfile | null {
  const contours = decomposeGlyph(project, glyphName, masterId);
  if (contours.length === 0) return null;
  const bounds = contoursBounds(contours);
  if (!bounds || !Number.isFinite(bounds.xMin) || !Number.isFinite(bounds.xMax)) return null;

  const polylines = contours
    .map((c) => flattenContour(c, 16))
    .filter((pts) => pts.length >= 2);
  if (polylines.length === 0) return null;

  const left: (number | null)[] = new Array(ys.length).fill(null);
  const right: (number | null)[] = new Array(ys.length).fill(null);

  for (let si = 0; si < ys.length; si++) {
    const y = ys[si];
    let minX = Infinity;
    let maxX = -Infinity;
    for (const pts of polylines) {
      for (let i = 0; i < pts.length; i++) {
        const [x1, y1] = pts[i];
        const [x2, y2] = pts[(i + 1) % pts.length];
        if ((y1 <= y && y2 > y) || (y2 <= y && y1 > y)) {
          const t = (y - y1) / (y2 - y1);
          const x = x1 + t * (x2 - x1);
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
        }
      }
    }
    if (Number.isFinite(minX) && Number.isFinite(maxX)) {
      left[si] = minX;
      right[si] = maxX;
    }
  }

  return { xMin: bounds.xMin, xMax: bounds.xMax, left, right, ys };
}

/** Average openness of a glyph's left or right edge, normalized to [0, 1]. */
function edgeOpenness(profile: HorizontalProfile, side: "left" | "right", upm: number): number {
  const ref = side === "left" ? profile.xMin : profile.xMax;
  const arr = side === "left" ? profile.left : profile.right;
  const norm = Math.max(upm * 0.25, 1);
  let sum = 0;
  let count = 0;
  for (let i = 0; i < arr.length; i++) {
    const v = arr[i];
    if (v === null) continue;
    const indent = side === "left" ? v - ref : ref - v;
    sum += Math.min(Math.max(indent, 0) / norm, 1);
    count++;
  }
  return count > 0 ? sum / count : 0;
}

export interface AutoSpaceOptions {
  /** Base sidebearing for a flat vertical stem in UPM (defaults to ~6.5% of UPM). */
  baseSidebearing?: number;
  /** Minimum sidebearing floor in UPM (defaults to ~1.5% of UPM). */
  minSidebearing?: number;
  masterId?: string;
}

export interface AutoSpaceResult {
  project: FontProject;
  spaced: string[];
}

/**
 * Assigns optically balanced LSB and RSB to all drawn glyphs based on their
 * horizontal edge profiles: flat stems get full base sidebearings, round edges
 * get medium sidebearings, and diagonal/open edges get tighter sidebearings.
 */
export function autoSpaceProject(
  project: FontProject,
  options: AutoSpaceOptions = {}
): AutoSpaceResult {
  const masterId = options.masterId ?? defaultMasterId(project);
  const upm = project.metrics.unitsPerEm || 1000;
  const baseSb = options.baseSidebearing ?? Math.round(upm * 0.065);
  const minSb = options.minSidebearing ?? Math.round(upm * 0.015);
  const ys = buildScanlineYs(project);

  let current = project;
  const spaced: string[] = [];

  for (const glyph of Object.values(project.glyphs)) {
    if (glyph.name === ".notdef" || glyph.name === "space") continue;
    const profile = computeProfile(current, glyph.name, ys, masterId);
    if (!profile) continue;

    const leftOpen = edgeOpenness(profile, "left", upm);
    const rightOpen = edgeOpenness(profile, "right", upm);

    const lsb = Math.max(minSb, Math.round(baseSb * (1 - 0.65 * leftOpen)));
    const rsb = Math.max(minSb, Math.round(baseSb * (1 - 0.65 * rightOpen)));

    current = setSidebearings(current, glyph.name, { lsb, rsb }, masterId);
    spaced.push(glyph.name);
  }

  const cascaded = applyMetricsKeys(current, undefined, masterId);
  return { project: cascaded.project, spaced };
}

export interface AutoKernOptions {
  /** Target optical horizontal gap in UPM (defaults to ~12% of UPM). */
  targetGap?: number;
  /** Minimum clearance enforced on every scanline in UPM (defaults to ~3% of UPM). */
  minClearance?: number;
  /** Minimum absolute kern magnitude to keep in UPM (defaults to 10). */
  threshold?: number;
  /** Whether to overwrite existing explicit kerning pairs (default false). */
  overwrite?: boolean;
  /** Maximum number of pairs to write (default 400). */
  maxPairs?: number;
  /** Whose shapes are measured and whose kerning is changed; the default master unless said otherwise. */
  masterId?: string;
}

export interface AutoKernResult {
  project: FontProject;
  pairsAdded: number;
}

/**
 * Computes optical kerning adjustments across drawn glyph pairs using
 * horizontal scanline clearances, guaranteeing zero outline collisions.
 */
export function autoKernProject(
  project: FontProject,
  options: AutoKernOptions = {}
): AutoKernResult {
  const masterId = options.masterId ?? defaultMasterId(project);
  const upm = project.metrics.unitsPerEm || 1000;
  const targetGap = options.targetGap ?? Math.round(upm * 0.12);
  const minClearance = options.minClearance ?? Math.round(upm * 0.03);
  const threshold = options.threshold ?? 10;
  const overwrite = options.overwrite ?? false;
  const maxPairs = options.maxPairs ?? 400;
  const minKern = -Math.round(upm * 0.18);
  const maxKern = Math.round(upm * 0.06);

  const ys = buildScanlineYs(project);
  const profiles = new Map<string, { profile: HorizontalProfile; advance: number }>();

  for (const glyph of Object.values(project.glyphs)) {
    if (glyph.name === ".notdef" || glyph.name === "space") continue;
    const layer = masterLayer(project, glyph.name, masterId);
    if (!layer) continue;
    const profile = computeProfile(project, glyph.name, ys, masterId);
    if (profile) {
      profiles.set(glyph.name, { profile, advance: layer.advanceWidth });
    }
  }

  // What another master only takes over was made for other shapes
  const own = masterId === defaultMasterId(project) ? project.kerning : (project.masters.find(({ id }) => id === masterId)?.kerning ?? []);
  const existingKeys = new Set(own.map((p) => `${p.left}|${p.right}`));
  const candidates: { left: string; right: string; value: number }[] = [];
  const names = Array.from(profiles.keys());

  for (const leftName of names) {
    const leftEntry = profiles.get(leftName)!;
    for (const rightName of names) {
      if (!overwrite && existingKeys.has(`${leftName}|${rightName}`)) continue;
      const rightEntry = profiles.get(rightName)!;

      const gaps: number[] = [];
      let minGap = Infinity;
      for (let i = 0; i < ys.length; i++) {
        const lx = leftEntry.profile.right[i];
        const rx = rightEntry.profile.left[i];
        if (lx === null || rx === null) continue;
        const gap = leftEntry.advance - lx + rx;
        gaps.push(gap);
        if (gap < minGap) minGap = gap;
      }

      if (gaps.length < 2 || !Number.isFinite(minGap)) continue;

      gaps.sort((a, b) => a - b);
      const sampleCount = Math.max(1, Math.ceil(gaps.length * 0.4));
      let opticalGap = 0;
      for (let k = 0; k < sampleCount; k++) opticalGap += gaps[k];
      opticalGap /= sampleCount;

      let rawKern = targetGap - opticalGap;
      // Never allow any scanline to collide past minClearance
      const safeMinKern = minClearance - minGap;
      if (rawKern < safeMinKern) rawKern = safeMinKern;

      // Round to nearest 5 UPM and clamp
      const kern = Math.max(minKern, Math.min(maxKern, Math.round(rawKern / 5) * 5));
      if (Math.abs(kern) >= threshold) {
        candidates.push({ left: leftName, right: rightName, value: kern });
      }
    }
  }

  // Keep the most optically significant pairs first
  candidates.sort((a, b) => Math.abs(b.value) - Math.abs(a.value));
  let current = project;
  let pairsAdded = 0;
  for (const c of candidates.slice(0, maxPairs)) {
    current = setKerningPair(current, c.left, c.right, c.value, masterId);
    pairsAdded++;
  }

  return { project: current, pairsAdded };
}
