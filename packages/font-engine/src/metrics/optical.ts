/**
 * Optical spacing and auto-kerning via horizontal scanline silhouette profiling.
 * Pure TypeScript (no Node built-ins) so it runs identically in the Illustrator panel,
 * CLI, and MCP server.
 */
import type { FontProject, GlyphData, GlyphLayer } from "@ductus/shared";
import { decomposeGlyph } from "../components.js";
import { defaultMasterId, masterLayer } from "../interpolation/index.js";
import { classOfGlyph, setGlyphClass, setKerningPair } from "../kerning.js";
import { contoursBounds, flattenContour } from "../outline/index.js";
import { applyMetricsKeys } from "./keys.js";
import { masterMetrics, partsFirst, partUsers, placeGlyph, setSidebearings, upright } from "./sidebearings.js";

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
  // Upright, as italics are spaced: the room between two letters is the same at every height
  const contours = upright(decomposeGlyph(project, glyphName, masterId), masterMetrics(project, masterId));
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
    const layer = masterLayer(project, glyph.name, masterId);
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
  const users = partUsers(project, masterId);

  // Before any width changes
  const tabularGroups = tabularFigures(project, ys, masterId);

  const wanted = options.names && new Set(options.names);
  const together = [...tabularGroups.values()].filter(({ names }) => !wanted || names.every((name) => wanted.has(name)));
  const isKept = new Set(wanted ? [...tabularGroups.values()].filter((group) => !together.includes(group)).flatMap(({ names }) => names) : []);

  let current = project;
  const spaced: string[] = [];
  let keptMarks = 0;

  for (const name of partsFirst(project, Object.keys(project.glyphs), masterId)) {
    if (name === ".notdef" || name === "space" || (wanted && !wanted.has(name)) || isKept.has(name)) continue;
    const glyph = current.glyphs[name];
    const layer = masterLayer(current, name, masterId);
    if (!glyph || !layer) continue;
    const profile = computeProfile(current, name, ys, masterId);
    if (!profile) continue;
    if (isMarkGlyph(glyph, layer)) {
      keptMarks++;
      continue;
    }

    const leftOpen = edgeOpenness(profile, "left", upm);
    const rightOpen = edgeOpenness(profile, "right", upm);

    const lsb = Math.max(minSb, Math.round(baseSb * (1 - 0.65 * leftOpen)));
    const rsb = Math.max(minSb, Math.round(baseSb * (1 - 0.65 * rightOpen)));

    current = setSidebearings(current, name, { lsb, rsb }, masterId, users);
    spaced.push(name);
  }

  let keptTabular = false;
  const mm = masterMetrics(current, masterId);
  for (const { names, oldWidth } of together) {
    const newWidths = names.map((name) => masterLayer(current, name, masterId)?.advanceWidth ?? 0);
    // Whole, since the bounds of italics are not, and figures of nearly one width are no tabular ones the next time
    const tabularWidth = Math.round(Math.max(oldWidth, ...newWidths));
    for (const name of names) {
      const bounds = contoursBounds(upright(decomposeGlyph(current, name, masterId), mm));
      if (!bounds || !Number.isFinite(bounds.xMin) || !Number.isFinite(bounds.xMax)) continue;
      const ink = bounds.xMax - bounds.xMin;
      const lsb = Math.round((tabularWidth - ink) / 2);
      current = placeGlyph(current, name, { shift: lsb - bounds.xMin, advanceWidth: tabularWidth }, masterId, users);
    }
    keptTabular = true;
  }

  const cascaded = applyMetricsKeys(current, undefined, masterId);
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
  maxKern: number
): { value: number; safeMinKern: number } | null {
  const gaps: number[] = [];
  let minGap = Infinity;
  for (let i = 0; i < ysLength; i++) {
    const lx = leftEntry.profile.right[i];
    const rx = rightEntry.profile.left[i];
    if (lx === null || rx === null) continue;
    const gap = leftEntry.advance - lx + rx;
    gaps.push(gap);
    if (gap < minGap) minGap = gap;
  }
  if (gaps.length < 2 || !Number.isFinite(minGap)) return null;

  gaps.sort((a, b) => a - b);
  const sampleCount = Math.max(1, Math.ceil(gaps.length * NARROWEST));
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
  for (const candidate of [...candidates].sort((a, b) => Math.abs(b.value) - Math.abs(a.value))) {
    const own = scripts.get(candidate.script);
    if (own) own.push(candidate);
    else scripts.set(candidate.script, [candidate]);
  }
  const longest = Math.max(0, ...[...scripts.values()].map(({ length }) => length));
  return Array.from({ length: longest }, (_, i) => [...scripts.values()].flatMap((own) => own[i] ?? [])).flat();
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
  const leftLayer = masterLayer(project, left, masterId);
  const rightLayer = masterLayer(project, right, masterId);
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
    const layer = masterLayer(project, glyph.name, masterId);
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
  const leftClassOf = new Map<string, string | null>();
  const rightClassOf = new Map<string, string | null>();
  for (const name of profiles.keys()) {
    leftClassOf.set(name, classOfGlyph(project, "left", name));
    rightClassOf.set(name, classOfGlyph(project, "right", name));
  }
  const hasExisting = (left: string, right: string): boolean => {
    const lc = leftClassOf.get(left) ?? null;
    const rc = rightClassOf.get(right) ?? null;
    if (existingKeys.has(`${left}|${right}`)) return true;
    if (rc && existingKeys.has(`${left}|${rc}`)) return true;
    if (lc && existingKeys.has(`${lc}|${right}`)) return true;
    if (lc && rc && existingKeys.has(`${lc}|${rc}`)) return true;
    return false;
  };

  // Kerning between figures of one width would move the columns that the width is for
  const tabular = new Map([...tabularFigures(project, ys, masterId)].flatMap(([group, { names }]) => names.map((name) => [name, group] as const)));

  /** Pairs of `lefts` and `rights` that `isWanted` takes. */
  const collect = (lefts: readonly KernSide[], rights: readonly KernSide[], isWanted: (left: KernSide, right: KernSide) => boolean): KernCandidate[] => {
    const groups = new Map<string, { leftKey: string; rightKey: string; script: string; values: number[]; safeFloor: number }>();
    for (const left of lefts) for (const right of rights) {
      if (!isWanted(left, right)) continue;
      const [leftName, rightName] = [left.name, right.name];
      if (tabular.has(leftName) && tabular.get(leftName) === tabular.get(rightName)) continue;
      const leftKey = leftClassOf.get(leftName) ?? leftName;
      const rightKey = rightClassOf.get(rightName) ?? rightName;
      const groupKey = `${leftKey}|${rightKey}`;
      if (!overwrite && (existingKeys.has(groupKey) || hasExisting(leftName, rightName))) continue;
      const measured = measurePairKern(profiles.get(leftName)!, profiles.get(rightName)!, ys.length, targetGap, minClearance, minKern, maxKern);
      if (!measured) continue;
      const group = groups.get(groupKey) ?? { leftKey, rightKey, script: left.script ?? right.script ?? "", values: [], safeFloor: -Infinity };
      group.values.push(measured.value);
      if (measured.safeMinKern > group.safeFloor) group.safeFloor = measured.safeMinKern;
      groups.set(groupKey, group);
    }
    const result: KernCandidate[] = [];
    for (const group of groups.values()) {
      const mean = group.values.reduce((sum, v) => sum + v, 0) / group.values.length;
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

  let current = project;
  let pairsAdded = 0;
  for (const c of chosen) {
    current = setKerningPair(current, c.left, c.right, c.value, masterId);
    pairsAdded++;
  }

  return { project: current, pairsAdded };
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
    const { contours, components } = project.glyphs[name];
    const base = contours.length === 0 ? components[0]?.baseGlyph : undefined;
    return base && base !== name && project.glyphs[base] ? base : name;
  };
  const profiles = new Map(names.flatMap((name) => {
    const profile = computeProfile(project, name, ys, masterId);
    return profile ? [[name, { profile, advance: masterLayer(project, name, masterId)?.advanceWidth ?? 0 }] as const] : [];
  }));
  /** The room beside the letter at every height. */
  const edgeOf = (name: string, side: "left" | "right"): (number | null)[] | null => {
    const own = profiles.get(name);
    // On the left side of a pair the right edge of a letter counts
    return own ? (side === "left" ? own.profile.right.map((x) => (x === null ? null : own.advance - x)) : own.profile.left) : null;
  };
  const alike = (a: (number | null)[], b: (number | null)[]): boolean => {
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
    const groups = Object.entries(project.kerningClasses[side]).map(([name, members]) => ({ name, members: [...members], isNew: false }));
    const taken = new Set(groups.flatMap(({ members }) => members));
    const free = names.filter((name) => !taken.has(name) && baseOf(name) === name && edgeOf(name, side)).sort((a, b) => rank(a) - rank(b));
    for (const name of free) {
      const edge = edgeOf(name, side)!;
      const group = groups.find(({ members }) => {
        const model = members.map((member) => edgeOf(baseOf(member), side)).find((own) => own);
        return model ? alike(model, edge) : false;
      });
      if (group) group.members.push(name);
      else groups.push({ name: `@MMK_${side === "left" ? "L" : "R"}_${name}`, members: [name], isNew: true });
    }
    for (const name of names.filter((own) => !taken.has(own) && baseOf(own) !== own)) {
      groups.find(({ members }) => members.includes(baseOf(name)))?.members.push(name);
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
