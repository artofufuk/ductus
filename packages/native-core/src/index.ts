/**
 * @ductus/native-core: the C++20 geometry and TrueType kernels in cpp/,
 * compiled to a freestanding wasm32 module and embedded in this package.
 *
 * The module runs wherever WebAssembly does (Illustrator's CEP panel, Node,
 * browsers) and needs no file access. Every entry point returns `null` when
 * the module is unavailable or a call fails, and callers then use their
 * TypeScript implementation, which produces identical results.
 *
 * Browser-safe: no Node built-ins.
 */
import type { GlyphContour } from "@ductus/shared";
import { SOURCE_SHA256, WASM_BASE64, WASM_BYTE_LENGTH, WASM_SHA256 } from "./wasm-binary.generated.js";

export { SOURCE_SHA256, WASM_SHA256, WASM_BYTE_LENGTH };

/** ABI version the TypeScript bindings were written for (DT_ABI_VERSION). */
export const NATIVE_ABI_VERSION = 1;

const NODE_STRIDE = 7;
const CONTOUR_STRIDE = 2;
const CONTOUR_CLOSED = 1;
const ERR_CAPACITY = -1;

/** Maximum self-intersections reported for one glyph (DT_MAX_INTERSECTIONS). */
export const MAX_INTERSECTIONS = 32;

export const GLYPH_BAD_CONTOUR_DROPPED = 1;
export const GLYPH_INT16_OVERFLOW = 2;
export const GLYPH_LIMIT_EXCEEDED = 4;

export interface SimpleGlyphResult {
  /** Encoded `glyf` record (padded to 4 bytes); empty for an empty glyph. */
  bytes: Uint8Array;
  bbox: { xMin: number; yMin: number; xMax: number; yMax: number } | null;
  pointCount: number;
  contourCount: number;
  /** Bit set of GLYPH_* flags. */
  status: number;
  /** Index of the first contour skipped for invalid coordinates, or -1. */
  firstBadContour: number;
}

export interface CharstringResult {
  /** Type 2 charstring bytes, ending with endchar. */
  bytes: Uint8Array;
  /** Integer bounds (floor / ceil of the exact curve bounds), or null when empty. */
  bbox: { xMin: number; yMin: number; xMax: number; yMax: number } | null;
  contourCount: number;
  pointCount: number;
  /** Bit set of GLYPH_* flags. */
  status: number;
  firstBadContour: number;
}

export interface NestingResult {
  depths: Int32Array;
  /** Signed areas; > 0 means counter-clockwise. */
  areas: Float64Array;
}

export interface SelfIntersection {
  contourIndex: number;
  nodeA: number;
  nodeB: number;
  x: number;
  y: number;
}

export interface SelfIntersectionResult {
  hits: SelfIntersection[];
  truncated: boolean;
}

export type NativeCoreState = "idle" | "loading" | "ready" | "failed" | "disabled";

interface WasmExports extends IupExports {
  memory: { buffer: ArrayBuffer };
  dt_abi_version(): number;
  dt_scratch(bytes: number): number;
  dt_truetype_capacity(nodeCount: number): number;
  dt_glyph_scratch_capacity(contours: number, contourCount: number): number;
  dt_glyph_byte_capacity(points: number, contours: number): number;
  dt_build_simple_glyph(
    nodes: number,
    nodeTotal: number,
    contours: number,
    contourCount: number,
    tolerance: number,
    out: number,
    outCapacity: number,
    scratch: number,
    scratchCapacity: number,
    info: number
  ): number;
  dt_flatten_capacity(contours: number, contourCount: number, steps: number): number;
  dt_nesting_depths(
    nodes: number,
    nodeTotal: number,
    contours: number,
    contourCount: number,
    steps: number,
    scratch: number,
    scratchCapacity: number,
    outDepths: number,
    outAreas: number
  ): number;
  dt_intersection_scratch(contours: number, contourCount: number, steps: number): number;
  dt_charstring_capacity(contours: number, contourCount: number): number;
  dt_build_charstring(
    nodes: number,
    nodeTotal: number,
    contours: number,
    contourCount: number,
    width: number,
    out: number,
    outCapacity: number,
    info: number
  ): number;
  dt_self_intersections(
    nodes: number,
    nodeTotal: number,
    contours: number,
    contourCount: number,
    steps: number,
    scratch: number,
    scratchCapacity: number,
    outIds: number,
    outXy: number,
    outCapacity: number,
    outTruncated: number
  ): number;
}

