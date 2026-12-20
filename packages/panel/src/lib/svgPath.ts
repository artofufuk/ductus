import type { GlyphContour } from "@glyphometry-studio/shared";

/**
 * Converts normalized UPM contours (y-up) into an SVG path string (y-down)
 * using the supplied ascender as the vertical origin offset.
 */
export function contoursToSvgPath(
  contours: GlyphContour[],
  ascender: number
): string {
  const parts: string[] = [];

  for (const contour of contours) {
    const { nodes } = contour;
    if (nodes.length === 0) continue;

    const first = nodes[0];
    parts.push(`M ${first.x} ${ascender - first.y}`);

    const count = contour.closed ? nodes.length : nodes.length - 1;
    for (let i = 0; i < count; i++) {
      const curr = nodes[i];
      const next = nodes[(i + 1) % nodes.length];

      if (curr.degree === 1) {
        parts.push(`L ${next.x} ${ascender - next.y}`);
      } else if (curr.degree === 2) {
        parts.push(
          `Q ${curr.outX} ${ascender - curr.outY} ${next.x} ${ascender - next.y}`
        );
      } else {
        parts.push(
          `C ${curr.outX} ${ascender - curr.outY} ${next.inX} ${ascender - next.inY} ${next.x} ${ascender - next.y}`
        );
      }
    }

    if (contour.closed) {
      parts.push("Z");
    }
  }

  return parts.join(" ");
}
