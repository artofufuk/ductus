/** What the wasm module exports. Arguments and results are described in cpp/include/ductus/core.h. */

/** ABI version the TypeScript bindings were written for (DT_ABI_VERSION). */
export const NATIVE_ABI_VERSION = 1;

/** Address of a buffer in the module's memory. */
type Pointer = number;

/** Nodes, their count, contours and their count: the first arguments of every outline kernel. */
export type OutlineArguments = [nodes: Pointer, nodeTotal: number, contours: Pointer, contourCount: number];

export interface WasmExports {
  memory: { buffer: ArrayBuffer };
  dt_abi_version(): number;
  dt_scratch(bytes: number): Pointer;

  dt_glyph_scratch_capacity(contours: Pointer, contourCount: number): number;
  dt_glyph_byte_capacity(points: number, contours: number): number;
  dt_build_simple_glyph(
    ...outline: [
      ...OutlineArguments,
      tolerance: number,
      out: Pointer,
      outCapacity: number,
      scratch: Pointer,
      scratchCapacity: number,
      info: Pointer,
    ]
  ): number;

  dt_charstring_capacity(contours: Pointer, contourCount: number): number;
  dt_build_charstring(
    ...outline: [...OutlineArguments, width: number, out: Pointer, outCapacity: number, info: Pointer]
  ): number;

  dt_flatten_capacity(contours: Pointer, contourCount: number, steps: number): number;
  dt_nesting_depths(
    ...outline: [
      ...OutlineArguments,
      steps: number,
      scratch: Pointer,
      scratchCapacity: number,
      outDepths: Pointer,
      outAreas: Pointer,
    ]
  ): number;

  dt_intersection_scratch(contours: Pointer, contourCount: number, steps: number): number;
  dt_self_intersections(
    ...outline: [
      ...OutlineArguments,
      steps: number,
      scratch: Pointer,
      scratchCapacity: number,
      outIds: Pointer,
      outXy: Pointer,
      outCapacity: number,
      outTruncated: Pointer,
    ]
  ): number;

  dt_iup_scratch_capacity(pointCount: number): number;
  dt_iup_optimize(
    coords: Pointer,
    deltas: Pointer,
    pointCount: number,
    ends: Pointer,
    endCount: number,
    tolerance: number,
    keep: Pointer,
    scratch: Pointer,
    scratchCapacity: number
  ): number;
}
