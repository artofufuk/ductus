/**
 * Optical spacing and auto-kerning via horizontal scanline silhouette profiling.
 * Pure TypeScript (no Node built-ins) so it runs identically in the Illustrator panel,
 * CLI, and MCP server.
 */
import type { FontProject, GlyphData, GlyphLayer } from "@ductus/shared";
import { defaultMasterId, masterDrawing } from "../interpolation/index.js";
import { classIndexOf, setGlyphClass, setKerningPairs } from "../kerning.js";
import { contoursBounds, flattenContour } from "../outline/index.js";
import { hasOutline } from "../packed-glyph.js";
import { applyMetricsKeys } from "./keys.js";
import { partsFirst, spacingContours, SpacingEdit } from "./sidebearings.js";

const SCANLINE_COUNT = 24;

interface HorizontalProfile {
  xMin: number;
  xMax: number;
  left: (number | null)[];
  right: (number | null)[];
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
  // Upright, as italics are spaced: the room between two letters is the same at every height
  const contours = spacingContours(project, glyphName, masterId);
  if (contours.length === 0) return null;
  const bounds = contoursBounds(contours);
  if (!bounds || !Number.isFinite(bounds.xMin) || !Number.isFinite(bounds.xMax)) return null;

  const left: (number | null)[] = new Array(ys.length).fill(null);
  const right: (number | null)[] = new Array(ys.length).fill(null);
  let hasSegments = false;
  // Visit each flattened segment once, only at the sample heights it crosses.
  // Include its lower end and exclude its upper end, also for descending edges.
  for (const contour of contours) {
    const pts = flattenContour(contour, 16);
    if (pts.length < 2) continue;
    hasSegments = true;
    for (let i = 0; i < pts.length; i++) {
      const [x1, y1] = pts[i];
      const [x2, y2] = pts[(i + 1) % pts.length];
      if (y1 === y2) continue;
      const low = Math.min(y1, y2);
      const high = Math.max(y1, y2);
      let start = 0;
      let end = ys.length;
      while (start < end) {
        const mid = (start + end) >>> 1;
        if (ys[mid] < low) start = mid + 1;
        else end = mid;
      }
      for (let si = start; si < ys.length && ys[si] < high; si++) {
        const t = (ys[si] - y1) / (y2 - y1);
        const x = x1 + t * (x2 - x1);
        if (x < (left[si] ?? Infinity)) left[si] = x;
        if (x > (right[si] ?? -Infinity)) right[si] = x;
      }
    }
  }
  if (!hasSegments) return null;
  for (let i = 0; i < ys.length; i++) {
    if (!Number.isFinite(left[i]) || !Number.isFinite(right[i])) left[i] = right[i] = null;
  }

  return { xMin: bounds.xMin, xMax: bounds.xMax, left, right };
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
  /** Only these letters, all of them unless said otherwise. Figures that share a width change together or not at all. */
  names?: readonly string[];
}

export interface AutoSpaceResult {
  project: FontProject;
  spaced: string[];
  keptMarks: number;
  keptTabular: boolean;
}

const MARK_CHAR = /^\p{M}$/u;
/** Letters and figures that take room of their own; a modifier letter may have none. */
const LETTER = /^[\p{Lu}\p{Ll}\p{Lt}\p{Lo}\p{Nd}]$/u;
const DIGIT_NAMES = new Set(["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"]);

/** The character of a glyph, or nothing for one that only features reach. */
function characterOf({ character, unicode }: GlyphData): string {
  return character ?? (typeof unicode === "number" && unicode >= 0 && unicode <= 0x10ffff ? String.fromCodePoint(unicode) : "");
}

function isMarkGlyph(glyph: GlyphData, layer: GlyphLayer): boolean {
  if (glyph.category !== undefined) return glyph.category === "mark";
  const character = characterOf(glyph);
  if (MARK_CHAR.test(character)) return true;
  if ((layer.anchors ?? []).some((anchor) => anchor.name.startsWith("_"))) return true;
  // A letter without a width is one that nobody has spaced yet
  return layer.advanceWidth === 0 && !LETTER.test(character);
}

