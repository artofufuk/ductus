/** Passing outlines and buffers to the wasm module. */
import type { GlyphContour } from "@ductus/shared";
import type { OutlineArguments, WasmExports } from "./exports.js";

/** Sizes of the values the kernels take and give, in bytes. */
export const I32 = 4;
export const F64 = 8;

/** DT_NODE_STRIDE, DT_CONTOUR_STRIDE and DT_CONTOUR_CLOSED. */
const NODE_STRIDE = 7;
const CONTOUR_STRIDE = 2;
const CONTOUR_CLOSED = 1;

const ERR_CAPACITY = -1;

/**
 * Buffers with one name each in the module's scratch memory. The next Block
 * takes the same memory, so results have to be copied out before it is made.
 */
export class Block<Name extends string> {
  /** Address of each buffer. */
  readonly at: Record<Name, number>;
  private readonly memory: ArrayBuffer;

  /** `sizes` are in bytes; every buffer starts on a multiple of 8. */
  constructor(core: WasmExports, sizes: Record<Name, number>) {
    const at = { ...sizes };
    let total = 0;
    for (const name in sizes) {
      at[name] = total;
      total += Math.ceil(sizes[name] / 8) * 8;
    }
    if (!Number.isFinite(total) || total < 0 || total > 0x7fffffff) throw new Error("native core: allocation too large");
    const base = core.dt_scratch(Math.max(8, total));
    if (base === 0) throw new Error("native core: out of memory");
    for (const name in sizes) at[name] += base;
    this.at = at;
    this.memory = core.memory.buffer;
  }

  bytes(name: Name, length: number): Uint8Array {
    return new Uint8Array(this.memory, this.at[name], length);
  }

  int32(name: Name, length: number): Int32Array {
    return new Int32Array(this.memory, this.at[name], length);
  }

  float64(name: Name, length: number): Float64Array {
    return new Float64Array(this.memory, this.at[name], length);
  }
}

/** A negative return code of a kernel as null; too small a buffer is a mistake here, not in the outline. */
export function checked(code: number): number | null {
  if (code === ERR_CAPACITY) throw new Error("native core: buffer too small");
  return code < 0 ? null : code;
}

function writeContours(contours: GlyphContour[], out: Int32Array): void {
  for (let i = 0; i < contours.length; i++) {
    out[i * CONTOUR_STRIDE] = contours[i].nodes.length;
    out[i * CONTOUR_STRIDE + 1] = contours[i].closed ? CONTOUR_CLOSED : 0;
  }
}

/** What a kernel says about contours before it gets their nodes, such as the size of a buffer it needs. */
export function queryContours(core: WasmExports, contours: GlyphContour[], query: (contoursAt: number) => number): number | null {
  const block = new Block(core, { contours: contours.length * CONTOUR_STRIDE * I32 });
  writeContours(contours, block.int32("contours", contours.length * CONTOUR_STRIDE));
  return checked(query(block.at.contours));
}

/** An outline in the module's memory, with the other buffers of a call. */
export function writeOutline<Name extends string>(
  core: WasmExports,
  contours: GlyphContour[],
  sizes: Record<Name, number>
): { block: Block<Name | "nodes" | "contours">; outline: OutlineArguments } {
  const nodeTotal = contours.reduce((total, { nodes }) => total + nodes.length, 0);
  const block = new Block<Name | "nodes" | "contours">(core, {
    nodes: nodeTotal * NODE_STRIDE * F64,
    contours: contours.length * CONTOUR_STRIDE * I32,
    ...sizes,
  });
  writeContours(contours, block.int32("contours", contours.length * CONTOUR_STRIDE));
  const out = block.float64("nodes", nodeTotal * NODE_STRIDE);
  let k = 0;
  for (const { nodes } of contours) {
    for (const node of nodes) {
      out[k++] = node.x;
      out[k++] = node.y;
      out[k++] = node.inX;
      out[k++] = node.inY;
      out[k++] = node.outX;
      out[k++] = node.outY;
      out[k++] = node.degree;
    }
  }
  return { block, outline: [block.at.nodes, nodeTotal, block.at.contours, contours.length] };
}
