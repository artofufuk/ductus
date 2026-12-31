/** Exact cubic-Bezier nonzero-winding overlap removal. */
import assert from "node:assert/strict";
import { describe, it, mock } from "node:test";
import type { GlyphContour } from "@ductus/shared";
import { compileOTF, compileTTF, compileVariableTTF, contoursOverlap, readFont, readSfntTables, removeOverlaps } from "../index.js";
import { ellipse, glyph, project, rect, rng } from "./helpers.js";

// A font has the second in it when it was made, and two that are compared must have the same
mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 11, 31) });

function signedArea(c: GlyphContour): number {
  let area = 0;
  const n = c.nodes.length;
  for (let i = 0; i < n; i++) {
    const a = c.nodes[i];
    const b = c.nodes[(i + 1) % n];
    if (a.degree === 3) {
      const [x0, y0, x1, y1, x2, y2, x3, y3] = [a.x, a.y, a.outX, a.outY, b.inX, b.inY, b.x, b.y];
      area +=
        (x0 * (-6 * y0 - 3 * y1 - y2 + 10 * y3) +
          x1 * (3 * y0 + 3 * y2 + 6 * y3) +
          x2 * (y0 - 3 * y1 + 3 * y3) +
          x3 * (-10 * y0 - 6 * y1 - 3 * y2 + 6 * y3)) /
        20;
    } else {
      area += (a.x * b.y - b.x * a.y) * 0.5;
    }
  }
  return area;
}

function totalArea(contours: readonly GlyphContour[]): number {
  return contours.reduce((sum, c) => sum + signedArea(c), 0);
}

/** Rasterizes contours using nonzero winding on a fine polyline grid (only for test verification). */
function flatten(contours: readonly GlyphContour[], steps = 16): [number, number][][] {
  return contours.map((c) => {
    const pts: [number, number][] = [];
    const n = c.nodes.length;
    for (let i = 0; i < n; i++) {
      const a = c.nodes[i];
      const b = c.nodes[(i + 1) % n];
      if (a.degree === 3) {
        for (let s = 0; s < steps; s++) {
          const t = s / steps;
          const mt = 1 - t;
          pts.push([
            mt * mt * mt * a.x + 3 * mt * mt * t * a.outX + 3 * mt * t * t * b.inX + t * t * t * b.x,
            mt * mt * mt * a.y + 3 * mt * mt * t * a.outY + 3 * mt * t * t * b.inY + t * t * t * b.y,
          ]);
        }
      } else {
        pts.push([a.x, a.y]);
      }
    }
    return pts;
  });
}

function windingPoly(polys: [number, number][][], px: number, py: number): number {
  let w = 0;
  for (const poly of polys) {
    const n = poly.length;
    for (let i = 0; i < n; i++) {
      const [x0, y0] = poly[i];
      const [x1, y1] = poly[(i + 1) % n];
      if (y0 <= py) {
        if (y1 > py && (x1 - x0) * (py - y0) - (px - x0) * (y1 - y0) > 0) w++;
      } else if (y1 <= py && (x1 - x0) * (py - y0) - (px - x0) * (y1 - y0) < 0) {
        w--;
      }
    }
  }
  return w;
}

