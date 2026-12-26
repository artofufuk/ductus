/** Component transforms, and glyphs with their components drawn out as contours. */
import { moveGradient } from "../gradient.js";
import type { GlyphComponent, GlyphContour, GlyphData, GlyphNode } from "@ductus/shared";
import type { BBox } from "./outline.js";

/** x' = xx * x + yx * y + dx, y' = xy * x + yy * y + dy. */
export interface Affine {
  xx: number;
  xy: number;
  yx: number;
  yy: number;
  dx: number;
  dy: number;
}

const IDENTITY: Affine = { xx: 1, xy: 0, yx: 0, yy: 1, dx: 0, dy: 0 };

export function componentTransform(c: GlyphComponent): Affine {
  return {
    xx: c.xScale ?? 1,
    xy: c.xyScale ?? 0,
    yx: c.yxScale ?? 0,
    yy: c.yScale ?? 1,
    dx: c.xOffset ?? 0,
    dy: c.yOffset ?? 0,
  };
}

/** The transform that applies `inner` and then `outer`. */
export function compose(outer: Affine, inner: Affine): Affine {
  return {
    xx: outer.xx * inner.xx + outer.yx * inner.xy,
    yx: outer.xx * inner.yx + outer.yx * inner.yy,
    xy: outer.xy * inner.xx + outer.yy * inner.xy,
    yy: outer.xy * inner.yx + outer.yy * inner.yy,
    dx: outer.xx * inner.dx + outer.yx * inner.dy + outer.dx,
    dy: outer.xy * inner.dx + outer.yy * inner.dy + outer.dy,
  };
}

export function apply(m: Affine, x: number, y: number): [number, number] {
  return [m.xx * x + m.yx * y + m.dx, m.xy * x + m.yy * y + m.dy];
}

/** Whether `m` turns or slants, so that a box does not stay a box. */
export function isTurned({ xy, yx }: Affine): boolean {
  return xy !== 0 || yx !== 0;
}

/** The box around the transformed corners of `box`, rounded. */
export function transformBBox(box: BBox, m: Affine): BBox {
  const corners = [
    apply(m, box.xMin, box.yMin),
    apply(m, box.xMax, box.yMin),
    apply(m, box.xMin, box.yMax),
    apply(m, box.xMax, box.yMax),
  ];
  const xs = corners.map(([x]) => Math.round(x));
  const ys = corners.map(([, y]) => Math.round(y));
  return { xMin: Math.min(...xs), yMin: Math.min(...ys), xMax: Math.max(...xs), yMax: Math.max(...ys) };
}

/** The contour drawn the other way round, from the same first node. */
function reverseContour({ closed, nodes }: GlyphContour): GlyphContour {
  const n = nodes.length;
  if (n < 2) return { closed, nodes: nodes.map((node) => ({ ...node })) };
  const out: GlyphNode[] = [];
  for (let i = 0; i < n; i++) {
    const at = (n - i) % n;
    const node = nodes[at];
    // The segment into `node` is the one that now leaves it.
    const before = nodes[(at - 1 + n) % n];
    const { degree } = before;
    const [outX, outY] = degree === 3 ? [node.inX, node.inY] : degree === 2 ? [before.outX, before.outY] : [node.x, node.y];
    out.push({ x: node.x, y: node.y, inX: node.outX, inY: node.outY, outX, outY, degree, smooth: node.smooth });
  }
  for (let i = 0; i < n; i++) {
    const node = out[i];
    const next = out[(i + 1) % n];
    if (node.degree === 1) [next.inX, next.inY] = [next.x, next.y];
    else if (node.degree === 2) [next.inX, next.inY] = [node.outX, node.outY];
  }
  return { closed, nodes: out };
}

/** Mirrored contours are reversed, so that filled areas stay filled. */
export function transformContour(contour: GlyphContour, m: Affine): GlyphContour {
  const nodes: GlyphNode[] = contour.nodes.map((node) => {
    const [x, y] = apply(m, node.x, node.y);
    const [inX, inY] = apply(m, node.inX, node.inY);
    const [outX, outY] = apply(m, node.outX, node.outY);
    return { x, y, inX, inY, outX, outY, degree: node.degree, smooth: node.smooth };
  });
  const transformed: GlyphContour = { closed: contour.closed, nodes };
  const drawn = m.xx * m.yy - m.xy * m.yx < 0 ? reverseContour(transformed) : transformed;
  return {
    ...drawn,
    ...(contour.fill !== undefined && { fill: contour.fill }),
    ...(contour.blend && { blend: contour.blend }),
    ...(contour.gradient && { gradient: moveGradient(contour.gradient, (x, y) => apply(m, x, y)) }),
  };
}

/**
 * All contours of a glyph with its components drawn out, recursively, with
 * their transforms applied and their winding kept.
 */
export function decomposedContours(glyph: GlyphData, byName: ReadonlyMap<string, GlyphData>, warnings: string[]): GlyphContour[] {
  const contours: GlyphContour[] = [];
  const visiting = new Set([glyph.name]);
  const draw = (current: GlyphData, transform: Affine) => {
    for (const contour of current.contours) contours.push(transformContour(contour, transform));
    for (const component of current.components) {
      const name = component.baseGlyph;
      const base = byName.get(name);
      if (visiting.has(name)) {
        warnings.push(`Circular component reference detected: ${current.name} -> ${name}`);
      } else if (!base) {
        warnings.push(`Missing component base glyph '${name}' in '${current.name}'`);
      } else {
        visiting.add(name);
        draw(base, compose(transform, componentTransform(component)));
        visiting.delete(name);
      }
    }
  };
  draw(glyph, IDENTITY);
  return contours;
}
