import type { QADiagnostic } from "@ductus/shared";
import React from "react";
import { FIELD_ICONS, TOOL_ICONS, type FieldIconName, type IconDrawing, type ToolIconName } from "./icon-paths";

interface IconProps<Name> {
  name: Name;
  width?: number;
  height?: number;
  style?: React.CSSProperties;
}

/**
 * Draws one unit of `drawing` on one pixel. The art stays around the pixel at
 * (`center`, `center`): another size than the box it was made for only crops or
 * widens the margin, by whole pixels, so that the lines stay sharp. The size is
 * odd, as that of the buttons: only so is there a pixel in the middle of both.
 */
function draw(drawing: IconDrawing, center: number, wide: number, high: number, style?: React.CSSProperties) {
  const [width, height] = [wide, high].map((size) => (size % 2 === 0 ? size - 1 : size));
  const left = center - (width - 1) / 2;
  const top = center - (height - 1) / 2;
  return (
    <svg
      width={width}
      height={height}
      viewBox={`${left} ${top} ${width} ${height}`}
      fill="none"
      stroke="currentColor"
      strokeWidth="1"
      aria-hidden="true"
      focusable="false"
      style={style}
    >
      {drawing.fill && <path d={drawing.fill} fill="currentColor" fillRule="evenodd" stroke="none" />}
      {drawing.line && <path d={drawing.line} />}
      {drawing.dash && <path d={drawing.dash} strokeDasharray="2 1" />}
      {drawing.dots && <path d={drawing.dots} strokeDasharray="1.4137" />}
    </svg>
  );
}

/** An icon of a button, 13 px unless said otherwise. */
export function Icon({ name, width = 13, height = width, style }: IconProps<ToolIconName>) {
  return draw(TOOL_ICONS[name], 6, width, height, style);
}

/** An icon before a number field, 17 px unless said otherwise. */
export function FieldIcon({ name, width = 17, height = width, style }: IconProps<FieldIconName>) {
  return draw(FIELD_ICONS[name], 8, width, height, style);
}

/** The filled warning triangle in the color of a severity. */
export function SeverityIcon({ severity, width, height, label }: { severity: QADiagnostic["severity"]; width: number; height: number; label?: string }) {
  return (
    <svg className={`ai-severity-icon is-${severity}`} width={width} height={height} viewBox="0 0 16 14" aria-label={label} aria-hidden={label ? undefined : true}>
      <path
        d="M7.15 1.15a1 1 0 0 1 1.7 0l6.25 10.9A1 1 0 0 1 14.25 13.5H1.75a1 1 0 0 1-.85-1.45L7.15 1.15Z"
      />
      <rect x="7.25" y="4.8" width="1.5" height="4.4" rx="0.6" className="ai-severity-icon-mark" />
      <circle cx="8" cy="11.1" r="0.9" className="ai-severity-icon-mark" />
    </svg>
  );
}