function gridDiff(before: GlyphContour[], after: GlyphContour[], grid = 36): { total: number; diff: number } {
  const pb = flatten(before);
  const pa = flatten(after);
  let xMin = Infinity;
  let yMin = Infinity;
  let xMax = -Infinity;
  let yMax = -Infinity;
  for (const poly of [...pb, ...pa]) {
    for (const [x, y] of poly) {
      if (x < xMin) xMin = x;
      if (x > xMax) xMax = x;
      if (y < yMin) yMin = y;
      if (y > yMax) yMax = y;
    }
  }
  let diff = 0;
  let total = 0;
  for (let gx = 0; gx < grid; gx++) {
    for (let gy = 0; gy < grid; gy++) {
      const px = xMin + ((gx + 0.37) / grid) * (xMax - xMin);
      const py = yMin + ((gy + 0.61) / grid) * (yMax - yMin);
      const inB = windingPoly(pb, px, py) !== 0;
      const inA = windingPoly(pa, px, py) !== 0;
      total++;
      if (inB !== inA) {
        // Ignore samples extremely close to an outline edge (<= 1.5 units).
        let nearEdge = false;
        for (const poly of pb) {
          for (let i = 0; i < poly.length; i++) {
            const [x0, y0] = poly[i];
            const [x1, y1] = poly[(i + 1) % poly.length];
            const dx = x1 - x0;
            const dy = y1 - y0;
            const len2 = dx * dx + dy * dy;
            const t = len2 > 0 ? Math.max(0, Math.min(1, ((px - x0) * dx + (py - y0) * dy) / len2)) : 0;
            if (Math.hypot(px - (x0 + t * dx), py - (y0 + t * dy)) < 1.5) {
              nearEdge = true;
              break;
            }
          }
          if (nearEdge) break;
        }
        if (!nearEdge) diff++;
      }
    }
  }
  return { total, diff };
}

function reverse(c: GlyphContour): GlyphContour {
  const n = c.nodes.length;
  return {
    ...c,
    nodes: c.nodes.map((_, i) => {
      const src = c.nodes[(n - i) % n];
      const prev = c.nodes[(n - i - 1 + n) % n];
      return {
        x: src.x,
        y: src.y,
        inX: src.outX,
        inY: src.outY,
        outX: src.inX,
        outY: src.inY,
        degree: prev.degree,
      };
    }),
  };
}

function isCompositeGlyf(sfnt: Uint8Array, gid: number): boolean {
  const tables = readSfntTables(sfnt).tables;
  const glyf = tables.find((t) => t.tag === "glyf")!.data;
  const loca = tables.find((t) => t.tag === "loca")!.data;
  const locaView = new DataView(loca.buffer, loca.byteOffset, loca.byteLength);
  const start = locaView.getUint32(gid * 4);
  const end = locaView.getUint32((gid + 1) * 4);
  if (end <= start) return false;
  const glyfView = new DataView(glyf.buffer, glyf.byteOffset + start, end - start);
  return glyfView.getInt16(0) === -1;
}