function figureGroupOf(glyph: GlyphData): string | null {
  const dot = glyph.name.indexOf(".");
  const base = dot < 0 ? glyph.name : glyph.name.slice(0, dot);
  if (DIGIT_NAMES.has(base)) return dot < 0 ? "" : glyph.name.slice(dot);
  if (dot < 0 && glyph.unicode !== null && glyph.unicode >= 0x30 && glyph.unicode <= 0x39) return "";
  return null;
}

/** Drawn figures that all have one width, by their suffix. Those with widths of their own are not among them. */
function tabularFigures(project: FontProject, ys: number[], masterId: string): Map<string, { names: string[]; oldWidth: number }> {
  const groups = new Map<string, { name: string; width: number }[]>();
  for (const glyph of Object.values(project.glyphs)) {
    const group = figureGroupOf(glyph);
    if (group === null) continue;
    const layer = masterDrawing(project, glyph.name, masterId);
    if (!layer || !computeProfile(project, glyph.name, ys, masterId)) continue;
    groups.set(group, [...(groups.get(group) ?? []), { name: glyph.name, width: layer.advanceWidth }]);
  }
  return new Map([...groups].flatMap(([group, entries]) => {
    const [{ width }] = entries;
    return entries.length >= 2 && width > 0 && entries.every((entry) => entry.width === width) ? [[group, { names: entries.map(({ name }) => name), oldWidth: width }] as const] : [];
  }));
}

/**
 * Assigns optically balanced LSB and RSB to all drawn glyphs based on their
 * horizontal edge profiles: flat stems get full base sidebearings, round edges
 * get medium sidebearings, and diagonal/open edges get tighter sidebearings.
 * Combining marks keep their width and position, and tabular figure groups keep a shared width.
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
  const edit = new SpacingEdit(project, masterId);

  // Before any width changes
  const tabularGroups = tabularFigures(project, ys, masterId);

  const wanted = options.names && new Set(options.names);
  const together = [...tabularGroups.values()].filter(({ names }) => !wanted || names.every((name) => wanted.has(name)));
  const isKept = new Set(wanted ? [...tabularGroups.values()].filter((group) => !together.includes(group)).flatMap(({ names }) => names) : []);

  const spaced: string[] = [];
  let keptMarks = 0;

  for (const name of partsFirst(project, Object.keys(project.glyphs), masterId)) {
    if (name === ".notdef" || name === "space" || (wanted && !wanted.has(name)) || isKept.has(name)) continue;
    const glyph = edit.project.glyphs[name];
    const layer = masterDrawing(edit.project, name, masterId);
    if (!glyph || !layer) continue;
    const profile = computeProfile(edit.project, name, ys, masterId);
    if (!profile) continue;
    if (isMarkGlyph(glyph, layer)) {
      keptMarks++;
      continue;
    }

    const leftOpen = edgeOpenness(profile, "left", upm);
    const rightOpen = edgeOpenness(profile, "right", upm);

    const lsb = Math.max(minSb, Math.round(baseSb * (1 - 0.65 * leftOpen)));
    const rsb = Math.max(minSb, Math.round(baseSb * (1 - 0.65 * rightOpen)));

    edit.setSides(name, { lsb, rsb }, profile);
    spaced.push(name);
  }

  let keptTabular = false;
  for (const { names, oldWidth } of together) {
    const newWidths = names.map((name) => masterDrawing(edit.project, name, masterId)?.advanceWidth ?? 0);
    // Whole, since the bounds of italics are not, and figures of nearly one width are no tabular ones the next time
    const tabularWidth = Math.round(Math.max(oldWidth, ...newWidths));
    for (const name of names) {
      const bounds = contoursBounds(spacingContours(edit.project, name, masterId));
      if (!bounds || !Number.isFinite(bounds.xMin) || !Number.isFinite(bounds.xMax)) continue;
      const ink = bounds.xMax - bounds.xMin;
      const lsb = Math.round((tabularWidth - ink) / 2);
      edit.place(name, { shift: lsb - bounds.xMin, advanceWidth: tabularWidth });
    }
    keptTabular = true;
  }

  const cascaded = applyMetricsKeys(edit.project, undefined, masterId);
  return { project: cascaded.project, spaced, keptMarks, keptTabular };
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

/** The part of the heights that counts, from the narrowest on. */
const NARROWEST = 0.2;
/**
 * How much of the difference to the wanted gap kerning takes away. With all of
 * it nearly every pair of open letters ends at the limit. These two and the
 * default gap are what comes closest to the kerning that seven text fonts have.
 */
