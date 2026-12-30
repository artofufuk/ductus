import type { GlyphContour } from "@ductus/shared";

/**
 * Independent Horizontal & Vertical stem offset (Glyphs/FontLab Offset Curve).
 * Every node goes to the right of the way that its contour runs. With outer
 * contours counterclockwise and counters clockwise, see correctDirection(), that
 * expands the first and tightens the others, so that strokes become wider on
 * both sides.
 */
export function offsetContourAnisotropic(
  contours: GlyphContour[],
  deltaH: number,
  deltaV: number
): GlyphContour[] {
  if (deltaH === 0 && deltaV === 0) return contours;
  return contours.map((c) => {
    const n = c.nodes.length;
    if (!c.closed || n < 3) return c;
    const nextNodes = c.nodes.map((node, i) => {
      const prev = c.nodes[(i - 1 + n) % n];
      const next = c.nodes[(i + 1) % n];
      const dx1 = node.x - prev.x;
      const dy1 = node.y - prev.y;
      const l1 = Math.hypot(dx1, dy1) || 1;
      const dx2 = next.x - node.x;
      const dy2 = next.y - node.y;
      const l2 = Math.hypot(dx2, dy2) || 1;
      const nx1 = dy1 / l1;
      const ny1 = -dx1 / l1;
      const nx2 = dy2 / l2;
      const ny2 = -dx2 / l2;
      let nx = nx1 + nx2;
      let ny = ny1 + ny2;
      const nl = Math.hypot(nx, ny);
      if (nl > 1e-4) {
        nx /= nl;
        ny /= nl;
      } else {
        nx = nx1;
        ny = ny1;
      }
      const ox = nx * deltaH;
      const oy = ny * deltaV;
      return {
        ...node,
        x: node.x + ox,
        y: node.y + oy,
        inX: node.inX + ox,
        inY: node.inY + oy,
        outX: node.outX + ox,
        outY: node.outY + oy
      };
    });
    return { ...c, nodes: nextNodes };
  });
}