interface IupExports {
  dt_iup_scratch_capacity(pointCount: number): number;
  dt_iup_optimize(
    coords: number,
    deltas: number,
    pointCount: number,
    ends: number,
    endCount: number,
    tolerance: number,
    keep: number,
    scratch: number,
    scratchCapacity: number
  ): number;
}

interface WasmApi {
  Module: new (bytes: Uint8Array) => object;
  Instance: new (module: object, imports: object) => { exports: unknown };
  compile(bytes: Uint8Array): Promise<object>;
  instantiate(module: object, imports: object): Promise<{ exports: unknown }>;
}

let state: NativeCoreState = "idle";
let lastError: string | undefined;
let exportsRef: WasmExports | null = null;
let enabledOverride: boolean | undefined;
let pending: Promise<boolean> | null = null;

function wasmApi(): WasmApi | null {
  const w = (globalThis as { WebAssembly?: WasmApi }).WebAssembly;
  return w && typeof w.Module === "function" ? w : null;
}

function envDisabled(): boolean {
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  const flag = proc?.env?.DUCTUS_NATIVE;
  return flag === "0" || flag === "off" || flag === "false";
}

function isEnabled(): boolean {
  return enabledOverride ?? !envDisabled();
}

function decodeBase64(b64: string): Uint8Array {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const lookup = new Uint8Array(128).fill(255);
  for (let i = 0; i < alphabet.length; i++) lookup[alphabet.charCodeAt(i)] = i;
  const clean = b64.replace(/=+$/, "");
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let bits = 0;
  let value = 0;
  let pos = 0;
  for (let i = 0; i < clean.length; i++) {
    const code = clean.charCodeAt(i);
    const v = code < 128 ? lookup[code] : 255;
    if (v === 255) throw new Error(`invalid base64 character at ${i}`);
    value = (value << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[pos++] = (value >> bits) & 0xff;
    }
  }
  return out.subarray(0, pos);
}

function adopt(exportsObj: unknown): void {
  const ex = exportsObj as WasmExports;
  const version = ex.dt_abi_version();
  if (version !== NATIVE_ABI_VERSION) {
    throw new Error(`native core ABI ${version} does not match bindings ABI ${NATIVE_ABI_VERSION}`);
  }
  exportsRef = ex;
  state = "ready";
  lastError = undefined;
}

function fail(err: unknown): void {
  exportsRef = null;
  state = "failed";
  lastError = err instanceof Error ? err.message : String(err);
}

function moduleBytes(): Uint8Array {
  const bytes = decodeBase64(WASM_BASE64);
  if (bytes.length !== WASM_BYTE_LENGTH) {
    throw new Error(`embedded wasm is ${bytes.length} bytes, expected ${WASM_BYTE_LENGTH}`);
  }
  return bytes;
}

/**
 * Loads the module asynchronously. Use this where synchronous compilation is
 * not allowed (Chromium refuses it on the main thread for modules over 4 KB).
 * Resolves to whether the native core is ready.
 */
export function initNativeCore(): Promise<boolean> {
  if (!isEnabled()) {
    state = "disabled";
    return Promise.resolve(false);
  }
  if (state === "ready") return Promise.resolve(true);
  if (pending) return pending;
  const api = wasmApi();
  if (!api) {
    fail(new Error("WebAssembly is not available"));
    return Promise.resolve(false);
  }
  state = "loading";
  pending = (async () => {
    try {
      const module = await api.compile(moduleBytes());
      const instance = await api.instantiate(module, {});
      adopt(instance.exports);
      return true;
    } catch (err) {
      fail(err);
      return false;
    } finally {
      pending = null;
    }
  })();
  return pending;
}

/**
 * The loaded module, or null. The first call loads it synchronously where the
 * host allows that (Node, workers) and otherwise starts an asynchronous load
 * and returns null until it completes.
 */
