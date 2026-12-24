/** How much each master contributes at a location. */

interface AxisTent {
  min: number;
  peak: number;
  max: number;
}

type Support = Record<string, AxisTent>;

function nonZeroAxes(loc: Record<string, number>): string[] {
  return Object.entries(loc)
    .filter(([, v]) => Math.abs(v) > 1e-9)
    .map(([k]) => k)
    .sort();
}

function supportScalar(loc: Record<string, number>, support: Support): number {
  let scalar = 1;
  for (const [axis, { min, peak, max }] of Object.entries(support)) {
    if (peak === 0) continue;
    const v = loc[axis] ?? 0;
    if (v === peak) continue;
    if (v <= min || v >= max) return 0;
    if (v < peak) {
      scalar *= (v - min) / (peak - min);
    } else {
      scalar *= (max - v) / (max - peak);
    }
  }
  return scalar;
}

/**
 * fontTools VariationModel: given normalized master locations, computes
 * sorted master order and linear weights for evaluating any target location.
 */
export function masterWeights(
  masterNormLocs: Record<string, number>[],
  targetNormLoc: Record<string, number>
): number[] {
  const count = masterNormLocs.length;
  if (count === 0) return [];
  if (count === 1) return [1];

  // Sort indices by number of non-zero axes (default master first), then axis names
  const order = Array.from({ length: count }, (_, i) => i).sort((a, b) => {
    const nzA = nonZeroAxes(masterNormLocs[a]);
    const nzB = nonZeroAxes(masterNormLocs[b]);
    if (nzA.length !== nzB.length) return nzA.length - nzB.length;
    const keyA = nzA.join(",");
    const keyB = nzB.join(",");
    if (keyA !== keyB) return keyA < keyB ? -1 : 1;
    // Tie-break by L1 norm
    const sumA = nzA.reduce((acc, k) => acc + Math.abs(masterNormLocs[a][k]), 0);
    const sumB = nzB.reduce((acc, k) => acc + Math.abs(masterNormLocs[b][k]), 0);
    return sumA - sumB;
  });

  // Compute tent supports for each master in sorted order
  const supports: Support[] = [];
  for (let i = 0; i < order.length; i++) {
    const loc = masterNormLocs[order[i]];
    const nz = nonZeroAxes(loc);
    const box: Support = {};
    for (const axis of nz) {
      const peak = loc[axis];
      box[axis] = peak > 0 ? { min: 0, peak, max: 1 } : { min: -1, peak, max: 0 };
    }

    // Tighten support against other masters sharing the same non-zero axis subspace
    for (let j = 0; j < order.length; j++) {
      if (i === j) continue;
      const other = masterNormLocs[order[j]];
      const otherNz = nonZeroAxes(other);
      if (otherNz.length === 0) continue;
      // Only tighten when other's non-zero axes are a subset of loc's non-zero axes
      if (!otherNz.every((a) => nz.includes(a))) continue;
      // If multi-axis, only tighten along an axis if all other axes match
      for (const axis of nz) {
        const otherVal = other[axis] ?? 0;
        const peak = loc[axis];
        if (otherVal === 0 || otherVal === peak) continue;
        // Check other axes agree
        const sameOtherAxes = nz.every((a) => a === axis || Math.abs((other[a] ?? 0) - loc[a]) < 1e-9);
        if (!sameOtherAxes && otherNz.length !== 1) continue;
        if (sameOtherAxes) {
          if (peak > 0 && otherVal > 0) {
            if (otherVal < peak) box[axis].min = Math.max(box[axis].min, otherVal);
            else box[axis].max = Math.min(box[axis].max, otherVal);
          } else if (peak < 0 && otherVal < 0) {
            if (otherVal > peak) box[axis].max = Math.min(box[axis].max, otherVal);
            else box[axis].min = Math.max(box[axis].min, otherVal);
          }
        }
      }
    }

    supports.push(box);
  }

  // Delta decomposition: delta[i] = val[i] - sum_{j < i} scalar(loc[i], support[j]) * delta[j]
  // We express delta[i] as a linear combination of original master values: deltaRow[i][k]
  const deltaRows: number[][] = [];
  for (let i = 0; i < order.length; i++) {
    const row = new Array<number>(count).fill(0);
    row[order[i]] = 1;
    const locI = masterNormLocs[order[i]];
    for (let j = 0; j < i; j++) {
      const s = supportScalar(locI, supports[j]);
      if (s === 0) continue;
      const prevRow = deltaRows[j];
      for (let k = 0; k < count; k++) {
        row[k] -= s * prevRow[k];
      }
    }
    deltaRows.push(row);
  }

  // Target value = sum_i scalar(target, support[i]) * delta[i]
  const weights = new Array<number>(count).fill(0);
  for (let i = 0; i < order.length; i++) {
    const s = supportScalar(targetNormLoc, supports[i]);
    if (s === 0) continue;
    const row = deltaRows[i];
    for (let k = 0; k < count; k++) {
      weights[k] += s * row[k];
    }
  }

  return weights;
}
