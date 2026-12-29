/** Sidebearings, advance widths, optical spacing/kerning, and metrics keys. */
export { getSidebearings, glyphBounds, partUsers, placeGlyph, setAdvanceWidth, setSidebearings } from "./sidebearings.js";
export { applyMetricsKeys } from "./keys.js";
export { autoKernPair, autoKernProject, autoKerningClasses, autoSpaceProject } from "./optical.js";
export { masterMetrics, upright } from "./sidebearings.js";
export type { AutoKernOptions, AutoKernResult, AutoSpaceOptions, AutoSpaceResult } from "./optical.js";