function core(): WasmExports | null {
  if (state === "ready") return exportsRef;
  if (!isEnabled()) {
    state = "disabled";
    return null;
  }
  if (state !== "idle") return null;
  const api = wasmApi();
  if (!api) {
    fail(new Error("WebAssembly is not available"));
    return null;
  }
  try {
    const instance = new api.Instance(new api.Module(moduleBytes()), {});
    adopt(instance.exports);
    return exportsRef;
  } catch {
    // Synchronous compilation refused (browser main thread): load in the background.
    void initNativeCore();
    return null;
  }
}

/**
 * Loads the module now where the host allows synchronous compilation (Node,
 * workers) and otherwise starts loading it in the background. Packages that
 * use the native core call this when they are imported, so the Illustrator
 * panel, where Chromium refuses synchronous compilation on the main thread,
 * has the module ready before the first compile. Never throws or rejects.
 */
export function preloadNativeCore(): void {
  if (state === "idle") core();
}

/** Current loader state and the last error, if any. */
export function nativeCoreStatus(): { state: NativeCoreState; error?: string } {
  return lastError ? { state, error: lastError } : { state };
}

/** True when the native core is loaded (loading it synchronously if possible). */
export function nativeCoreAvailable(): boolean {
  return core() !== null;
}

/**
 * Turns the native path on or off for this process. `undefined` restores the
 * default (on unless the DUCTUS_NATIVE environment variable is 0/off/false).
 */
export function setNativeCoreEnabled(enabled: boolean | undefined): void {
  enabledOverride = enabled;
  if (enabled === false) {
    state = "disabled";
  } else if (state === "disabled" || state === "failed") {
    state = exportsRef ? "ready" : "idle";
  }
}

// ---------------------------------------------------------------------------
// Marshalling

interface Layout {
  size: number;
  offsets: number[];
}

/** Lays out regions (in bytes, each 8-byte aligned) inside one scratch block. */
function layout(sizes: number[]): Layout {
  const offsets: number[] = [];
  let size = 0;
  for (const s of sizes) {
    offsets.push(size);
    size += (s + 7) & ~7;
  }
  return { size, offsets };
}

function nodeTotal(contours: GlyphContour[]): number {
  let total = 0;
  for (const c of contours) total += c.nodes.length;
  return total;
}

function writeContours(
  buffer: ArrayBuffer,
  base: number,
  nodesAt: number,
  descAt: number,
  contours: GlyphContour[],
  total: number
): void {
  const nodes = new Float64Array(buffer, base + nodesAt, total * NODE_STRIDE);
  const desc = new Int32Array(buffer, base + descAt, contours.length * CONTOUR_STRIDE);
  let k = 0;
  for (let c = 0; c < contours.length; c++) {
    const contour = contours[c];
    desc[c * 2] = contour.nodes.length;
    desc[c * 2 + 1] = contour.closed ? CONTOUR_CLOSED : 0;
    for (const n of contour.nodes) {
      nodes[k] = n.x;
      nodes[k + 1] = n.y;
      nodes[k + 2] = n.inX;
      nodes[k + 3] = n.inY;
      nodes[k + 4] = n.outX;
      nodes[k + 5] = n.outY;
      nodes[k + 6] = n.degree;
      k += NODE_STRIDE;
    }
  }
}

/** Runs `body`; on any trap or exception, disables the native path. */
function guarded<T>(body: (ex: WasmExports) => T | null): T | null {
  const ex = core();
  if (!ex) return null;
  try {
    return body(ex);
  } catch (err) {
    fail(err);
    return null;
  }
}

/** Descriptor-only capacity query: writes the contour table and asks the module. */
function withDescriptors<T>(
  ex: WasmExports,
  contours: GlyphContour[],
  query: (descPtr: number) => T
): T {
  const bytes = Math.max(8, contours.length * CONTOUR_STRIDE * 4);
  const base = ex.dt_scratch(bytes);
  if (!base) throw new Error("native core: out of memory");
  const desc = new Int32Array(ex.memory.buffer, base, contours.length * CONTOUR_STRIDE);
  for (let c = 0; c < contours.length; c++) {
    desc[c * 2] = contours[c].nodes.length;
    desc[c * 2 + 1] = contours[c].closed ? CONTOUR_CLOSED : 0;
  }
  return query(base);
}

/**
 * Converts contours (PostScript direction, cubic/quadratic/line) into a
 * TrueType simple-glyph record. Same output as the compiler's TypeScript path.
 */