describe("exact cubic Bezier overlap removal", () => {
  it("preserves non-overlapping contours and opposite-winding counters verbatim", () => {
    const outer = rect(0, 0, 500, 700);
    const inner = reverse(rect(120, 120, 380, 580));
    const single = [outer];
    const donut = [outer, inner];
    assert.equal(contoursOverlap(single), false);
    assert.equal(contoursOverlap(donut), false);
    assert.equal(removeOverlaps(single), single);
    assert.equal(removeOverlaps(donut), donut);
  });

  it("leaves letters with curves alone where nothing overlaps, on their own and in composites", () => {
    const o = [ellipse(250, 300, 200, 260), reverse(ellipse(250, 300, 120, 180))];
    assert.equal(contoursOverlap(o), false);
    assert.equal(removeOverlaps(o), o);
    const p = project([
      glyph("O", 0x4f, o),
      glyph("dotaccent", 0x2d9, [ellipse(250, 660, 50, 50)]),
      glyph("Odot", 0x22e, [], { components: ["O", "dotaccent"].map((baseGlyph) => ({ baseGlyph, xOffset: 0, yOffset: 0 })) }),
    ]);
    for (const compile of [compileTTF, compileOTF]) assert.deepEqual(compile(p, { removeOverlaps: true }).bytes, compile(p).bytes);
    // What was joined once is left as it is
    const joined = removeOverlaps([ellipse(100, 100, 80, 60), ellipse(180, 100, 80, 60)]);
    assert.equal(joined.length, 1);
    assert.equal(removeOverlaps(joined), joined);
  });

  it("keeps contours that almost touch rather than cut one of them", () => {
    const shapes = [ellipse(157.3, 236, 44.4, 44.4), reverse(ellipse(212.5, 275.6, 75.3, 114.2))];
    const out = removeOverlaps(shapes);
    const { diff } = gridDiff(shapes, out, 28);
    assert.equal(diff, 0);
  });

  it("handles all geometric edge cases cleanly", () => {
    // 1. Coincident shared edge between adjacent rectangles.
    const adjacent = [rect(0, 0, 200, 400), rect(200, 0, 400, 400)];
    const adjOut = removeOverlaps(adjacent);
    assert.equal(adjOut.length, 1);
    assert.ok(Math.abs(totalArea(adjOut) - 160_000) < 1);

    // 2. Vertex of one contour lying exactly on an edge of another.
    const tri: GlyphContour = {
      closed: true,
      nodes: [
        { x: 200, y: 200, inX: 200, inY: 200, outX: 200, outY: 200, degree: 1 },
        { x: 400, y: 100, inX: 400, inY: 100, outX: 400, outY: 100, degree: 1 },
        { x: 400, y: 300, inX: 400, inY: 300, outX: 400, outY: 300, degree: 1 },
      ],
    };
    const vOnEdge = removeOverlaps([rect(0, 0, 200, 400), tri]);
    assert.ok(Math.abs(totalArea(vOnEdge) - (80_000 + 20_000)) < 5);

    // 3. Curves touching tangentially without crossing.
    const tangent = [ellipse(200, 200, 100, 100), ellipse(400, 200, 100, 100)];
    const tanOut = removeOverlaps(tangent);
    assert.ok(Math.abs(totalArea(tanOut) - totalArea(tangent)) < 200);
    assert.ok(tanOut.every((c) => c.nodes.some((n) => n.degree === 3)), "curves must remain cubic");

    // 4. Shape inside shape: same winding merges, opposite winding preserves counter.
    const sameNest = removeOverlaps([rect(0, 0, 400, 400), rect(100, 100, 300, 300)]);
    assert.equal(sameNest.length, 1);
    assert.ok(Math.abs(totalArea(sameNest) - 160_000) < 1);
    const oppNest = removeOverlaps([rect(0, 0, 400, 400), reverse(rect(100, 100, 300, 300))]);
    assert.equal(oppNest.length, 2);
    assert.ok(Math.abs(totalArea(oppNest) - 120_000) < 1);

    // 5. Self-intersecting bowtie contour.
    const bowtie: GlyphContour = {
      closed: true,
      nodes: [
        { x: 0, y: 0, inX: 0, inY: 0, outX: 0, outY: 0, degree: 1 },
        { x: 200, y: 200, inX: 200, inY: 200, outX: 200, outY: 200, degree: 1 },
        { x: 200, y: 0, inX: 200, inY: 0, outX: 200, outY: 0, degree: 1 },
        { x: 0, y: 200, inX: 0, inY: 200, outX: 0, outY: 200, degree: 1 },
      ],
    };
    const bowOut = removeOverlaps([bowtie]);
    assert.equal(bowOut.length, 2);
    assert.ok(Math.abs(bowOut.reduce((s, c) => s + Math.abs(signedArea(c)), 0) - 20_000) < 1);

    // 6. Two identical contours collapse to one.
    const dup = removeOverlaps([rect(0, 0, 300, 500), rect(0, 0, 300, 500)]);
    assert.equal(dup.length, 1);
    assert.ok(Math.abs(totalArea(dup) - 150_000) < 1);

    // 7. Points 0.1 units apart stay distinct without losing geometry.
    const closeGap = [rect(0, 0, 100, 200), rect(100.1, 0, 200.1, 200)];
    assert.equal(contoursOverlap(closeGap), false);
    const gapOut = removeOverlaps(closeGap);
    assert.equal(gapOut.length, 2);
  });

  it("keeps different fills separate and is idempotent", () => {
    const a: GlyphContour = { ...rect(0, 0, 300, 300), fill: "#ff0000" };
    const b: GlyphContour = { ...rect(150, 150, 450, 450), fill: "#0000ff" };
    assert.equal(contoursOverlap([a, b]), false);
    const separated = removeOverlaps([a, b]);
    assert.equal(separated.length, 2);
    assert.equal(separated[0].fill, "#ff0000");
    assert.equal(separated[1].fill, "#0000ff");

    const mergedOnce = removeOverlaps([rect(0, 0, 300, 300), rect(150, 150, 450, 450)]);
    const mergedTwice = removeOverlaps(mergedOnce);
    assert.equal(mergedOnce.length, 1);
    assert.equal(mergedTwice.length, 1);
    assert.ok(Math.abs(totalArea(mergedOnce) - totalArea(mergedTwice)) < 0.5);
  });

  it("matches nonzero-winding fill across 120 random overlapping shapes", () => {
    const rand = rng(7601);
    for (let trial = 0; trial < 120; trial++) {
      const count = 2 + Math.floor(rand() * 3);
      const shapes: GlyphContour[] = [];
      for (let k = 0; k < count; k++) {
        if (rand() < 0.55) {
          const x = Math.round(rand() * 200);
          const y = Math.round(rand() * 200);
          const w = 60 + Math.round(rand() * 140);
          const h = 60 + Math.round(rand() * 140);
          shapes.push(rect(x, y, x + w, y + h));
        } else {
          const cx = 80 + Math.round(rand() * 160);
          const cy = 80 + Math.round(rand() * 160);
          const rx = 40 + Math.round(rand() * 80);
          const ry = 40 + Math.round(rand() * 80);
          shapes.push(ellipse(cx, cy, rx, ry));
        }
      }
      const cleaned = removeOverlaps(shapes);
      const { diff } = gridDiff(shapes, cleaned, 28);
      assert.equal(diff, 0, `trial ${trial}: ${diff} interior pixels differed`);
    }
  });

  it("preserves non-overlapping TTF composites, decomposes overlapping ones, and ignores option on variable fonts", () => {
    const p = project([
      glyph("A", 0x41, [rect(0, 0, 500, 600)], { advanceWidth: 500 }),
      glyph("O", 0x4f, [ellipse(250, 300, 200, 260)], { advanceWidth: 500 }),
      glyph("acute", 0xb4, [rect(200, 660, 300, 760)], { advanceWidth: 200 }),
      glyph("slash", 0x2f, [rect(210, 0, 290, 600)], { advanceWidth: 200 }),
      glyph("Aacute", 0xc1, [], {
        advanceWidth: 500,
        components: [
          { baseGlyph: "A", xOffset: 0, yOffset: 0 },
          { baseGlyph: "acute", xOffset: 0, yOffset: 0 },
        ],
      }),
      glyph("Oslash", 0xd8, [], {
        advanceWidth: 500,
        components: [
          { baseGlyph: "O", xOffset: 0, yOffset: 0 },
          { baseGlyph: "slash", xOffset: 0, yOffset: 0 },
        ],
      }),
    ]);

    const ttf = compileTTF(p, { removeOverlaps: true });
    assert.equal(ttf.report.validation?.ok, true);
    const gidOf = new Map(readFont(ttf.bytes).project.glyphOrder!.map((name, gid) => [name, gid]));
    assert.equal(isCompositeGlyf(ttf.bytes, gidOf.get("Aacute")!), true, "non-overlapping composite must stay composite");
    assert.equal(isCompositeGlyf(ttf.bytes, gidOf.get("Oslash")!), false, "overlapping composite must decompose");

    const otf = compileOTF(p, { removeOverlaps: true });
    assert.equal(otf.report.validation?.ok, true);
    const oslashOtf = readFont(otf.bytes).project.glyphs.Oslash.contours;
    assert.equal(oslashOtf.length, 1);

    // Variable font ignores removeOverlaps so masters stay compatible.
    p.axes = [{ tag: "wght", name: "Weight", min: 400, default: 400, max: 700 }];
    p.masters = [
      { id: "w400", name: "Regular", location: { wght: 400 }, metrics: p.metrics },
      { id: "w700", name: "Bold", location: { wght: 700 }, metrics: p.metrics },
    ];
    for (const g of Object.values(p.glyphs)) {
      g.layers = { w700: { advanceWidth: g.advanceWidth, contours: g.contours, anchors: [], components: g.components } };
    }
    const vfOff = compileVariableTTF(p, { removeOverlaps: false });
    const vfOn = compileVariableTTF(p, { removeOverlaps: true });
    assert.deepEqual(vfOn.bytes, vfOff.bytes);
  });
});
