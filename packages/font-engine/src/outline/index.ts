/** Outline geometry: curves, contours, winding and node editing. */
export { cubicExtrema1D, evalCubic1D, evalQuad1D, quadExtrema1D } from "./bezier.js";
export * from "./nesting.js";
export * from "./edit.js";
export {
  contourArea,
  contoursBounds,
  flattenContour,
  reverseContour,
  isColorFont,
  roundContours,
  signedContourArea,
  transformContours,
} from "./contour.js";
export type { BoundingBox, Matrix } from "./contour.js";
export { growContours, keepHeights, slantContours } from "./restyle.js";