export function buildSimpleGlyph(contours: GlyphContour[], tolerance: number): SimpleGlyphResult | null {
  return guarded((ex) => {
    const total = nodeTotal(contours);
    const count = contours.length;
    const scratchInts = withDescriptors(ex, contours, (d) => ex.dt_glyph_scratch_capacity(d, count));
    if (scratchInts < 0) return null;
    // Every TrueType point uses one flag slot plus a (x, y, on) triple, so the
    // point count is at most a quarter of the scratch the module asked for.
    const byteCap = ex.dt_glyph_byte_capacity(Math.floor(scratchInts / 4) + 1, count);
    if (byteCap < 0) return null;
    const plan = layout([total * NODE_STRIDE * 8, count * CONTOUR_STRIDE * 4, scratchInts * 4, byteCap, 32]);
    const base = ex.dt_scratch(plan.size);
    if (!base) return null;
    const [nodesAt, descAt, scratchAt, outAt, infoAt] = plan.offsets;
    writeContours(ex.memory.buffer, base, nodesAt, descAt, contours, total);
    const written = ex.dt_build_simple_glyph(
      base + nodesAt,
      total,
      base + descAt,
      count,
      tolerance,
      base + outAt,
      byteCap,
      base + scratchAt,
      scratchInts,
      base + infoAt
    );
    if (written < 0) {
      if (written === ERR_CAPACITY) throw new Error("native core: glyph buffer too small");
      return null;
    }
    const info = new Int32Array(ex.memory.buffer, base + infoAt, 8);
    const bytes = new Uint8Array(ex.memory.buffer, base + outAt, written).slice();
    const contourCount = info[5];
    return {
      bytes,
      bbox: contourCount > 0 ? { xMin: info[0], yMin: info[1], xMax: info[2], yMax: info[3] } : null,
      pointCount: info[4],
      contourCount,
      status: info[6],
      firstBadContour: info[7],
    };
  });
}

/**
 * Encodes contours as a CFF Type 2 charstring with the given advance width
 * (relative to nominalWidthX = defaultWidthX = 0). Same output as the
 * compiler's TypeScript path.
 */
export function buildCharstring(contours: GlyphContour[], width: number): CharstringResult | null {
  return guarded((ex) => {
    const total = nodeTotal(contours);
    const count = contours.length;
    const cap = withDescriptors(ex, contours, (d) => ex.dt_charstring_capacity(d, count));
    if (cap < 0) return null;
    const plan = layout([total * NODE_STRIDE * 8, count * CONTOUR_STRIDE * 4, cap, 32]);
    const base = ex.dt_scratch(plan.size);
    if (!base) return null;
    const [nodesAt, descAt, outAt, infoAt] = plan.offsets;
    writeContours(ex.memory.buffer, base, nodesAt, descAt, contours, total);
    const written = ex.dt_build_charstring(base + nodesAt, total, base + descAt, count, width | 0, base + outAt, cap, base + infoAt);
    if (written < 0) {
      if (written === ERR_CAPACITY) throw new Error("native core: charstring buffer too small");
      return null;
    }
    const info = new Int32Array(ex.memory.buffer, base + infoAt, 8);
    const contourCount = info[5];
    return {
      bytes: new Uint8Array(ex.memory.buffer, base + outAt, written).slice(),
      bbox: contourCount > 0 ? { xMin: info[0], yMin: info[1], xMax: info[2], yMax: info[3] } : null,
      contourCount,
      pointCount: info[4],
      status: info[6],
      firstBadContour: info[7],
    };
  });
}

/**
 * Nesting depth (even = outer, odd = counter) and signed area of every
 * contour; same rules as @ductus/font-engine contourNestingDepths().
 */
export function nestingDepths(contours: GlyphContour[], steps = 16): NestingResult | null {
  return guarded((ex) => {
    const total = nodeTotal(contours);
    const count = contours.length;
    const scratchDoubles = withDescriptors(ex, contours, (d) => ex.dt_flatten_capacity(d, count, steps));
    if (scratchDoubles < 0) return null;
    const plan = layout([total * NODE_STRIDE * 8, count * CONTOUR_STRIDE * 4, scratchDoubles * 8, count * 4, count * 8]);
    const base = ex.dt_scratch(plan.size);
    if (!base) return null;
    const [nodesAt, descAt, scratchAt, depthsAt, areasAt] = plan.offsets;
    writeContours(ex.memory.buffer, base, nodesAt, descAt, contours, total);
    const rc = ex.dt_nesting_depths(
      base + nodesAt,
      total,
      base + descAt,
      count,
      steps,
      base + scratchAt,
      scratchDoubles,
      base + depthsAt,
      base + areasAt
    );
    if (rc < 0) return null;
    return {
      depths: new Int32Array(ex.memory.buffer, base + depthsAt, count).slice(),
      areas: new Float64Array(ex.memory.buffer, base + areasAt, count).slice(),
    };
  });
}

