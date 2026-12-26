/** Level edges of an outline and the strokes between them, along either axis. */

export interface RingPoint {
  x: number;
  y: number;
}

/** Part of an outline that runs along an axis: a straight side, or a curve where it turns. */
export interface Edge {
  /** Where it is across the axis. */
  at: number;
  /** What it covers along the axis. */
  from: number;
  to: number;
  /** The ink lies on the side of the larger values: this is the lower edge of a stroke. */
  isLower: boolean;
  /** The points on it, as [ring, point]. */
  points: [ring: number, point: number][];
}

export interface Stem {
  lower: Edge;
  upper: Edge;
  width: number;
}

/** How far points of one edge may be apart across the axis, in units. */
const FLATNESS = 1;

/**
 * The edges of closed rings, whose control points are points like the others: a
 * curve is level where its handles are. `axis` 0 gives level edges and their
 * heights, 1 upright ones. `inkIsLeft` says on which side of the way the ink is.
 */
export function findEdges(rings: readonly (readonly RingPoint[])[], axis: 0 | 1, inkIsLeft: boolean, shortest: number): Edge[] {
  const along = axis === 0 ? (p: RingPoint) => p.x : (p: RingPoint) => p.y;
  const across = axis === 0 ? (p: RingPoint) => p.y : (p: RingPoint) => p.x;
  const edges: Edge[] = [];
  rings.forEach((ring, r) => {
    const n = ring.length;
    if (n < 2) return;
    const isLevel = (i: number) => Math.abs(across(ring[(i + 1) % n]) - across(ring[i % n])) <= FLATNESS;
    // Begin where no edge is under way
    let start = 0;
    while (start < n && isLevel((start + n - 1) % n)) start++;
    if (start === n) return;
    for (let i = start; i < start + n; ) {
      if (!isLevel(i)) {
        i++;
        continue;
      }
      let end = i;
      while (end < start + n && isLevel(end) && Math.abs(across(ring[(end + 1) % n]) - across(ring[i % n])) <= FLATNESS) end++;
      const points = Array.from({ length: end - i + 1 }, (_, k) => (i + k) % n);
      const way = along(ring[end % n]) - along(ring[i % n]);
      if (Math.abs(way) >= shortest) {
        const places = points.map((k) => along(ring[k]));
        const heights = points.map((k) => across(ring[k])).sort((a, b) => a - b);
        edges.push({
          at: heights[Math.floor(heights.length / 2)],
          from: Math.min(...places),
          to: Math.max(...places),
          // Seen along the other axis the outline is mirrored, and so is the side of the ink
          isLower: way > 0 === (inkIsLeft === (axis === 0)),
          points: points.map((k) => [r, k]),
        });
      }
      i = end;
    }
  });
  return edges;
}

const shared = (a: Edge, b: Edge) => Math.min(a.to, b.to) - Math.max(a.from, b.from);

/** Pairs of edges with ink between them, each with the nearest one across from it. */
export function findStems(edges: readonly Edge[], widest: number): Stem[] {
  const across = (edge: Edge): Edge | null => {
    let nearest: Edge | null = null;
    for (const other of edges) {
      if (other.isLower === edge.isLower) continue;
      const width = edge.isLower ? other.at - edge.at : edge.at - other.at;
      if (width <= 0 || width > widest) continue;
      if (shared(edge, other) < 0.25 * Math.min(edge.to - edge.from, other.to - other.from)) continue;
      if (!nearest || Math.abs(other.at - edge.at) < Math.abs(nearest.at - edge.at)) nearest = other;
    }
    return nearest;
  };
  const stems = new Set<string>();
  const found: Stem[] = [];
  for (const edge of edges) {
    const other = across(edge);
    if (!other) continue;
    const [lower, upper] = edge.isLower ? [edge, other] : [other, edge];
    // The counter of an E is no stroke of its serif: both have to choose each other, or nearly
    const back = across(other);
    if (!back || Math.abs(back.at - edge.at) > 2) continue;
    const key = `${edges.indexOf(lower)} ${edges.indexOf(upper)}`;
    if (stems.has(key)) continue;
    stems.add(key);
    found.push({ lower, upper, width: upper.at - lower.at });
  }
  return found;
}
