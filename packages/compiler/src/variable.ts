/**
 * Variable TrueType fonts (fvar, gvar, HVAR, STAT) from a project's masters,
 * without fontc or fontTools.
 *
 * The approach is the one fontmake takes with fontTools varLib: every master
 * is compiled as a static TrueType font, and the variation tables record how
 * each point moves from the default master to the others. To make the masters
 * point-compatible, each cubic segment is converted to quadratics with the
 * number of pieces its worst master needs, so every master gets the same
 * points (like cu2qu's multi-master mode).
 *
 * Deltas come from a port of fontTools' VariationModel: master locations are
 * normalized and quantized to F2Dot14, sorted the same way, and each master
 * gets a support region, so the deltas (rounded like varLib rounds them) are
 * the ones varLib writes with IUP optimization off. A glyph that a master does
 * not draw (no layer, or an empty layer where the default master has an
 * outline) is left out of that glyph's model, as varLib treats sparse masters.
 *
 * Deltas that interpolation of untouched points (IUP) rebuilds within half a
 * unit are left out, as varLib does by default (a port of fontTools.varLib.iup).
 *
 * Font-wide metrics that differ between masters (OS/2 ascender, descender,
 * line gap, clipping, x and cap height, sub- and superscript, strikeout,
 * hhea caret, post underline) go to MVAR, as varLib puts them.
 *
 * Out of scope for now: avar (axis mappings), varying GPOS, cvar and hinting.
 */
import type { FontMaster, FontProject, GlyphData, GlyphLayer } from "@ductus/shared";
import { BinaryWriter } from "./binary.js";
import { assembleSfnt, compileTTF, type CompileOptions, type CompileReport, type TableEntry } from "./compile.js";
import { buildGlyfLocaHmtx, resolveOrderedGlyphs } from "./glyf.js";
import { cubicToQuadraticCompatible } from "./quadratic.js";
import { buildHheaTable, buildNameTable, buildOS2Table, buildPostTable, collectCodepointMap } from "./tables.js";
import { readSfntTables } from "./woff2.js";

export interface VariableCompileOptions extends Omit<CompileOptions, "format"> {
  /**
   * Leave out deltas that interpolation of untouched points (IUP) rebuilds
   * within half a unit, as fontTools varLib does by default. Default true.
   */
  optimizeDeltas?: boolean;
}

export interface VariableCompileReport extends CompileReport {
  axes: number;
  masters: number;
  /** Named instances written to fvar. */
  instances: number;
  /** Glyphs with at least one variation in gvar. */
  variedGlyphs: number;
}

/** Thrown when the masters cannot be merged into one variable font. */
export class IncompatibleMastersError extends Error {
  constructor(readonly problems: string[]) {
    super(`Masters are not compatible:\n${problems.slice(0, 20).join("\n")}${problems.length > 20 ? `\n(${problems.length - 20} more)` : ""}`);
    this.name = "IncompatibleMastersError";
  }
}

// ---------------------------------------------------------------------------
// Normalization and the variation model (port of fontTools.varLib.models)

type Location = Record<string, number>;
type Support = Record<string, [number, number, number]>;

/** Python's round(): halves go to the even neighbour. */
export function roundHalfEven(x: number): number {
  const r = Math.round(x);
  if (Math.abs(x - Math.trunc(x)) === 0.5) return 2 * Math.round(x / 2);
  return r;
}

/** fontTools otRound: halves go up. */
function otRound(x: number): number {
  return Math.floor(x + 0.5);
}

export function normalizeValue(v: number, min: number, def: number, max: number): number {
  v = Math.max(min, Math.min(max, v));
  if (v === def || min === max) return 0;
  if ((v < def && min !== def) || (v > def && max === def)) return (v - def) / (def - min);
  return (v - def) / (max - def);
}

/** Rounded to F2Dot14, as varLib quantizes master locations. */
function quantize(v: number): number {
  return otRound(v * 16384) / 16384;
}

function supportScalar(location: Location, support: Support): number {
  let scalar = 1;
  for (const [axis, [lower, peak, upper]] of Object.entries(support)) {
    if (peak === 0) continue;
    if (lower > peak || peak > upper) continue;
    if (lower < 0 && upper > 0) continue;
    const v = location[axis] ?? 0;
    if (v === peak) continue;
    if (v <= lower || upper <= v) return 0;
    scalar *= v < peak ? (v - lower) / (peak - lower) : (v - upper) / (peak - upper);
  }
  return scalar;
}

function compareKeys(a: (number | string)[][], b: (number | string)[][]): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const x = a[i];
    const y = b[i];
    for (let k = 0; k < Math.min(x.length, y.length); k++) {
      if (x[k] < y[k]) return -1;
      if (x[k] > y[k]) return 1;
    }
    if (x.length !== y.length) return x.length - y.length;
  }
  return a.length - b.length;
}

export class VariationModel {
  readonly locations: Location[];
  readonly supports: Support[] = [];
  private readonly deltaWeights: Map<number, number>[] = [];
  private readonly reverseMapping: number[];
  private readonly subModels = new Map<string, VariationModel>();

