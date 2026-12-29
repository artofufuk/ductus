const CODE_MAP: Record<string, string> = {
  OPEN_CONTOUR: "E101",
  NEGATIVE_ADVANCE: "E102",
  MISSING_COMPONENT_BASE: "E103",
  MASTER_CONTOUR_MISMATCH: "E201",
  MASTER_NODE_MISMATCH: "E202",
  MASTER_SEGMENT_MISMATCH: "E203",
  WRONG_WINDING: "W101",
  SELF_INTERSECTION: "W102",
  ZERO_LENGTH_SEGMENT: "W103",
  MISSING_EXTREMA: "W104",
  KINK: "W105",
  LONG_HANDLE: "W106",
  MASTER_ANCHOR_MISMATCH: "W201",
  MASTER_KINK: "W202",
  DUPLICATE_UNICODE: "W301",
  SMART_MISMATCH: "E204",
  OFF_GRID: "I101",
  EMPTY_GLYPH: "I102"
};

export function diagnosticErrorCode(
  code: string,
  severity: "error" | "warning" | "info"
): string {
  if (CODE_MAP[code]) return CODE_MAP[code];
  if (severity === "error") return "E900";
  if (severity === "warning") return "W900";
  return "I900";
}
