/** Outline geometry: curves, contours, winding and node editing. */
export { cubicExtrema1D, evalCubic1D, evalQuad1D, quadExtrema1D } from "./bezier.js";
export { matrixBetween } from "./between.js";
export { compactContours, compactNode } from "./compact.js";
export * from "./nesting.js";
export * from "./edit.js";
export {
  contourArea,
  contoursBounds,
  flattenContour,
  reverseContour,
  roundContours,
  signedContourArea,
  transformContours,
} from "./contour.js";
export type { BoundingBox, Matrix } from "./contour.js";
export { growContours, keepHeights, slantContours } from "./restyle.js";