  constructor(
    readonly origLocations: Location[],
    readonly axisOrder: string[],
    private readonly axisRanges: Record<string, [number, number]> = {}
  ) {
    const locs = origLocations.map((loc) => Object.fromEntries(Object.entries(loc).filter(([, v]) => v !== 0)));
    const keyOf = (l: Location) => JSON.stringify(Object.keys(l).sort().map((k) => [k, l[k]]));
    if (new Set(locs.map(keyOf)).size !== locs.length) throw new Error("Master locations must be unique");
    if (!locs.some((l) => Object.keys(l).length === 0)) throw new Error("No master at the default location");
    for (const l of locs) for (const axis of Object.keys(l)) this.axisRanges[axis] ??= [-1, 1];

    // getMasterLocationsSortKeyFunc
    const axisPoints = new Map<string, Set<number>>();
    for (const l of locs) {
      const keys = Object.keys(l);
      if (keys.length !== 1) continue;
      const set = axisPoints.get(keys[0]) ?? new Set([0]);
      set.add(l[keys[0]]);
      axisPoints.set(keys[0], set);
    }
    const sign = (v: number) => (v < 0 ? -1 : v > 0 ? 1 : 0);
    const key = (l: Location): (number | string)[][] => {
      const axes = Object.keys(l);
      const onPoint = axes.filter((a) => axisPoints.get(a)?.has(l[a]));
      const ordered = [...axisOrder.filter((a) => a in l), ...axes.filter((a) => !axisOrder.includes(a)).sort()];
      return [
        [axes.length],
        [-onPoint.length],
        ordered.map((a) => (axisOrder.includes(a) ? axisOrder.indexOf(a) : 0x10000)),
        ordered,
        ordered.map((a) => sign(l[a])),
        ordered.map((a) => Math.abs(l[a])),
      ];
    };
    this.locations = [...locs].sort((a, b) => compareKeys(key(a), key(b)));
    this.reverseMapping = this.locations.map((l) => locs.findIndex((x) => keyOf(x) === keyOf(l)));

    // _computeMasterSupports
    const regions: Support[] = this.locations.map((loc) => {
      const region: Support = {};
      for (const [axis, v] of Object.entries(loc)) {
        region[axis] = v > 0 ? [0, v, this.axisRanges[axis][1]] : [this.axisRanges[axis][0], v, 0];
      }
      return region;
    });
    regions.forEach((region, i) => {
      const locAxes = Object.keys(region).sort().join(",");
      for (const prev of regions.slice(0, i)) {
        if (Object.keys(prev).sort().join(",") !== locAxes) continue;
        let relevant = true;
        for (const [axis, [lower, peak, upper]] of Object.entries(region)) {
          const p = prev[axis][1];
          if (!(p === peak || (lower < p && p < upper))) {
            relevant = false;
            break;
          }
        }
        if (!relevant) continue;
        const best = new Map<string, [number, number, number]>();
        let bestRatio = -1;
        for (const axis of Object.keys(prev)) {
          const val = prev[axis][1];
          const [lower, locV, upper] = region[axis];
          let newLower = lower;
          let newUpper = upper;
          let ratio: number;
          if (val < locV) {
            newLower = val;
            ratio = (val - locV) / (lower - locV);
          } else if (locV < val) {
            newUpper = val;
            ratio = (val - locV) / (upper - locV);
          } else continue;
          if (ratio > bestRatio) {
            best.clear();
            bestRatio = ratio;
          }
          if (ratio === bestRatio) best.set(axis, [newLower, locV, newUpper]);
        }
        for (const [axis, triple] of best) region[axis] = triple;
      }
      this.supports.push(region);
    });
    // _computeDeltaWeights
    this.locations.forEach((loc, i) => {
      const weights = new Map<number, number>();
      this.supports.slice(0, i).forEach((support, j) => {
        const scalar = supportScalar(loc, support);
        if (scalar) weights.set(j, scalar);
      });
      this.deltaWeights.push(weights);
    });
  }

  /** The model over the masters whose values are not null, and those values. */
  subModel<T>(items: (T | null)[]): { model: VariationModel; items: T[] } {
    if (!items.includes(null)) return { model: this, items: items as T[] };
    const key = items.map((v) => (v === null ? "0" : "1")).join("");
    let model = this.subModels.get(key);
    if (!model) {
      model = new VariationModel(
        this.origLocations.filter((_, i) => items[i] !== null),
        this.axisOrder,
        { ...this.axisRanges }
      );
      this.subModels.set(key, model);
    }
    return { model, items: items.filter((v): v is T => v !== null) };
  }

  /** Deltas per support, rounded as varLib rounds them (Python round on each value). */
  getDeltas(masterValues: number[][]): number[][] {
    const out: number[][] = [];
    this.deltaWeights.forEach((weights, i) => {
      const delta = masterValues[this.reverseMapping[i]].slice();
      for (const [j, weight] of weights) {
        const prev = out[j];
        if (weight === 1) for (let k = 0; k < delta.length; k++) delta[k] -= prev[k];
        else for (let k = 0; k < delta.length; k++) delta[k] -= prev[k] * weight;
      }
      out.push(delta.map(roundHalfEven));
    });
    return out;
  }
}

// ---------------------------------------------------------------------------
// Masters

interface ResolvedMaster {
  master: FontMaster;
  /** Normalized, F2Dot14-quantized location (zero axes left out). */
  location: Location;
}

function layerOf(glyph: GlyphData, masterId: string, isDefault: boolean): GlyphLayer | null {
  if (isDefault) {
    return { advanceWidth: glyph.advanceWidth, contours: glyph.contours, anchors: glyph.anchors, components: glyph.components };
  }
  return glyph.layers?.[masterId] ?? null;
}

/**
 * One FontProject per master, with outlines converted to compatible
 * quadratics. `present[name][m]` says whether master m draws the glyph.
 */
function masterProjects(
  project: FontProject,
  masters: ResolvedMaster[],
  defaultIndex: number,
  tolerance: number,
  problems: string[]
): { projects: FontProject[]; present: Map<string, boolean[]> } {
  const glyphsPerMaster: Record<string, GlyphData>[] = masters.map(() => ({}));
  const present = new Map<string, boolean[]>();
  for (const [name, glyph] of Object.entries(project.glyphs)) {
    const layers = masters.map((m, i) => layerOf(glyph, m.master.id, i === defaultIndex));
    const def = layers[defaultIndex]!;
    const defaultDraws = def.contours.length > 0 || (def.components ?? []).length > 0;
    const drawn = layers.map((l, i) => {
      if (!l) return false;
      if (i === defaultIndex || !defaultDraws) return true;
      return l.contours.length > 0 || (l.components ?? []).length > 0;
    });
    present.set(name, drawn);

    // Compatible contours: same count, node counts, segment degrees.
    const used = layers.map((l, i) => (drawn[i] ? l : null));
    const ref = def.contours;
    const where = (i: number) => `glyph '${name}' in master '${masters[i].master.name || masters[i].master.id}'`;
    let compatible = true;
    used.forEach((l, i) => {
      if (!l || i === defaultIndex) return;
      if (l.contours.length !== ref.length) {
        problems.push(`${where(i)} has ${l.contours.length} contours; the default master has ${ref.length}`);
        compatible = false;
        return;
      }
      l.contours.forEach((c, ci) => {
        const r = ref[ci];
        if (c.closed !== r.closed || c.nodes.length !== r.nodes.length || c.nodes.some((n, k) => n.degree !== r.nodes[k].degree)) {
          problems.push(`${where(i)}: contour ${ci + 1} does not have the default master's nodes and segment types`);
          compatible = false;
        }
      });
      const refComps = def.components ?? [];
      const comps = l.components ?? refComps;
      if (comps.length !== refComps.length || comps.some((c, k) => c.baseGlyph !== refComps[k].baseGlyph)) {
        problems.push(`${where(i)} does not use the default master's components`);
        compatible = false;
      }
    });

    const indices = used.map((l, i) => (l ? i : -1)).filter((i) => i >= 0);
    const converted: (GlyphLayer["contours"] | null)[] = masters.map(() => null);
    if (compatible) {
      const perContour = ref.map((_, ci) =>
        cubicToQuadraticCompatible(
          indices.map((i) => used[i]!.contours[ci]),
          tolerance
        )
      );
      indices.forEach((i, k) => {
        converted[i] = perContour.map((c) => c[k]);
      });
    }
    masters.forEach((_, i) => {
      const l = used[i] ?? def;
      const contours = converted[i] ?? converted[defaultIndex] ?? l.contours;
      glyphsPerMaster[i][name] = {
        ...glyph,
        advanceWidth: l.advanceWidth,
        contours: used[i] ? contours : (converted[defaultIndex] ?? def.contours),
        anchors: l.anchors,
        components: l.components ?? glyph.components,
        layers: undefined,
      };
    });
  }
  const projects = masters.map((m, i) => ({
    ...project,
    metrics: m.master.metrics ?? project.metrics,
    glyphs: glyphsPerMaster[i],
  }));
  return { projects, present };
}

