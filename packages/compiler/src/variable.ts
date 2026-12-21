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
 * Out of scope for now: avar (axis mappings), MVAR (varying vertical
 * metrics), cvar and hinting, and IUP optimization of the deltas.
 */
import type { FontMaster, FontProject, GlyphData, GlyphLayer } from "@ductus/shared";
import { BinaryWriter } from "./binary.js";
import { assembleSfnt, compileTTF, type CompileOptions, type CompileReport, type TableEntry } from "./compile.js";
import { buildGlyfLocaHmtx, resolveOrderedGlyphs } from "./glyf.js";
import { cubicToQuadraticCompatible } from "./quadratic.js";
import { buildNameTable } from "./tables.js";
import { readSfntTables } from "./woff2.js";

export type VariableCompileOptions = Omit<CompileOptions, "format">;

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
    let controls = "empty";
    let xMin = 0;
    if (end > start) {
      const nContours = gv.getInt16(start);
      xMin = gv.getInt16(start + 2);
      if (nContours >= 0) {
        const endPts: number[] = [];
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
      }
    }
    const left = xMin - lsb;
    coords.push(left, 0, left + advance, 0, 0, 0, 0, 0);
    out.push({ coords, controls, empty: end <= start });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Table encoders

/** Packed deltas: runs of zeros, bytes or words, at most 64 values each. */
function packDeltas(w: BinaryWriter, values: number[]): void {
  let i = 0;
  while (i < values.length) {
    const v = values[i];
    const kind = v === 0 ? 0 : v >= -128 && v <= 127 ? 1 : 2;
    let n = 1;
    while (n < 64 && i + n < values.length) {
      const u = values[i + n];
      const k = u === 0 ? 0 : u >= -128 && u <= 127 ? 1 : 2;
      if (k !== kind) break;
      n++;
    }
    if (kind === 0) w.uint8(0x80 | (n - 1));
    else if (kind === 1) {
      w.uint8(n - 1);
      for (let k = 0; k < n; k++) w.int8(values[i + k]);
    } else {
      w.uint8(0x40 | (n - 1));
      for (let k = 0; k < n; k++) w.int16(values[i + k]);
    }
    i += n;
  }
}

interface TupleVar {
  support: Support;
  deltas: number[]; // interleaved x, y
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
    const headers = new BinaryWriter(64);
    const data = new BinaryWriter(256);
    data.uint8(0); // shared point numbers: all points
    for (const v of vars) {
      const peak = peakOf(v.support, axes);
      const before = data.length;
      const xs = v.deltas.filter((_, k) => k % 2 === 0);
      const ys = v.deltas.filter((_, k) => k % 2 === 1);
      for (const d of v.deltas) {
        if (d < -32768 || d > 32767) throw new RangeError(`a point moves by ${d} font units, more than gvar can store`);
      }
      packDeltas(data, xs);
      packDeltas(data, ys);
      const size = data.length - before;
      if (size > 0xffff) throw new RangeError("a glyph variation is larger than 64 KB");
      let index = 0;
      const sharedAt = sharedIndex.get(peak.join(","));
      if (sharedAt === undefined) index |= 0x8000;
      else index |= sharedAt;
      const intermediate = needsIntermediate(v.support, axes);
      if (intermediate) index |= 0x4000;
      headers.uint16(size).uint16(index);
      if (sharedAt === undefined) for (const p of peak) headers.f2dot14(p);
      if (intermediate) {
        for (const a of axes) headers.f2dot14(v.support[a]?.[0] ?? 0);
        for (const a of axes) headers.f2dot14(v.support[a]?.[2] ?? 0);
      }
    }
    const h = headers.toUint8Array();
    const w = new BinaryWriter(4 + h.length + data.length + 1);
    w.uint16(0x8000 | vars.length).uint16(4 + h.length);
    w.bytes(h).bytes(data.toUint8Array());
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

/** HVAR with an implicit advance mapping (glyph ID = item in the one VarData). */
function encodeHvar(advanceDeltas: { support: Support; delta: number }[][], axes: string[]): Uint8Array {
  const regions: Support[] = [];
  const regionIndex = new Map<string, number>();
  const regionKey = (s: Support) => axes.map((a) => (s[a] ?? [0, 0, 0]).join(":")).join("|");
  for (const glyph of advanceDeltas) {
    for (const d of glyph) {
      const key = regionKey(d.support);
      if (!regionIndex.has(key)) {
        regionIndex.set(key, regions.length);
        regions.push(d.support);
      }
    }
  }
  const rows = advanceDeltas.map((glyph) => {
    const row = new Array<number>(regions.length).fill(0);
    for (const d of glyph) row[regionIndex.get(regionKey(d.support))!] += d.delta;
    return row;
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
  const storeHeader = 2 + 4 + 2 + 4;
  const store = new BinaryWriter(storeHeader + rl.length + vd.length);
  store.uint16(1).uint32(storeHeader).uint16(1).uint32(storeHeader + rl.length);
  store.bytes(rl).bytes(vd);

  const w = new BinaryWriter(20);
  w.uint16(1).uint16(0).uint32(20).uint32(0).uint32(0).uint32(0);
  w.bytes(store.toUint8Array());
  return w.toUint8Array();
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
  const base = compileTTF(projects[defaultIndex], { ...options, format: "ttf" });
  const tables = readSfntTables(base.bytes).tables;
  const table = (tag: string) => tables.find((t) => t.tag === tag)!.data;
  const glyphOrder = base.report.glyphCount;
  const names = resolveOrderedGlyphs(projects[defaultIndex]).map((g) => g.name);

  const perMaster = projects.map((p, i) => {
    if (i === defaultIndex) return readGlyphs(table("glyf"), table("loca"), table("hmtx"), glyphOrder);
    const warnings: string[] = [];
    const built = buildGlyfLocaHmtx(p, tolerance, warnings);
    base.report.warnings.push(...warnings.map((w) => `master '${masters[i].master.name || masters[i].master.id}': ${w}`));
    // Long loca: buildGlyfLocaHmtx writes 32-bit offsets.
    return readGlyphs(built.glyf, built.loca, built.hmtx, built.glyphs.length);
  });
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
      vars.push({ support: sub.supports[k], deltas: deltas[k] });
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