/**
 * Points where closed contours cross themselves, smallest (contour, nodeA,
 * nodeB) first, one record per node pair, at most `limit` records.
 */
export function selfIntersections(
  contours: GlyphContour[],
  steps = 16,
  limit = MAX_INTERSECTIONS
): SelfIntersectionResult | null {
  return guarded((ex) => {
    const cap = Math.max(0, Math.min(MAX_INTERSECTIONS, Math.floor(limit)));
    const total = nodeTotal(contours);
    const count = contours.length;
    const scratchDoubles = withDescriptors(ex, contours, (d) => ex.dt_intersection_scratch(d, count, steps));
    if (scratchDoubles < 0) return null;
    const plan = layout([
      total * NODE_STRIDE * 8,
      count * CONTOUR_STRIDE * 4,
      scratchDoubles * 8,
      Math.max(1, cap) * 12,
      Math.max(1, cap) * 16,
      4,
    ]);
    const base = ex.dt_scratch(plan.size);
    if (!base) return null;
    const [nodesAt, descAt, scratchAt, idsAt, xyAt, truncAt] = plan.offsets;
    writeContours(ex.memory.buffer, base, nodesAt, descAt, contours, total);
    const n = ex.dt_self_intersections(
      base + nodesAt,
      total,
      base + descAt,
      count,
      steps,
      base + scratchAt,
      scratchDoubles,
      base + idsAt,
      base + xyAt,
      cap,
      base + truncAt
    );
    if (n < 0) return null;
    const ids = new Int32Array(ex.memory.buffer, base + idsAt, n * 3);
    const xy = new Float64Array(ex.memory.buffer, base + xyAt, n * 2);
    const hits: SelfIntersection[] = [];
    for (let i = 0; i < n; i++) {
      hits.push({ contourIndex: ids[i * 3], nodeA: ids[i * 3 + 1], nodeB: ids[i * 3 + 2], x: xy[i * 2], y: xy[i * 2 + 1] });
    }
    const truncated = new Int32Array(ex.memory.buffer, base + truncAt, 1)[0] !== 0;
    return { hits, truncated };
  });
}

/**
 * IUP optimization of one gvar tuple (fontTools iup_delta_optimize for
 * integer coordinates and deltas): 1 for every point whose delta must be
 * stored. `coords` and `deltas` are interleaved x, y with the four phantom
 * points last; `endPts` ends each contour before them. Same result as the
 * compiler's TypeScript reference.
 */
export function iupOptimize(
  coords: ArrayLike<number>,
  deltas: ArrayLike<number>,
  endPts: ArrayLike<number>,
  tolerance: number
): Uint8Array | null {
  return guarded((ex) => {
    const points = coords.length / 2;
    const scratchInts = ex.dt_iup_scratch_capacity(points);
    if (scratchInts < 0) return null;
    const plan = layout([points * 16, points * 16, Math.max(1, endPts.length) * 4, points, scratchInts * 4]);
    const base = ex.dt_scratch(plan.size);
    if (!base) return null;
    const [coordsAt, deltasAt, endsAt, keepAt, scratchAt] = plan.offsets;
    const buffer = ex.memory.buffer;
    new Float64Array(buffer, base + coordsAt, points * 2).set(coords);
    new Float64Array(buffer, base + deltasAt, points * 2).set(deltas);
    new Int32Array(buffer, base + endsAt, endPts.length).set(endPts);
    const rc = ex.dt_iup_optimize(
      base + coordsAt,
      base + deltasAt,
      points,
      base + endsAt,
      endPts.length,
      tolerance,
      base + keepAt,
      base + scratchAt,
      scratchInts
    );
    if (rc < 0) return null;
    return new Uint8Array(buffer, base + keepAt, points).slice();
  });
}
