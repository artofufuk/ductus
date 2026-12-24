// IUP optimization of gvar deltas: a port of fontTools.varLib.iup
// (iup_delta_optimize) for integer coordinates and deltas, which is what the
// variable font compiler passes. Freestanding like the other kernels: no
// allocation, every buffer comes from the caller.
//
// The arithmetic follows the TypeScript reference in @ductus/compiler
// (variable/iup.ts) operation by operation, so both paths keep the same deltas.
// Distances are sqrt(dx * dx + dy * dy), in both.
#include "ductus/core.h"
#include "numeric.hpp"

namespace ductus::core {
namespace {

constexpr int32_t kMaxLookback = 8;

// One contour viewed through an index map: logical index i (0 <= i < length)
// is point base + (i + shift) % count of the caller's arrays. A rotation and
// the doubled contour of the unforced case are both such views.
struct View {
  const double* coords;
  const double* deltas;
  int32_t base;
  int32_t count;
  int32_t length;
  int32_t shift;

  int32_t point(int32_t i) const { return base + (i + shift) % count; }
  double c(int32_t i, int32_t axis) const { return coords[point(i) * 2 + axis]; }
  double d(int32_t i, int32_t axis) const { return deltas[point(i) * 2 + axis]; }
};

// fontTools iup_segment for one axis, set up once for a pair of reference points.
struct Axis {
  double x1, x2, d1, d2, scale;
  bool flat;

  Axis(double a, double b, double da, double db) : x1(a), x2(b), d1(da), d2(db), scale(0.0), flat(a == b) {
    if (flat) {
      if (d1 != d2) d1 = 0.0;
      return;
    }
    if (x1 > x2) {
      const double tx = x1;
      x1 = x2;
      x2 = tx;
      const double td = d1;
      d1 = d2;
      d2 = td;
    }
    scale = (d2 - d1) / (x2 - x1);
  }

