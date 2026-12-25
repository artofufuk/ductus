/** Sidebearings, advance widths, optical spacing/kerning, and metrics keys. */
export { getSidebearings, glyphBounds, setAdvanceWidth, setSidebearings } from "./sidebearings.js";
export { applyMetricsKeys } from "./keys.js";
export { autoKernProject, autoSpaceProject } from "./optical.js";
export type { AutoKernOptions, AutoKernResult, AutoSpaceOptions, AutoSpaceResult } from "./optical.js";