const SHARE = 0.5;
/** Of the em, between two letters. */
const DEFAULT_GAP = 0.12;

function measurePairKern(
  leftEntry: { profile: HorizontalProfile; advance: number },
  rightEntry: { profile: HorizontalProfile; advance: number },
  ysLength: number,
  targetGap: number,
  minClearance: number,
  minKern: number,
  maxKern: number,
  gaps: number[] = []
): { value: number; safeMinKern: number } | null {
  // Only the smallest fifth is used. Keep at most five gaps in ascending
  // order, even though the number of shared heights is known only at the end.
  const limit = Math.ceil(ysLength * NARROWEST);
  let count = 0;
  for (let i = 0; i < ysLength; i++) {
    const lx = leftEntry.profile.right[i];
    const rx = rightEntry.profile.left[i];
    if (lx === null || rx === null) continue;
    const gap = leftEntry.advance - lx + rx;
    let at = Math.min(count++, limit);
    if (at === limit && gap >= gaps[at - 1]) continue;
    while (at > 0 && gap < gaps[at - 1]) {
      if (at < limit) gaps[at] = gaps[at - 1];
      at--;
    }
    gaps[at] = gap;
  }
  const minGap = gaps[0];
  if (count < 2 || !Number.isFinite(minGap)) return null;

  const sampleCount = Math.ceil(count * NARROWEST);
  let opticalGap = 0;
  for (let k = 0; k < sampleCount; k++) opticalGap += gaps[k];
  opticalGap /= sampleCount;

  let rawKern = (targetGap - opticalGap) * SHARE;
  // Never allow any scanline to collide past minClearance
  const safeMinKern = minClearance - minGap;
  if (rawKern < safeMinKern) rawKern = safeMinKern;

  const value = Math.max(minKern, Math.min(maxKern, Math.round(rawKern / 5) * 5));
  return { value, safeMinKern };
}