  double at(double x) const {
    if (flat) return d1;
    if (x <= x1) return d1;
    if (x >= x2) return d2;
    return d1 + (x - x1) * scale;
  }
};

// Whether the deltas at logical j and i rebuild every point between them
// within tolerance. j can be -1, the view's last point (a Python index).
bool can_iup_between(const View& v, int32_t j, int32_t i, double tolerance) {
  const int32_t a = (j + v.length) % v.length;
  const Axis ax(v.c(a, 0), v.c(i, 0), v.d(a, 0), v.d(i, 0));
  const Axis ay(v.c(a, 1), v.c(i, 1), v.d(a, 1), v.d(i, 1));
  for (int32_t k = j + 1; k < i; ++k) {
    const double dx = v.d(k, 0) - ax.at(v.c(k, 0));
    const double dy = v.d(k, 1) - ay.at(v.c(k, 1));
    if (sqrt(dx * dx + dy * dy) > tolerance) return false;
  }
  return true;
}

// fontTools _iup_contour_bound_forced_set on the plain contour.
void forced_set(const View& v, double tolerance, int32_t* forced) {
  const int32_t n = v.count;
  for (int32_t i = n - 1; i >= 0; --i) {
    forced[i] = 0;
    const int32_t l = (i - 1 + n) % n;
    const int32_t r = (i + 1) % n;
    for (int32_t axis = 0; axis < 2; ++axis) {
      const double cj = v.c(i, axis);
      const double dj = v.d(i, axis);
      double c1, c2, d1, d2;
      if (v.c(l, axis) <= v.c(r, axis)) {
        c1 = v.c(l, axis);
        c2 = v.c(r, axis);
        d1 = v.d(l, axis);
        d2 = v.d(r, axis);
      } else {
        c1 = v.c(r, axis);
        c2 = v.c(l, axis);
        d1 = v.d(r, axis);
        d2 = v.d(l, axis);
      }
      bool force = false;
      if (c1 == c2) {
        if (abs(d1 - d2) > tolerance && abs(dj) > tolerance) force = true;
      } else if (c1 <= cj && cj <= c2) {
        const double lo = d1 < d2 ? d1 : d2;
        const double hi = d1 < d2 ? d2 : d1;
        if (dj < lo - tolerance || dj > hi + tolerance) force = true;
      } else if (d1 != d2) {
        if (cj < c1) {
          if (abs(dj) > tolerance && abs(dj - d1) > tolerance && ((dj - tolerance < d1) != (d1 < d2))) force = true;
        } else if (abs(dj) > tolerance && abs(dj - d2) > tolerance && ((d2 < dj + tolerance) != (d1 < d2))) {
          force = true;
        }
      }
      if (force) {
        forced[i] = 1;
        break;
      }
    }
  }
}

// fontTools _iup_contour_optimize_dp. costs[i + 1] and chain[i + 1] belong to
// logical point i; chain holds the previous point + 1 (0 is the start).
void optimize_dp(const View& v, const int32_t* forced_logical, int32_t lookback_in, double tolerance, int32_t* costs,
                 int32_t* chain) {
  const int32_t n = v.length;
  const int32_t lookback = lookback_in < kMaxLookback ? lookback_in : kMaxLookback;
  costs[0] = 0;
  chain[0] = -1;
  for (int32_t i = 0; i < n; ++i) {
    int32_t best = costs[i] + 1;
    costs[i + 1] = best;
    chain[i + 1] = i;
    if (i - 1 >= 0 && forced_logical != nullptr && forced_logical[i - 1]) continue;
    const int32_t stop = (i - lookback) > -2 ? (i - lookback) : -2;
    for (int32_t j = i - 2; j > stop; --j) {
      const int32_t cost = costs[j + 1] + 1;
      if (cost < best && can_iup_between(v, j, i, tolerance)) {
        best = cost;
        costs[i + 1] = cost;
        chain[i + 1] = j + 1;
      }
      if (j >= 0 && forced_logical != nullptr && forced_logical[j]) break;
    }
  }
}

// One contour: sets keep[p] = 1 for every point p whose delta is stored.
void optimize_contour(const double* coords, const double* deltas, int32_t base, int32_t n, double tolerance,
                      uint8_t* keep, int32_t* scratch) {
  for (int32_t i = 0; i < n; ++i) keep[base + i] = 0;
  bool all_zero = true;
  bool all_same = true;
  for (int32_t i = 0; i < n; ++i) {
    const double x = deltas[(base + i) * 2];
    const double y = deltas[(base + i) * 2 + 1];
    if (x != 0.0 || y != 0.0) all_zero = false;
    if (x != deltas[base * 2] || y != deltas[base * 2 + 1]) all_same = false;
  }
  if (all_zero) return;
  if (n == 1 || all_same) {
    keep[base] = 1;
    return;
  }

  int32_t* forced = scratch;             // n
  int32_t* rotated_forced = forced + n;  // n
  const ptrdiff_t steps = 2 * static_cast<ptrdiff_t>(n) + 1;
  int32_t* costs = rotated_forced + n;  // steps
  int32_t* chain = costs + steps;       // steps
  int32_t* solution = chain + steps;    // n

  const View plain{coords, deltas, base, n, n, 0};
  forced_set(plain, tolerance, forced);
  int32_t last_forced = -1;
  for (int32_t i = 0; i < n; ++i) {
    if (forced[i]) last_forced = i;
  }

  if (last_forced >= 0) {
    // Rotate so that the last forced point ends the contour.
    const int32_t k = n - 1 - last_forced;
    const int32_t shift = (n - k) % n;
    const View rotated{coords, deltas, base, n, n, shift};
    for (int32_t i = 0; i < n; ++i) rotated_forced[i] = forced[(i + shift) % n];
    optimize_dp(rotated, rotated_forced, n, tolerance, costs, chain);
    for (int32_t i = n - 1; i >= 0; i = chain[i + 1] - 1) keep[rotated.point(i)] = 1;
    return;
  }

  // No forced point: run over the contour twice and keep the cheapest closed
  // solution (later starts win ties, as in fontTools).
  const View doubled{coords, deltas, base, n, 2 * n, 0};
  optimize_dp(doubled, nullptr, n, tolerance, costs, chain);
  int32_t best_cost = n + 1;
  int32_t best_start = -1;
  for (int32_t start = n - 1; start < 2 * n; ++start) {
    int32_t i = start;
    while (i > start - n) i = chain[i + 1] - 1;
    if (i == start - n) {
      const int32_t cost = costs[start + 1] - costs[start - n + 1];
      if (cost <= best_cost) {
        best_cost = cost;
        best_start = start;
      }
    }
  }
  for (int32_t i = 0; i < n; ++i) solution[i] = 0;
  for (int32_t i = best_start; i > best_start - n; i = chain[i + 1] - 1) solution[i % n] = 1;
  for (int32_t i = 0; i < n; ++i) keep[base + i] = static_cast<uint8_t>(solution[i]);
}

}  // namespace
}  // namespace ductus::core

extern "C" {

int32_t dt_iup_scratch_capacity(int32_t point_count) {
  if (point_count < 0 || point_count > DT_MAX_GLYPH_POINTS + 4) return DT_ERR_INVALID;
  return 7 * point_count + 2;
}

int32_t dt_iup_optimize(const double* coords, const double* deltas, int32_t point_count, const int32_t* ends,
                        int32_t end_count, double tolerance, uint8_t* keep, int32_t* scratch,
                        int32_t scratch_capacity) {
  using namespace ductus::core;
  if (point_count < 4 || end_count < 0 || !(tolerance >= 0.0)) return DT_ERR_INVALID;
  if (scratch_capacity < dt_iup_scratch_capacity(point_count)) return DT_ERR_CAPACITY;
  for (int32_t i = 0; i < point_count * 2; ++i) {
    if (!is_finite(coords[i]) || !is_finite(deltas[i])) return DT_ERR_COORDINATE;
  }
  // Contour ends must rise and stop before the four phantom points, which
  // count as one-point contours of their own.
  int32_t start = 0;
  for (int32_t e = 0; e < end_count + 4; ++e) {
    const int32_t end = e < end_count ? ends[e] : point_count - 4 + (e - end_count);
    if (end < start || (e < end_count && end >= point_count - 4)) return DT_ERR_INVALID;
    optimize_contour(coords, deltas, start, end - start + 1, tolerance, keep, scratch);
    start = end + 1;
  }
  if (start != point_count) return DT_ERR_INVALID;
  return DT_OK;
}

}  // extern "C"
