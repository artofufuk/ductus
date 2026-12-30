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
  const n = edges.length;
  if (n < 2) return [];
  const sorted = edges.map((edge, index) => ({ edge, index })).sort((a, b) => a.edge.at - b.edge.at);
  const posOf = new Array<number>(n);
  for (let p = 0; p < n; p++) posOf[sorted[p].index] = p;
  const across = new Array<number>(n).fill(-1);
  for (let p = 0; p < n; p++) {
    const { edge, index } = sorted[p];
    let nearest = -1;
    let bestDist = Infinity;
    const step = edge.isLower ? 1 : -1;
    for (let q = p + step; q >= 0 && q < n; q += step) {
      const other = sorted[q].edge;
      const width = edge.isLower ? other.at - edge.at : edge.at - other.at;
      if (width > widest) break;
      if (width <= 0 || other.isLower === edge.isLower) continue;
      if (width >= bestDist) break;
      if (shared(edge, other) < 0.25 * Math.min(edge.to - edge.from, other.to - other.from)) continue;
      bestDist = width;
      nearest = sorted[q].index;
    }
    across[index] = nearest;
  }
  const stems = new Set<number>();
  const found: Stem[] = [];
  for (let i = 0; i < n; i++) {
    const j = across[i];
    if (j < 0) continue;
    const edge = edges[i];
    const back = across[j];
    // The counter of an E is no stroke of its serif: both have to choose each other, or nearly
    if (back < 0 || Math.abs(edges[back].at - edge.at) > 2) continue;
    const [li, ui] = edge.isLower ? [i, j] : [j, i];
    const key = li * n + ui;
    if (stems.has(key)) continue;
    stems.add(key);
    found.push({ lower: edges[li], upper: edges[ui], width: edges[ui].at - edges[li].at });
  }
  return found;
}