const SCRIPTS: readonly (readonly [string, RegExp])[] = [
  ["Latn", /\p{Script=Latin}/u],
  ["Grek", /\p{Script=Greek}/u],
  ["Cyrl", /\p{Script=Cyrillic}/u],
];
/** The letters of an alphabet, without accents and rare forms. */
const EVERYDAY = /^[A-Za-zΑ-Ωα-ωА-Яа-я]$/u;
/** Punctuation that text is full of, other than that of single languages. */
const PUNCTUATION = /^[!-\/:-?[-_{}¡«·»¿\u2010-\u2027\u2039\u203a]$/;

interface KernCandidate {
  left: string;
  right: string;
  value: number;
  script: string;
}

/** The strongest first, but of every script in turn, so that no alphabet takes all places. */
function byTurns(candidates: readonly KernCandidate[]): KernCandidate[] {
  const scripts = new Map<string, KernCandidate[]>();
  const ranked = [...candidates].sort((a, b) => Math.abs(b.value) - Math.abs(a.value));
  if (ranked.every((candidate) => candidate.script === ranked[0].script)) return ranked;
  for (const candidate of ranked) {
    const own = scripts.get(candidate.script);
    if (own) own.push(candidate);
    else scripts.set(candidate.script, [candidate]);
  }
  const result: KernCandidate[] = [];
  for (let i = 0; scripts.size; i++) {
    for (const [script, own] of scripts) {
      result.push(own[i]);
      if (i + 1 === own.length) scripts.delete(script);
    }
  }
  return result;
}

interface KernSide {
  name: string;
  /** Null for figures, which stand beside letters of any script. */
  script: string | null;
  isEveryday: boolean;
  isUpper: boolean;
  isLower: boolean;
}

/** What a glyph is in a pair: a letter or figure, punctuation, or null for what is not kerned. */
function kernSide(glyph: GlyphData): { side: KernSide; isPunctuation: boolean } | null {
  const character = characterOf(glyph);
  const base = glyph.name.split(".")[0];
  const isPunctuation = /^\p{P}$/u.test(character) && PUNCTUATION.test(character);
  const isLetter = character === "" ? DIGIT_NAMES.has(base) || /^[A-Za-z]/.test(base) : /[\p{L}\p{Nd}]/u.test(character);
  if (!isLetter && !isPunctuation) return null;
  const code = character.codePointAt(0) ?? 0;
  // Letters of other scripts by their part of Unicode, which is close enough here
  const known = SCRIPTS.find(([, letters]) => letters.test(character))?.[0];
  const isAlone = /^[\p{Lo}\p{Lu}\p{Ll}]$/u.test(character) && !/\p{Script=Common}/u.test(character) && character.normalize("NFD") === character;
  return {
    side: {
      name: glyph.name,
      script: /\p{L}/u.test(character) ? (known ?? String(code >> 8)) : null,
      isEveryday: known ? EVERYDAY.test(character) : /^[0-9]$/.test(character) || isAlone,
      isUpper: /^\p{Lu}/u.test(character),
      isLower: /^\p{Ll}/u.test(character),
    },
    isPunctuation,
  };
}

/** Whether two letters stand beside each other in text: of one script, and no capital after a small letter. */
const isUsual = (left: KernSide, right: KernSide) => (left.script === null || right.script === null || left.script === right.script) && !(left.isLower && right.isUpper);

/**
 * Computes the optical kerning value for a single pair without scanning the whole font.
 */
export function autoKernPair(
  project: FontProject,
  left: string,
  right: string,
  options: Pick<AutoKernOptions, "targetGap" | "minClearance" | "masterId"> = {}
): number | null {
  const masterId = options.masterId ?? defaultMasterId(project);
  const upm = project.metrics.unitsPerEm || 1000;
  const targetGap = options.targetGap ?? Math.round(upm * DEFAULT_GAP);
  const minClearance = options.minClearance ?? Math.round(upm * 0.03);
  const minKern = -Math.round(upm * 0.18);
  const maxKern = Math.round(upm * 0.06);
  const ys = buildScanlineYs(project);
  const leftLayer = masterDrawing(project, left, masterId);
  const rightLayer = masterDrawing(project, right, masterId);
  if (!leftLayer || !rightLayer) return null;
  const leftProfile = computeProfile(project, left, ys, masterId);
  const rightProfile = computeProfile(project, right, ys, masterId);
  if (!leftProfile || !rightProfile) return null;
  const measured = measurePairKern(
    { profile: leftProfile, advance: leftLayer.advanceWidth },
    { profile: rightProfile, advance: rightLayer.advanceWidth },
    ys.length,
    targetGap,
    minClearance,
    minKern,
    maxKern
  );
  return measured ? measured.value : null;
}

/**
 * Computes optical kerning adjustments across drawn glyph pairs using
 * horizontal scanline clearances, guaranteeing zero outline collisions.
 * Respects existing hand-set kerning (including class pairs and explicit 0s),
 * prefers the letters of an alphabet to accented and rare ones and to punctuation,
 * and writes class pairs where there are classes.
 */
export function autoKernProject(
  project: FontProject,
  options: AutoKernOptions = {}
): AutoKernResult {
  const masterId = options.masterId ?? defaultMasterId(project);
  const upm = project.metrics.unitsPerEm || 1000;
  const targetGap = options.targetGap ?? Math.round(upm * DEFAULT_GAP);
  const minClearance = options.minClearance ?? Math.round(upm * 0.03);
  const threshold = options.threshold ?? 10;
  const overwrite = options.overwrite ?? false;
  const maxPairs = options.maxPairs ?? 400;
  const minKern = -Math.round(upm * 0.18);
  const maxKern = Math.round(upm * 0.06);

  const ys = buildScanlineYs(project);
  const profiles = new Map<string, { profile: HorizontalProfile; advance: number }>();
  const letters: KernSide[] = [];
  const punctuation: KernSide[] = [];

  for (const glyph of Object.values(project.glyphs)) {
    if (glyph.name === ".notdef" || glyph.name === "space" || glyph.export === false) continue;
    const kind = kernSide(glyph);
    if (!kind) continue;
    const layer = masterDrawing(project, glyph.name, masterId);
    if (!layer || isMarkGlyph(glyph, layer)) continue;
    const profile = computeProfile(project, glyph.name, ys, masterId);
    if (profile) {
      profiles.set(glyph.name, { profile, advance: layer.advanceWidth });
      (kind.isPunctuation ? punctuation : letters).push(kind.side);
    }
  }

  // What another master only takes over was made for other shapes
  const own = masterId === defaultMasterId(project) ? project.kerning : (project.masters.find(({ id }) => id === masterId)?.kerning ?? []);
  const existingKeys = new Set(own.map((p) => `${p.left}|${p.right}`));
  const leftClassOf = classIndexOf(project.kerningClasses.left);
  const rightClassOf = classIndexOf(project.kerningClasses.right);
  const hasExisting = (left: string, right: string, leftKey: string, rightKey: string): boolean =>
    existingKeys.has(`${left}|${right}`) ||
    (left !== leftKey && existingKeys.has(`${leftKey}|${right}`)) ||
    (right !== rightKey && existingKeys.has(`${left}|${rightKey}`)) ||
    (left !== leftKey && right !== rightKey && existingKeys.has(`${leftKey}|${rightKey}`));

  // Kerning between figures of one width would move the columns that the width is for
  const tabular = new Map([...tabularFigures(project, ys, masterId)].flatMap(([group, { names }]) => names.map((name) => [name, group] as const)));

  const gaps: number[] = [];
  /** Pairs of `lefts` and `rights` that `isWanted` takes. */
  const collect = (lefts: readonly KernSide[], rights: readonly KernSide[], isWanted: (left: KernSide, right: KernSide) => boolean): KernCandidate[] => {
    const groups = new Map<string, { leftKey: string; rightKey: string; script: string; total: number; count: number; safeFloor: number }>();
    for (const left of lefts) for (const right of rights) {
      if (!isWanted(left, right)) continue;
      const [leftName, rightName] = [left.name, right.name];
      if (tabular.has(leftName) && tabular.get(leftName) === tabular.get(rightName)) continue;
      const leftKey = leftClassOf.get(leftName) ?? leftName;
      const rightKey = rightClassOf.get(rightName) ?? rightName;
      if (!overwrite && existingKeys.size && hasExisting(leftName, rightName, leftKey, rightKey)) continue;
      const measured = measurePairKern(profiles.get(leftName)!, profiles.get(rightName)!, ys.length, targetGap, minClearance, minKern, maxKern, gaps);
      if (!measured) continue;
      const groupKey = `${leftKey}|${rightKey}`;
      const group = groups.get(groupKey) ?? { leftKey, rightKey, script: left.script ?? right.script ?? "", total: 0, count: 0, safeFloor: -Infinity };
      group.total += measured.value;
      group.count++;
      if (measured.safeMinKern > group.safeFloor) group.safeFloor = measured.safeMinKern;
      groups.set(groupKey, group);
    }
    const result: KernCandidate[] = [];
    for (const group of groups.values()) {
      const mean = group.total / group.count;
      const safe = Math.max(mean, group.safeFloor);
      const value = Math.max(minKern, Math.min(maxKern, Math.round(safe / 5) * 5));
      if (Math.abs(value) >= threshold) result.push({ left: group.leftKey, right: group.rightKey, value, script: group.script });
    }
    return byTurns(result);
  };

  const isEverydayPair = (left: KernSide, right: KernSide) => left.isEveryday && right.isEveryday && isUsual(left, right);
  const isAnyPair = () => true;
  const everyday = letters.filter(({ isEveryday }) => isEveryday);
  // Letters come first, but a part of the places is for punctuation: P. and T, are among the widest pairs of a font
  const beside = byTurns([...collect(everyday, punctuation, isAnyPair), ...collect(punctuation, everyday, isAnyPair)]);
  const kept = Math.min(beside.length, Math.floor(maxPairs / 5));
  const chosen = collect(everyday, everyday, isEverydayPair).slice(0, maxPairs - kept);
  const add = (more: KernCandidate[], places: number) => {
    const known = new Set(chosen.map(({ left, right }) => `${left}|${right}`));
    chosen.push(...more.filter(({ left, right }) => !known.has(`${left}|${right}`)).slice(0, Math.max(0, places)));
  };
  if (chosen.length < maxPairs - kept) add(collect(letters, letters, (left, right) => !(left.isEveryday && right.isEveryday) && isUsual(left, right)), maxPairs - kept - chosen.length);
  add(beside, maxPairs - chosen.length);

  return { project: setKerningPairs(project, chosen, masterId), pairsAdded: chosen.length };
}

/** Letters that classes are named after, in this order. */
const CLASS_NAMES = "HOVTLnovtlrbdhuAEFPRSCGQ";
/** How far two edges may differ on average, and anywhere, as a part of the em. */
const ALIKE = { mean: 0.012, most: 0.05 };

/**
 * Puts letters into kerning classes whose edges look the same: O, C, G and Q on
 * the left, all with a stem on the right. Accented letters go with their base.
 * Classes that somebody made stay, and take in what looks like their members.
 */
export function autoKerningClasses(project: FontProject, masterId = defaultMasterId(project)): { project: FontProject; classes: number } {
  const upm = project.metrics.unitsPerEm || 1000;
  const ys = buildScanlineYs(project);
  const rank = (name: string) => {
    const at = CLASS_NAMES.indexOf(project.glyphs[name]?.character ?? "?");
    return at < 0 ? CLASS_NAMES.length : at;
  };
  const isLetter = (name: string) => /^[\p{L}\p{Nd}]$/u.test(project.glyphs[name].character ?? "");
  const names = Object.keys(project.glyphs).filter((name) => project.glyphs[name].export !== false && isLetter(name));
  const baseOf = (name: string): string => {
    const glyph = project.glyphs[name];
    const base = glyph && !hasOutline(glyph) ? glyph.components[0]?.baseGlyph : undefined;
    return base && base !== name && project.glyphs[base] ? base : name;
  };
  type Edge = (number | null)[];
  const edges = new Map<string, { left: Edge; right: Edge }>();
  for (const name of names) {
    const profile = computeProfile(project, name, ys, masterId);
    if (!profile) continue;
    const advance = masterDrawing(project, name, masterId)?.advanceWidth ?? 0;
    // On the left side of a pair the right edge of a letter counts.
    edges.set(name, { left: profile.right.map((x) => x === null ? null : advance - x), right: profile.left });
  }
  const alike = (a: Edge, b: Edge): boolean => {
    let sum = 0;
    let count = 0;
    for (let i = 0; i < a.length; i++) {
      const [x, y] = [a[i], b[i]];
      if (x === null && y === null) continue;
      // One is higher or lower than the other
      if (x === null || y === null) return false;
      const difference = Math.abs(x - y);
      if (difference > ALIKE.most * upm) return false;
      sum += difference;
      count++;
    }
    return count > 0 && sum / count <= ALIKE.mean * upm;
  };

  let next = project;
  let made = 0;
  for (const side of ["left", "right"] as const) {
    // The first measurable member stays the model as the group grows.
    const groups = Object.entries(project.kerningClasses[side]).map(([name, members]) => {
      let model: Edge | undefined;
      for (const member of members) {
        model = edges.get(baseOf(member))?.[side];
        if (model) break;
      }
      return { name, members: [...members], isNew: false, model };
    });
    const groupOf = new Map<string, (typeof groups)[number]>();
    for (const group of groups) for (const member of group.members) if (!groupOf.has(member)) groupOf.set(member, group);
    const free = names.filter((name) => !groupOf.has(name) && baseOf(name) === name && edges.has(name)).sort((a, b) => rank(a) - rank(b));
    for (const name of free) {
      const edge = edges.get(name)![side];
      let group = groups.find(({ model }) => model && alike(model, edge));
      if (group) group.members.push(name);
      else {
        group = { name: `@MMK_${side === "left" ? "L" : "R"}_${name}`, members: [name], isNew: true, model: edge };
        groups.push(group);
      }
      groupOf.set(name, group);
    }
    for (const name of names) {
      if (groupOf.has(name)) continue;
      const group = groupOf.get(baseOf(name));
      if (group) {
        group.members.push(name);
        groupOf.set(name, group);
      }
    }
    for (const { name, members, isNew } of groups) {
      if (isNew && members.length < 2) continue;
      const before = project.kerningClasses[side][name];
      if (before && before.length === members.length) continue;
      if (isNew) made++;
      next = setGlyphClass(next, side, name, members);
    }
  }
  return { project: next, classes: made };
}