// ---------------------------------------------------------------------------
// Reading compiled glyph records

interface GlyphPoints {
  /** x0, y0, x1, y1, ... including the four phantom points. */
  coords: number[];
  /** Last point of each contour (each component of a composite counts as one). */
  endPts: number[];
  /** Everything that must match between masters: contour ends, on-curve flags, components. */
  controls: string;
  empty: boolean;
}

function readGlyphs(glyf: Uint8Array, loca: Uint8Array, hmtx: Uint8Array, numGlyphs: number): GlyphPoints[] {
  const gv = new DataView(glyf.buffer, glyf.byteOffset, glyf.byteLength);
  const lv = new DataView(loca.buffer, loca.byteOffset, loca.byteLength);
  const hv = new DataView(hmtx.buffer, hmtx.byteOffset, hmtx.byteLength);
  const out: GlyphPoints[] = [];
  for (let gid = 0; gid < numGlyphs; gid++) {
    const start = lv.getUint32(gid * 4);
    const end = lv.getUint32(gid * 4 + 4);
    const advance = hv.getUint16(gid * 4);
    const lsb = hv.getInt16(gid * 4 + 2);
    const coords: number[] = [];
    let endPts: number[] = [];
    let controls = "empty";
    let xMin = 0;
    if (end > start) {
      const nContours = gv.getInt16(start);
      xMin = gv.getInt16(start + 2);
      if (nContours >= 0) {
        for (let i = 0; i < nContours; i++) endPts.push(gv.getUint16(start + 10 + i * 2));
        const nPoints = nContours > 0 ? endPts[nContours - 1] + 1 : 0;
        let p = start + 10 + nContours * 2;
        p += 2 + gv.getUint16(p); // instructions
        const flags: number[] = [];
        while (flags.length < nPoints) {
          const f = gv.getUint8(p++);
          flags.push(f);
          if (f & 0x08) {
            const repeat = gv.getUint8(p++);
            for (let r = 0; r < repeat; r++) flags.push(f);
          }
        }
        const xs: number[] = [];
        let x = 0;
        for (const f of flags) {
          if (f & 0x02) x += f & 0x10 ? gv.getUint8(p++) : -gv.getUint8(p++);
          else if (!(f & 0x10)) {
            x += gv.getInt16(p);
            p += 2;
          }
          xs.push(x);
        }
        let y = 0;
        flags.forEach((f, i) => {
          if (f & 0x04) y += f & 0x20 ? gv.getUint8(p++) : -gv.getUint8(p++);
          else if (!(f & 0x20)) {
            y += gv.getInt16(p);
            p += 2;
          }
          coords.push(xs[i], y);
        });
        controls = `s${nContours}|${endPts.join(",")}|${flags.map((f) => f & 1).join("")}`;
      } else {
        let p = start + 10;
        const comps: string[] = [];
        for (;;) {
          const flags = gv.getUint16(p);
          const glyphIndex = gv.getUint16(p + 2);
          p += 4;
          let dx: number;
          let dy: number;
          if (flags & 0x0001) {
            dx = gv.getInt16(p);
            dy = gv.getInt16(p + 2);
            p += 4;
          } else {
            dx = gv.getInt8(p);
            dy = gv.getInt8(p + 1);
            p += 2;
          }
          let transform = "";
          const words = flags & 0x0008 ? 1 : flags & 0x0040 ? 2 : flags & 0x0080 ? 4 : 0;
          for (let k = 0; k < words; k++) transform += `,${gv.getInt16(p + k * 2)}`;
          p += words * 2;
          coords.push(dx, dy);
          comps.push(`${glyphIndex}${transform}`);
          if (!(flags & 0x0020)) break;
        }
        controls = `c|${comps.join(";")}`;
        endPts = comps.map((_, i) => i);
      }
    }
    const left = xMin - lsb;
    coords.push(left, 0, left + advance, 0, 0, 0, 0, 0);
    out.push({ coords, endPts, controls, empty: end <= start });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Table encoders

/**
 * Packed deltas, run for run as fontTools' TupleVariation.compileDeltaValues_
 * (optimizeSize) writes them: a single zero stays inside a byte run, two
 * zeros start a zero run, and a word run ends before two byte-sized values.
 */
function packDeltas(out: number[], deltas: number[]): void {
  const n = deltas.length;
  const fitsByte = (v: number) => v >= -128 && v <= 127;
  const emit = (header: number, from: number, to: number, size: 0 | 1 | 2) => {
    for (let at = from; at < to; at += 64) {
      const count = Math.min(64, to - at);
      out.push(header | (count - 1));
      for (let k = at; k < at + count; k++) {
        const v = deltas[k];
        if (size === 1) out.push(v & 0xff);
        else if (size === 2) out.push((v >> 8) & 0xff, v & 0xff);
      }
    }
  };
  let pos = 0;
  while (pos < n) {
    const value = deltas[pos];
    const begin = pos;
    if (value === 0) {
      while (pos < n && deltas[pos] === 0) pos++;
      emit(0x80, begin, pos, 0);
    } else if (fitsByte(value)) {
      while (pos < n) {
        const v = deltas[pos];
        if (!fitsByte(v)) break;
        if (v === 0 && pos + 1 < n && deltas[pos + 1] === 0) break;
        pos++;
      }
      emit(0x00, begin, pos, 1);
    } else if (value >= -32768 && value <= 32767) {
      while (pos < n) {
        const v = deltas[pos];
        if (v === 0) break;
        if (fitsByte(v) && pos + 1 < n && fitsByte(deltas[pos + 1])) break;
        if (v < -32768 || v > 32767) break;
        pos++;
      }
      emit(0x40, begin, pos, 2);
    } else {
      throw new RangeError(`a point moves by ${value} font units, more than gvar can store`);
    }
  }
}

/** Packed point numbers, as fontTools' TupleVariation.compilePoints writes them; [] means all points. */
function packPoints(points: number[]): number[] {
  if (points.length === 0) return [0];
  const out: number[] = [];
  const n = points.length;
  if (n < 0x80) out.push(n);
  else out.push((n >> 8) | 0x80, n & 0xff);
  let pos = 0;
  let last = 0;
  while (pos < n) {
    let run = 0;
    const headerAt = out.length;
    out.push(0);
    let bytes: boolean | null = null;
    while (pos < n && run <= 127) {
      const delta = points[pos] - last;
      if (bytes === null) bytes = delta >= 0 && delta <= 0xff;
      if (bytes && (delta > 0xff || delta < 0)) break;
      if (bytes) out.push(delta);
      else out.push((delta >> 8) & 0xff, delta & 0xff);
      last = points[pos];
      pos++;
      run++;
    }
    out[headerAt] = bytes ? run - 1 : (run - 1) | 0x80;
  }
  return out;
}

// ---------------------------------------------------------------------------
// IUP optimization (port of fontTools.varLib.iup for integer coordinates and deltas)

type Vec = [number, number];

function iupSegment(coords: Vec[], rc1: Vec, rd1: Vec, rc2: Vec, rd2: Vec): Vec[] {
  const out: Vec[] = coords.map(() => [0, 0]);
  for (const j of [0, 1] as const) {
    let x1 = rc1[j];
    let x2 = rc2[j];
    let d1 = rd1[j];
    let d2 = rd2[j];
    if (x1 === x2) {
      coords.forEach((_, k) => (out[k][j] = d1 === d2 ? d1 : 0));
      continue;
    }
    if (x1 > x2) {
      [x1, x2] = [x2, x1];
      [d1, d2] = [d2, d1];
    }
    const scale = (d2 - d1) / (x2 - x1);
    coords.forEach((c, k) => {
      const x = c[j];
      out[k][j] = x <= x1 ? d1 : x >= x2 ? d2 : d1 + (x - x1) * scale;
    });
  }
  return out;
}

function canIupInBetween(deltas: Vec[], coords: Vec[], i: number, j: number, tolerance: number): boolean {
  // i can be -1, which (as a Python index) is the last point: the contour wraps around.
  const a = (i + coords.length) % coords.length;
  const interp = iupSegment(coords.slice(i + 1, j), coords[a], deltas[a], coords[j], deltas[j]);
  return interp.every((p, k) => Math.hypot(deltas[i + 1 + k][0] - p[0], deltas[i + 1 + k][1] - p[1]) <= tolerance);
}

function iupForcedSet(deltas: Vec[], coords: Vec[], tolerance: number): Set<number> {
  const n = deltas.length;
  const forced = new Set<number>();
  for (let i = n - 1; i >= 0; i--) {
    const ld = deltas[(i - 1 + n) % n];
    const lc = coords[(i - 1 + n) % n];
    const d = deltas[i];
    const c = coords[i];
    const nd = deltas[(i + 1) % n];
    const nc = coords[(i + 1) % n];
    for (const j of [0, 1] as const) {
      const cj = c[j];
      const dj = d[j];
      let c1: number, c2: number, d1: number, d2: number;
      if (lc[j] <= nc[j]) {
        [c1, c2, d1, d2] = [lc[j], nc[j], ld[j], nd[j]];
      } else {
        [c1, c2, d1, d2] = [nc[j], lc[j], nd[j], ld[j]];
      }
      let force = false;
      if (c1 === c2) {
        if (Math.abs(d1 - d2) > tolerance && Math.abs(dj) > tolerance) force = true;
      } else if (c1 <= cj && cj <= c2) {
        if (!(Math.min(d1, d2) - tolerance <= dj && dj <= Math.max(d1, d2) + tolerance)) force = true;
      } else if (d1 !== d2) {
        if (cj < c1) {
          if (Math.abs(dj) > tolerance && Math.abs(dj - d1) > tolerance && (dj - tolerance < d1) !== (d1 < d2)) force = true;
        } else if (Math.abs(dj) > tolerance && Math.abs(dj - d2) > tolerance && (d2 < dj + tolerance) !== (d1 < d2)) {
          force = true;
        }
      }
      if (force) {
        forced.add(i);
        break;
      }
    }
  }
  return forced;
}

const MAX_LOOKBACK = 8;

function iupOptimizeDp(deltas: Vec[], coords: Vec[], forced: Set<number>, tolerance: number, lookbackIn?: number) {
  const n = deltas.length;
  const lookback = Math.min(lookbackIn ?? n, MAX_LOOKBACK);
  const costs = new Map<number, number>([[-1, 0]]);
  const chain = new Map<number, number | null>([[-1, null]]);
  for (let i = 0; i < n; i++) {
    let best = costs.get(i - 1)! + 1;
    costs.set(i, best);
    chain.set(i, i - 1);
    if (forced.has(i - 1)) continue;
    for (let j = i - 2; j > Math.max(i - lookback, -2); j--) {
      const cost = costs.get(j)! + 1;
      if (cost < best && canIupInBetween(deltas, coords, j, i, tolerance)) {
        best = cost;
        costs.set(i, cost);
        chain.set(i, j);
      }
      if (forced.has(j)) break;
    }
  }
  return { chain, costs };
}

function rotate<T>(list: T[], k: number): T[] {
  const n = list.length;
  k = ((k % n) + n) % n;
  return k === 0 ? list : [...list.slice(n - k), ...list.slice(0, n - k)];
}

function iupContourOptimize(deltas: Vec[], coords: Vec[], tolerance: number): (Vec | null)[] {
  const n = deltas.length;
  if (deltas.every((p) => p[0] === 0 && p[1] === 0)) return deltas.map(() => null);
  if (n === 1) return deltas;
  const d0 = deltas[0];
  if (deltas.every((d) => d[0] === d0[0] && d[1] === d0[1])) return [d0, ...deltas.slice(1).map(() => null)];

  let forced = iupForcedSet(deltas, coords, tolerance);
  if (forced.size > 0) {
    const k = n - 1 - Math.max(...forced);
    const rd = rotate(deltas, k);
    const rc = rotate(coords, k);
    forced = new Set([...forced].map((v) => (v + k) % n));
    const { chain } = iupOptimizeDp(rd, rc, forced, tolerance);
    const solution = new Set<number>();
    let i: number | null = n - 1;
    while (i !== null) {
      solution.add(i);
      i = chain.get(i)!;
    }
    solution.delete(-1);
    return rotate(rd.map((d, idx) => (solution.has(idx) ? d : null)), -k);
  }
  const { chain, costs } = iupOptimizeDp([...deltas, ...deltas], [...coords, ...coords], forced, tolerance, n);
  let best: Set<number> | null = null;
  let bestCost = n + 1;
  for (let start = n - 1; start < costs.size - 1; start++) {
    const solution = new Set<number>();
    let i = start;
    while (i > start - n) {
      solution.add(((i % n) + n) % n);
      i = chain.get(i)!;
    }
    if (i === start - n) {
      const cost = costs.get(start)! - costs.get(start - n)!;
      if (cost <= bestCost) {
        best = solution;
        bestCost = cost;
      }
    }
  }
  return deltas.map((d, idx) => (best!.has(idx) ? d : null));
}

/** Deltas that IUP can rebuild within `tolerance` become null (fontTools iup_delta_optimize). */
export function iupDeltaOptimize(deltas: Vec[], coords: Vec[], endPts: number[], tolerance = 0.5): (Vec | null)[] {
  const n = coords.length;
  const ends = [...endPts, n - 4, n - 3, n - 2, n - 1];
  const out: (Vec | null)[] = [];
  let start = 0;
  for (const end of ends) {
    out.push(...iupContourOptimize(deltas.slice(start, end + 1), coords.slice(start, end + 1), tolerance));
    start = end + 1;
  }
  return out;
}

interface TupleVar {
  support: Support;
  deltas: number[]; // interleaved x, y
  /** Point numbers that carry deltas, or null for all points. */
  points: number[] | null;
}

/** Packed x and y deltas of the points a tuple carries. */
function tupleDeltaBytes(v: TupleVar): number[] {
  const xs: number[] = [];
  const ys: number[] = [];
  const count = v.deltas.length / 2;
  const take = v.points ?? Array.from({ length: count }, (_, i) => i);
  for (const p of take) {
    xs.push(v.deltas[p * 2]);
    ys.push(v.deltas[p * 2 + 1]);
  }
  const out: number[] = [];
  packDeltas(out, xs);
  packDeltas(out, ys);
  return out;
}

/**
 * Replaces a tuple's deltas by the IUP-optimized ones when that is smaller,
 * as fontTools' TupleVariation.optimize does.
 */
function optimizeTuple(v: TupleVar, origCoords: number[], endPts: number[]): TupleVar {
  const n = v.deltas.length / 2;
  const deltas: Vec[] = Array.from({ length: n }, (_, i) => [v.deltas[i * 2], v.deltas[i * 2 + 1]]);
  const coords: Vec[] = Array.from({ length: n }, (_, i) => [origCoords[i * 2], origCoords[i * 2 + 1]]);
  const opt = iupDeltaOptimize(deltas, coords, endPts);
  if (!opt.includes(null)) return v;
  const points = opt.map((d, i) => (d ? i : -1)).filter((i) => i >= 0);
  const candidate: TupleVar = { ...v, points };
  const before = 1 + tupleDeltaBytes(v).length;
  const after = packPoints(points).length + tupleDeltaBytes(candidate).length;
  return after < before ? candidate : v;
}

function peakOf(support: Support, axes: string[]): number[] {
  return axes.map((a) => support[a]?.[1] ?? 0);
}

function needsIntermediate(support: Support, axes: string[]): boolean {
  return axes.some((a) => {
    const [lower, peak, upper] = support[a] ?? [0, 0, 0];
    return lower !== Math.min(peak, 0) || upper !== Math.max(peak, 0);
  });
}

function encodeGvar(variations: TupleVar[][], axes: string[]): Uint8Array {
  // Peaks used by more than one tuple go to the shared tuples (at most 4095).
  const counts = new Map<string, { peak: number[]; n: number }>();
  for (const glyph of variations) {
    for (const v of glyph) {
      const peak = peakOf(v.support, axes);
      const key = peak.join(",");
      const e = counts.get(key) ?? { peak, n: 0 };
      e.n++;
      counts.set(key, e);
    }
  }
  const shared = [...counts.values()]
    .filter((e) => e.n > 1)
    .sort((a, b) => b.n - a.n)
    .slice(0, 4095);
  const sharedIndex = new Map(shared.map((e, i) => [e.peak.join(","), i]));

  const glyphData = variations.map((vars) => {
    if (vars.length === 0) return new Uint8Array(0);
    if (vars.length > 0x0fff) throw new RangeError(`a glyph has ${vars.length} variations, more than gvar allows`);
    // Shared point numbers: the point set that saves the most bytes, first one on ties (fontTools).
    const pointKey = (v: TupleVar) => (v.points === null ? "all" : v.points.join(","));
    const pointSets = new Map<string, { bytes: number[]; count: number }>();
    for (const v of vars) {
      const key = pointKey(v);
      const e = pointSets.get(key) ?? { bytes: packPoints(v.points ?? []), count: 0 };
      e.count++;
      pointSets.set(key, e);
    }
    let sharedKey = "";
    let bestSaving = -Infinity;
    for (const [key, e] of pointSets) {
      const saving = e.bytes.length * (e.count - 1);
      if (saving > bestSaving) {
        bestSaving = saving;
        sharedKey = key;
      }
    }
    const headers = new BinaryWriter(64);
    const data: number[] = [...pointSets.get(sharedKey)!.bytes];
    for (const v of vars) {
      const peak = peakOf(v.support, axes);
      for (const d of v.deltas) {
        if (d < -32768 || d > 32767) throw new RangeError(`a point moves by ${d} font units, more than gvar can store`);
      }
      const own = pointKey(v) === sharedKey ? [] : pointSets.get(pointKey(v))!.bytes;
      const body = [...own, ...tupleDeltaBytes(v)];
      if (body.length > 0xffff) throw new RangeError("a glyph variation is larger than 64 KB");
      data.push(...body);
      let index = 0;
      const sharedAt = sharedIndex.get(peak.join(","));
      if (sharedAt === undefined) index |= 0x8000;
      else index |= sharedAt;
      const intermediate = needsIntermediate(v.support, axes);
      if (intermediate) index |= 0x4000;
      if (own.length > 0) index |= 0x2000;
      headers.uint16(body.length).uint16(index);
      if (sharedAt === undefined) for (const p of peak) headers.f2dot14(p);
      if (intermediate) {
        for (const a of axes) headers.f2dot14(v.support[a]?.[0] ?? 0);
        for (const a of axes) headers.f2dot14(v.support[a]?.[2] ?? 0);
      }
    }
    const h = headers.toUint8Array();
    const w = new BinaryWriter(4 + h.length + data.length + 1);
    w.uint16(0x8000 | vars.length).uint16(4 + h.length);
    w.bytes(h).bytes(Uint8Array.from(data));
    if (w.length % 2) w.uint8(0);
    return w.toUint8Array();
  });

  const glyphCount = variations.length;
  const sharedOffset = 20 + (glyphCount + 1) * 4;
  const arrayOffset = sharedOffset + shared.length * axes.length * 2;
  const total = arrayOffset + glyphData.reduce((s, d) => s + d.length, 0);
  const w = new BinaryWriter(total);
  w.uint16(1).uint16(0).uint16(axes.length).uint16(shared.length).uint32(sharedOffset);
  w.uint16(glyphCount).uint16(1).uint32(arrayOffset); // flags: 32-bit offsets
  let off = 0;
  for (const d of glyphData) {
    w.uint32(off);
    off += d.length;
  }
  w.uint32(off);
  for (const e of shared) for (const p of e.peak) w.f2dot14(p);
  for (const d of glyphData) w.bytes(d);
  return w.toUint8Array();
}

/**
 * An ItemVariationStore with one VarData: item i holds the deltas of rows[i]
 * over every region that any row uses.
 */
function encodeItemVariationStore(rowsIn: { support: Support; delta: number }[][], axes: string[]): Uint8Array {
  const regions: Support[] = [];
  const regionIndex = new Map<string, number>();
  const regionKey = (s: Support) => axes.map((a) => (s[a] ?? [0, 0, 0]).join(":")).join("|");
  for (const row of rowsIn) {
    for (const d of row) {
      const key = regionKey(d.support);
      if (!regionIndex.has(key)) {
        regionIndex.set(key, regions.length);
        regions.push(d.support);
      }
    }
  }
  const rows = rowsIn.map((row) => {
    const out = new Array<number>(regions.length).fill(0);
    for (const d of row) out[regionIndex.get(regionKey(d.support))!] += d.delta;
    return out;
  });
  const long = rows.some((r) => r.some((v) => v < -32768 || v > 32767));

  const regionList = new BinaryWriter(4 + regions.length * axes.length * 6);
  regionList.uint16(axes.length).uint16(regions.length);
  for (const r of regions) {
    for (const a of axes) {
      const [lower, peak, upper] = r[a] ?? [0, 0, 0];
      regionList.f2dot14(lower).f2dot14(peak).f2dot14(upper);
    }
  }
  const varData = new BinaryWriter(6 + regions.length * 2 + rows.length * regions.length * 4);
  varData.uint16(rows.length).uint16((long ? 0x8000 : 0) | regions.length).uint16(regions.length);
  regions.forEach((_, i) => varData.uint16(i));
  for (const row of rows) for (const v of row) (long ? varData.int32(v) : varData.int16(v));

  const rl = regionList.toUint8Array();
  const vd = varData.toUint8Array();
  const header = 2 + 4 + 2 + 4;
  const store = new BinaryWriter(header + rl.length + vd.length);
  store.uint16(1).uint32(header).uint16(1).uint32(header + rl.length);
  store.bytes(rl).bytes(vd);
  return store.toUint8Array();
}

/** HVAR with an implicit advance mapping (glyph ID = item in the one VarData). */
function encodeHvar(advanceDeltas: { support: Support; delta: number }[][], axes: string[]): Uint8Array {
  const w = new BinaryWriter(20);
  w.uint16(1).uint16(0).uint32(20).uint32(0).uint32(0).uint32(0);
  w.bytes(encodeItemVariationStore(advanceDeltas, axes));
  return w.toUint8Array();
}

/** MVAR value records (sorted by tag), each pointing at its row of the store. */
function encodeMvar(records: { tag: string; deltas: { support: Support; delta: number }[] }[], axes: string[]): Uint8Array {
  const sorted = [...records].sort((a, b) => (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0));
  const header = 12 + sorted.length * 8;
  const w = new BinaryWriter(header);
  w.uint16(1).uint16(0).uint16(0).uint16(8).uint16(sorted.length).uint16(u16Offset(header));
  sorted.forEach((r, i) => w.tag(r.tag).uint16(0).uint16(i));
  w.bytes(encodeItemVariationStore(sorted.map((r) => r.deltas), axes));
  return w.toUint8Array();
}

function u16Offset(v: number): number {
  if (v > 0xffff) throw new RangeError("MVAR has too many value records");
  return v;
}

/**
 * The metrics MVAR can vary (fontTools.varLib.mvar.MVAR_ENTRIES without vhea
 * and gasp, which these fonts do not have): tag, table and offset, and
 * whether the field is unsigned.
 */
const MVAR_FIELDS: { tag: string; table: "OS/2" | "hhea" | "post"; offset: number; unsigned?: boolean }[] = [
  { tag: "hasc", table: "OS/2", offset: 68 },
  { tag: "hdsc", table: "OS/2", offset: 70 },
  { tag: "hlgp", table: "OS/2", offset: 72 },
  { tag: "hcla", table: "OS/2", offset: 74, unsigned: true },
  { tag: "hcld", table: "OS/2", offset: 76, unsigned: true },
  { tag: "xhgt", table: "OS/2", offset: 86 },
  { tag: "cpht", table: "OS/2", offset: 88 },
  { tag: "sbxs", table: "OS/2", offset: 10 },
  { tag: "sbys", table: "OS/2", offset: 12 },
  { tag: "sbxo", table: "OS/2", offset: 14 },
  { tag: "sbyo", table: "OS/2", offset: 16 },
  { tag: "spxs", table: "OS/2", offset: 18 },
  { tag: "spys", table: "OS/2", offset: 20 },
  { tag: "spxo", table: "OS/2", offset: 22 },
  { tag: "spyo", table: "OS/2", offset: 24 },
  { tag: "strs", table: "OS/2", offset: 26 },
  { tag: "stro", table: "OS/2", offset: 28 },
  { tag: "hcrs", table: "hhea", offset: 18 },
  { tag: "hcrn", table: "hhea", offset: 20 },
  { tag: "hcof", table: "hhea", offset: 22 },
  { tag: "undo", table: "post", offset: 8 },
  { tag: "unds", table: "post", offset: 10 },
];

function readField(table: Uint8Array, offset: number, unsigned = false): number {
  const v = new DataView(table.buffer, table.byteOffset, table.byteLength);
  return unsigned ? v.getUint16(offset) : v.getInt16(offset);
}

function encodeFvar(
  axes: { tag: string; min: number; def: number; max: number; nameID: number }[],
  instances: { nameID: number; psNameID: number; coords: number[] }[]
): Uint8Array {
  const instanceSize = 4 + axes.length * 4 + 2;
  const w = new BinaryWriter(16 + axes.length * 20 + instances.length * instanceSize);
  w.uint16(1).uint16(0).uint16(16).uint16(2);
  w.uint16(axes.length).uint16(20).uint16(instances.length).uint16(instanceSize);
  for (const a of axes) {
    w.tag(a.tag).fixed1616(a.min).fixed1616(a.def).fixed1616(a.max).uint16(0).uint16(a.nameID);
  }
  for (const inst of instances) {
    w.uint16(inst.nameID).uint16(0);
    for (const c of inst.coords) w.fixed1616(c);
    w.uint16(inst.psNameID);
  }
  return w.toUint8Array();
}

function encodeStat(
  axes: { tag: string; nameID: number }[],
  values: { axisIndex: number; nameID: number; value: number; elidable: boolean }[]
): Uint8Array {
  const designAxesOffset = 20;
  const valueOffsetsOffset = designAxesOffset + axes.length * 8;
  const w = new BinaryWriter(valueOffsetsOffset + values.length * 14);
  w.uint16(1).uint16(1).uint16(8).uint16(axes.length).uint32(designAxesOffset);
  w.uint16(values.length).uint32(values.length > 0 ? valueOffsetsOffset : 0).uint16(2);
  axes.forEach((a, i) => w.tag(a.tag).uint16(a.nameID).uint16(i));
  values.forEach((_, i) => w.uint16(values.length * 2 + i * 12));
  for (const v of values) {
    w.uint16(1).uint16(v.axisIndex).uint16(v.elidable ? 0x0002 : 0).uint16(v.nameID).fixed1616(v.value);
  }
  return w.toUint8Array();
}

// ---------------------------------------------------------------------------

/**
 * Compiles the project's masters into a variable TrueType font. Throws
 * IncompatibleMastersError when the masters cannot be interpolated.
 */
export function compileVariableTTF(
  project: FontProject,
  options: VariableCompileOptions = {}
): { bytes: Uint8Array; report: VariableCompileReport } {
  const axesIn = project.axes ?? [];
  const mastersIn = project.masters ?? [];
  const problems: string[] = [];
  if (axesIn.length === 0) problems.push("the project has no design axes");
  if (mastersIn.length < 2) problems.push("a variable font needs at least two masters");
  for (const a of axesIn) {
    if (!/^[\x20-\x7e]{1,4}$/.test(a.tag)) problems.push(`axis tag '${a.tag}' is not 1 to 4 printable ASCII characters`);
    if (!(a.min <= a.default && a.default <= a.max) || a.min === a.max) problems.push(`axis '${a.tag}' needs min <= default <= max and a range`);
  }
  if (problems.length > 0) throw new IncompatibleMastersError(problems);

  const axisTags = axesIn.map((a) => a.tag);
  const masters: ResolvedMaster[] = mastersIn.map((master) => {
    const location: Location = {};
    for (const a of axesIn) {
      const v = master.location[a.tag] ?? a.default;
      if (v < a.min || v > a.max) problems.push(`master '${master.name || master.id}' lies outside axis '${a.tag}' (${v})`);
      const n = quantize(normalizeValue(v, a.min, a.default, a.max));
      if (n !== 0) location[a.tag] = n;
    }
    return { master, location };
  });
  const defaultIndex = masters.findIndex((m) => Object.keys(m.location).length === 0);
  if (defaultIndex < 0) problems.push("no master sits at the default of every axis");
  if (problems.length > 0) throw new IncompatibleMastersError(problems);

  let model: VariationModel;
  try {
    model = new VariationModel(
      masters.map((m) => m.location),
      axisTags
    );
  } catch (e) {
    throw new IncompatibleMastersError([(e as Error).message]);
  }

  const tolerance = options.quadraticTolerance ?? 1;
  const { projects, present } = masterProjects(project, masters, defaultIndex, tolerance, problems);
  if (problems.length > 0) throw new IncompatibleMastersError(problems);

  // The default master is the font; the others only contribute outlines.
  const { optimizeDeltas: _optimize, ...ttfOptions } = options;
  const base = compileTTF(projects[defaultIndex], { ...ttfOptions, format: "ttf" });
  const tables = readSfntTables(base.bytes).tables;
  const table = (tag: string) => tables.find((t) => t.tag === tag)!.data;
  const glyphOrder = base.report.glyphCount;
  const names = resolveOrderedGlyphs(projects[defaultIndex]).map((g) => g.name);

  const metricTables: Record<"OS/2" | "hhea" | "post", Uint8Array>[] = [];
  const perMaster = projects.map((p, i) => {
    if (i === defaultIndex) {
      metricTables[i] = { "OS/2": table("OS/2"), hhea: table("hhea"), post: table("post") };
      return readGlyphs(table("glyf"), table("loca"), table("hmtx"), glyphOrder);
    }
    const warnings: string[] = [];
    const built = buildGlyfLocaHmtx(p, tolerance, warnings);
    base.report.warnings.push(...warnings.map((w) => `master '${masters[i].master.name || masters[i].master.id}': ${w}`));
    metricTables[i] = {
      "OS/2": buildOS2Table(p, built, collectCodepointMap(built.glyphs), false),
      hhea: buildHheaTable(p, built),
      post: buildPostTable(p, built.glyphs),
    };
    // Long loca: buildGlyfLocaHmtx writes 32-bit offsets.
    return readGlyphs(built.glyf, built.loca, built.hmtx, built.glyphs.length);
  });
  // Font-wide metrics that differ between masters go to MVAR, as varLib puts them.
  const mvarRecords: { tag: string; deltas: { support: Support; delta: number }[] }[] = [];
  for (const field of MVAR_FIELDS) {
    const values = metricTables.map((t) => readField(t[field.table], field.offset, field.unsigned));
    if (values.every((v) => v === values[0])) continue;
    const deltas = model.getDeltas(values.map((v) => [v]));
    mvarRecords.push({
      tag: field.tag,
      deltas: deltas.slice(1).map((d, k) => ({ support: model.supports[k + 1], delta: d[0] })).filter((d) => d.delta !== 0),
    });
  }
  // head.indexToLocFormat of the default master tells how its loca is stored.
  const head = table("head");
  if (new DataView(head.buffer, head.byteOffset, head.byteLength).getInt16(50) !== 1) {
    throw new Error("expected a long loca table");
  }

  const variations: TupleVar[][] = [];
  const advanceDeltas: { support: Support; delta: number }[][] = [];
  let varied = 0;
  for (let gid = 0; gid < glyphOrder; gid++) {
    const name = names[gid];
    const drawn = present.get(name) ?? masters.map(() => true); // synthesized .notdef / space
    const items = perMaster.map((glyphs, i) => (drawn[i] ? glyphs[gid] : null));
    const { model: sub, items: used } = model.subModel(items);
    const ref = used.find((_, k) => k === 0)!;
    const mismatch = used.find((g) => g.controls !== ref.controls || g.coords.length !== ref.coords.length);
    if (mismatch) {
      problems.push(`glyph '${name}' compiles to different point structures in its masters (an on-curve point that falls exactly halfway between two off-curve points in only some masters, or duplicate points)`);
      variations.push([]);
      advanceDeltas.push([]);
      continue;
    }
    const deltas = sub.getDeltas(used.map((g) => g.coords));
    const vars: TupleVar[] = [];
    const adv: { support: Support; delta: number }[] = [];
    const advIndex = ref.coords.length - 6; // x of the second phantom point
    for (let k = 1; k < deltas.length; k++) {
      if (deltas[k].every((v) => v === 0)) continue;
      const v: TupleVar = { support: sub.supports[k], deltas: deltas[k], points: null };
      vars.push(options.optimizeDeltas === false ? v : optimizeTuple(v, deltas[0], ref.endPts));
    }
    // Advance deltas as varLib computes them for HVAR: a model of the advances alone.
    const advValues = used.map((g) => [g.coords[advIndex] - g.coords[advIndex - 2]]);
    const advModelDeltas = sub.getDeltas(advValues);
    for (let k = 1; k < advModelDeltas.length; k++) {
      if (advModelDeltas[k][0] !== 0) adv.push({ support: sub.supports[k], delta: advModelDeltas[k][0] });
    }
    if (vars.length > 0) varied++;
    variations.push(vars);
    advanceDeltas.push(adv);
  }
  if (problems.length > 0) throw new IncompatibleMastersError(problems);

  // Names for axes and instances, from 256 on.
  const extraNames: { nameID: number; value: string }[] = [];
  const nameIdFor = new Map<string, number>();
  const nameId = (value: string): number => {
    let id = nameIdFor.get(value);
    if (id === undefined) {
      id = 256 + extraNames.length;
      extraNames.push({ nameID: id, value });
      nameIdFor.set(value, id);
    }
    return id;
  };
  const axisRecords = axesIn.map((a) => ({ tag: a.tag, min: a.min, def: a.default, max: a.max, nameID: nameId(a.name || a.tag) }));
  const instances: { nameID: number; psNameID: number; coords: number[] }[] = [];
  const statValues: { axisIndex: number; nameID: number; value: number; elidable: boolean }[] = [];
  const statSeen = new Set<string>();
  for (const inst of project.instances ?? []) {
    const coords = axesIn.map((a) => inst.location[a.tag] ?? a.default);
    if (coords.some((v, i) => v < axesIn[i].min || v > axesIn[i].max)) {
      base.report.warnings.push(`instance '${inst.name}' lies outside the axes and was left out of fvar`);
      continue;
    }
    const psNameID = inst.postscriptName ? nameId(inst.postscriptName) : 0xffff;
    instances.push({ nameID: nameId(inst.name), psNameID, coords });
    const off = coords.map((v, i) => v !== axesIn[i].default);
    const moving = off.filter(Boolean).length;
    const axisIndex = moving === 1 ? off.indexOf(true) : moving === 0 && axesIn.length === 1 ? 0 : -1;
    if (axisIndex >= 0) {
      const key = `${axisIndex}:${coords[axisIndex]}`;
      if (!statSeen.has(key)) {
        statSeen.add(key);
        statValues.push({ axisIndex, nameID: nameId(inst.name), value: coords[axisIndex], elidable: coords[axisIndex] === axesIn[axisIndex].default });
      }
    }
  }

  const out: TableEntry[] = tables
    .filter((t) => t.tag !== "name")
    .map((t) => ({ tag: t.tag, data: t.data }));
  out.push({ tag: "name", data: buildNameTable(projects[defaultIndex], extraNames) });
  out.push({ tag: "fvar", data: encodeFvar(axisRecords, instances) });
  out.push({ tag: "gvar", data: encodeGvar(variations, axisTags) });
  out.push({ tag: "HVAR", data: encodeHvar(advanceDeltas, axisTags) });
  if (mvarRecords.length > 0) out.push({ tag: "MVAR", data: encodeMvar(mvarRecords, axisTags) });
  out.push({ tag: "STAT", data: encodeStat(axisRecords, statValues) });

  return {
    bytes: assembleSfnt(out),
    report: {
      ...base.report,
      axes: axesIn.length,
      masters: masters.length,
      instances: instances.length,
      variedGlyphs: varied,
    },
  };
}
