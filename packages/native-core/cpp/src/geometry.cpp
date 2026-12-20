// Outline geometry: signed area, curve bounds, flattening, contour nesting and
// self-intersection search.
//
// Area, bounds, flattening and nesting mirror packages/font-engine/src/outline.ts
// operation by operation; the self-intersection search mirrors
// packages/font-engine/src/intersections.ts. Keep them in step.
#include "ductus/core.h"

#include "numeric.hpp"

namespace ductus::core {
namespace {

constexpr double kEps = 1e-9;
constexpr int32_t kMaxSteps = 1024;

inline double eval_cubic(double p0, double p1, double p2, double p3, double t) {
  const double mt = 1 - t;
  return mt * mt * mt * p0 + 3 * mt * mt * t * p1 + 3 * mt * t * t * p2 + t * t * t * p3;
}

inline double eval_quad(double p0, double p1, double p2, double t) {
  const double mt = 1 - t;
  return mt * mt * p0 + 2 * mt * t * p1 + t * t * p2;
}

// cubicExtrema1D(); returns the number of roots written to `roots` (<= 2).
int32_t cubic_extrema(double p0, double p1, double p2, double p3, double min_t, double max_t,
                      double roots[2]) {
  const double a = -p0 + 3 * p1 - 3 * p2 + p3;
  const double b = p0 - 2 * p1 + p2;
  const double c = p1 - p0;
  int32_t count = 0;
  if (abs(a) < kEps) {
    if (abs(b) > kEps) {
      const double t = -c / (2 * b);
      if (t > min_t && t < max_t) roots[count++] = t;
    }
    return count;
  }
  const double disc = b * b - a * c;
  if (disc < 0) return 0;
  const double s = sqrt(disc);
  const double t1 = (-b - s) / a;
  const double t2 = (-b + s) / a;
  if (t1 > min_t && t1 < max_t) roots[count++] = t1;
  if (t2 > min_t && t2 < max_t && abs(t2 - t1) > 1e-7) roots[count++] = t2;
  return count;
}

int32_t quad_extrema(double p0, double p1, double p2, double min_t, double max_t, double roots[1]) {
  const double denom = p0 - 2 * p1 + p2;
  if (abs(denom) < kEps) return 0;
  const double t = (p0 - p1) / denom;
  if (t > min_t && t < max_t) {
    roots[0] = t;
    return 1;
  }
  return 0;
}

inline double cubic_segment_area(double x0, double y0, double x1, double y1, double x2, double y2,
                                 double x3, double y3) {
  return (6 * (x0 * y1 - x1 * y0) + 3 * (x0 * y2 - x2 * y0) + (x0 * y3 - x3 * y0) +
          3 * (x1 * y2 - x2 * y1) + 3 * (x1 * y3 - x3 * y1) + 6 * (x2 * y3 - x3 * y2)) /
         20;
}

// contourArea(): the TypeScript reference wraps every contour (open or not)
// and treats any degree other than 1 and 2 as cubic.
double contour_area(const double* nodes, int32_t n) {
  if (n < 2) return 0;
  double area = 0;
  for (int32_t i = 0; i < n; ++i) {
    const double* a = nodes + i * kNodeStride;
    const double* b = nodes + ((i + 1) % n) * kNodeStride;
    const double degree = a[kDegree];
    if (degree == 1.0) {
      area += 0.5 * (a[kX] * b[kY] - b[kX] * a[kY]);
    } else if (degree == 2.0) {
      const double qx = a[kOutX];
      const double qy = a[kOutY];
      const double c1x = a[kX] + (2.0 / 3.0) * (qx - a[kX]);
      const double c1y = a[kY] + (2.0 / 3.0) * (qy - a[kY]);
      const double c2x = b[kX] + (2.0 / 3.0) * (qx - b[kX]);
      const double c2y = b[kY] + (2.0 / 3.0) * (qy - b[kY]);
      area += cubic_segment_area(a[kX], a[kY], c1x, c1y, c2x, c2y, b[kX], b[kY]);
    } else {
      area += cubic_segment_area(a[kX], a[kY], a[kOutX], a[kOutY], b[kInX], b[kInY], b[kX], b[kY]);
    }
  }
  return area;
}

struct Box {
  double x_min, y_min, x_max, y_max;
  bool valid;
};

// contoursBounds([contour]): exact curve bounds.
Box contour_bounds(const double* nodes, int32_t n, bool closed) {
  Box box{0, 0, 0, 0, false};
  if (n == 0) return box;
  const double inf = __builtin_inf();
  double x_min = inf, y_min = inf, x_max = -inf, y_max = -inf;
  auto include = [&](double x, double y) {
    if (x < x_min) x_min = x;
    if (x > x_max) x_max = x;
    if (y < y_min) y_min = y;
    if (y > y_max) y_max = y;
  };
  for (int32_t i = 0; i < n; ++i) include(nodes[i * kNodeStride + kX], nodes[i * kNodeStride + kY]);
  const int32_t seg_count = closed ? n : n - 1;
  double roots[2];
  for (int32_t i = 0; i < seg_count; ++i) {
    const double* a = nodes + i * kNodeStride;
    const double* b = nodes + ((i + 1) % n) * kNodeStride;
    const double degree = a[kDegree];
    if (degree == 3.0) {
      const int32_t rx = cubic_extrema(a[kX], a[kOutX], b[kInX], b[kX], 0, 1, roots);
      for (int32_t r = 0; r < rx; ++r) {
        include(eval_cubic(a[kX], a[kOutX], b[kInX], b[kX], roots[r]),
                eval_cubic(a[kY], a[kOutY], b[kInY], b[kY], roots[r]));
      }
      const int32_t ry = cubic_extrema(a[kY], a[kOutY], b[kInY], b[kY], 0, 1, roots);
      for (int32_t r = 0; r < ry; ++r) {
        include(eval_cubic(a[kX], a[kOutX], b[kInX], b[kX], roots[r]),
                eval_cubic(a[kY], a[kOutY], b[kInY], b[kY], roots[r]));
      }
    } else if (degree == 2.0) {
      const int32_t rx = quad_extrema(a[kX], a[kOutX], b[kX], 0, 1, roots);
      for (int32_t r = 0; r < rx; ++r) {
        include(eval_quad(a[kX], a[kOutX], b[kX], roots[r]), eval_quad(a[kY], a[kOutY], b[kY], roots[r]));
      }
      const int32_t ry = quad_extrema(a[kY], a[kOutY], b[kY], 0, 1, roots);
      for (int32_t r = 0; r < ry; ++r) {
        include(eval_quad(a[kX], a[kOutX], b[kX], roots[r]), eval_quad(a[kY], a[kOutY], b[kY], roots[r]));
      }
    }
  }
  box = Box{x_min, y_min, x_max, y_max, true};
  return box;
}

inline int64_t flattened_points(int32_t n, int32_t steps) {
  return static_cast<int64_t>(n) * steps + 1;
}

// flattenContour(): writes (x, y) pairs and, when `node_of` is given, the
// index of the source node each point belongs to. Returns the point count.
int32_t flatten(const double* nodes, int32_t n, bool closed, int32_t steps, double* xy, double* node_of) {
  if (n == 0) return 0;
  int32_t count = 0;
  auto push = [&](double x, double y, int32_t node) {
    xy[count * 2] = x;
    xy[count * 2 + 1] = y;
    if (node_of) node_of[count] = node;
    ++count;
  };
  const int32_t seg_count = closed ? n : n - 1;
  for (int32_t i = 0; i < seg_count; ++i) {
    const double* a = nodes + i * kNodeStride;
    const double* b = nodes + ((i + 1) % n) * kNodeStride;
    push(a[kX], a[kY], i);
    const double degree = a[kDegree];
    if (degree == 3.0) {
      for (int32_t s = 1; s < steps; ++s) {
        const double t = static_cast<double>(s) / steps;
        push(eval_cubic(a[kX], a[kOutX], b[kInX], b[kX], t), eval_cubic(a[kY], a[kOutY], b[kInY], b[kY], t), i);
      }
    } else if (degree == 2.0) {
      for (int32_t s = 1; s < steps; ++s) {
        const double t = static_cast<double>(s) / steps;
        push(eval_quad(a[kX], a[kOutX], b[kX], t), eval_quad(a[kY], a[kOutY], b[kY], t), i);
      }
    }
  }
  if (!closed) {
    const double* last = nodes + (n - 1) * kNodeStride;
    push(last[kX], last[kY], n - 1);
  }
  return count;
}

bool point_in_polygon(double px, double py, const double* poly, int32_t n) {
  bool inside = false;
  for (int32_t i = 0, j = n - 1; i < n; j = i++) {
    const double xi = poly[i * 2], yi = poly[i * 2 + 1];
    const double xj = poly[j * 2], yj = poly[j * 2 + 1];
    const bool intersects = ((yi > py) != (yj > py)) && (px < ((xj - xi) * (py - yi)) / (yj - yi) + xi);
    if (intersects) inside = !inside;
  }
  return inside;
}

bool valid_coordinates(const double* nodes, int32_t n) {
  const int32_t values = n * kNodeStride;
  for (int32_t i = 0; i < values; ++i) {
    if (!is_finite(nodes[i]) || abs(nodes[i]) > DT_MAX_COORDINATE) return false;
  }
  return true;
}

bool valid_input(const double* nodes, int32_t node_total, const int32_t* contours, int32_t contour_count) {
  if (node_total < 0 || contour_count < 0) return false;
  int64_t sum = 0;
  for (int32_t c = 0; c < contour_count; ++c) {
    const int32_t n = contours[c * DT_CONTOUR_STRIDE];
    if (n < 0) return false;
    sum += n;
  }
  if (sum > node_total) return false;
  (void)nodes;
  return true;
}

inline double orient(double ax, double ay, double bx, double by, double cx, double cy) {
  return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
}

struct Hit {
  int32_t contour, node_a, node_b, seg_a, seg_b;
  double x, y;
};

// Strict lexicographic key order: (contour, node_a, node_b).
inline bool key_less(const Hit& a, const Hit& b) {
  if (a.contour != b.contour) return a.contour < b.contour;
  if (a.node_a != b.node_a) return a.node_a < b.node_a;
  return a.node_b < b.node_b;
}
inline bool key_equal(const Hit& a, const Hit& b) {
  return a.contour == b.contour && a.node_a == b.node_a && a.node_b == b.node_b;
}
inline bool seg_less(const Hit& a, const Hit& b) {
  return a.seg_a != b.seg_a ? a.seg_a < b.seg_a : a.seg_b < b.seg_b;
}

// Keeps the `capacity` smallest node-pair keys, each with the crossing of the
// smallest (seg_a, seg_b). The kept set does not depend on discovery order.
struct HitTable {
  Hit* hits;
  int32_t capacity;
  int32_t count;
  bool truncated;

  void offer(const Hit& h) {
    for (int32_t i = 0; i < count; ++i) {
      if (key_equal(hits[i], h)) {
        if (seg_less(h, hits[i])) hits[i] = h;
        return;
      }
    }
    if (count < capacity) {
      hits[count++] = h;
      return;
    }
    truncated = true;
    if (capacity == 0) return;
    int32_t worst = 0;
    for (int32_t i = 1; i < count; ++i) {
      if (key_less(hits[worst], hits[i])) worst = i;
    }
    if (key_less(h, hits[worst])) hits[worst] = h;
  }
};

}  // namespace
}  // namespace ductus::core

using namespace ductus::core;

extern "C" double dt_contour_area(const double* nodes, int32_t node_count) {
  if (node_count < 0) return 0;
  return contour_area(nodes, node_count);
}

extern "C" int32_t dt_flatten_capacity(const int32_t* contours, int32_t contour_count, int32_t steps) {
  if (contour_count < 0 || steps < 1 || steps > kMaxSteps) return DT_ERR_INVALID;
  int64_t total = static_cast<int64_t>(contour_count) * 6;
  for (int32_t c = 0; c < contour_count; ++c) {
    const int32_t n = contours[c * DT_CONTOUR_STRIDE];
    if (n < 0) return DT_ERR_INVALID;
    total += flattened_points(n, steps) * 2;
    if (total > 0x7fffffff) return DT_ERR_INVALID;
  }
  return static_cast<int32_t>(total);
}

extern "C" int32_t dt_nesting_depths(const double* nodes, int32_t node_total, const int32_t* contours,
                                     int32_t contour_count, int32_t steps, double* scratch,
                                     int32_t scratch_capacity, int32_t* out_depths, double* out_areas) {
  if (!valid_input(nodes, node_total, contours, contour_count)) return DT_ERR_INVALID;
  const int32_t needed = dt_flatten_capacity(contours, contour_count, steps);
  if (needed < 0) return needed;
  if (scratch_capacity < needed) return DT_ERR_CAPACITY;

  // Scratch layout: 6 doubles per contour [poly offset, poly length, xMin, yMin,
  // xMax, yMax], then the flattened polygons. Signed areas go to out_areas.
  double* meta = scratch;
  double* points = scratch + static_cast<int64_t>(contour_count) * 6;
  int32_t used = 0;
  int32_t offset = 0;
  for (int32_t c = 0; c < contour_count; ++c) {
    const int32_t n = contours[c * DT_CONTOUR_STRIDE];
    const bool closed = contours[c * DT_CONTOUR_STRIDE + 1] & DT_CONTOUR_CLOSED;
    const double* cn = nodes + static_cast<int64_t>(offset) * kNodeStride;
    double* m = meta + c * 6;
    int32_t len = 0;
    if (closed && n >= 2) len = flatten(cn, n, true, steps, points + used * 2, nullptr);
    m[0] = used;
    m[1] = len;
    used += len;
    const double area = contour_area(cn, n);
    out_areas[c] = area;
    const Box box = contour_bounds(cn, n, closed);
    m[2] = box.valid ? box.x_min : 0;
    m[3] = box.valid ? box.y_min : 0;
    m[4] = box.valid ? box.x_max : 0;
    m[5] = box.valid ? box.y_max : 0;
    offset += n;
  }

  for (int32_t i = 0; i < contour_count; ++i) {
    const bool closed_i = contours[i * DT_CONTOUR_STRIDE + 1] & DT_CONTOUR_CLOSED;
    const double* mi = meta + i * 6;
    out_depths[i] = 0;
    if (!closed_i || mi[1] < 2) continue;
    const double* poly_i = points + static_cast<int64_t>(mi[0]) * 2;
    const double px = poly_i[0], py = poly_i[1];
    const double area_i = abs(out_areas[i]);
    int32_t depth = 0;
    for (int32_t j = 0; j < contour_count; ++j) {
      if (i == j) continue;
      const int32_t nj = contours[j * DT_CONTOUR_STRIDE];
      const bool closed_j = contours[j * DT_CONTOUR_STRIDE + 1] & DT_CONTOUR_CLOSED;
      const double* mj = meta + j * 6;
      if (!closed_j || mj[1] < 3) continue;
      if (abs(out_areas[j]) <= area_i + 1e-6) continue;
      if (nj == 0 || px < mj[2] || px > mj[4] || py < mj[3] || py > mj[5]) continue;
      if (point_in_polygon(px, py, points + static_cast<int64_t>(mj[0]) * 2, static_cast<int32_t>(mj[1]))) {
        ++depth;
      }
    }
    out_depths[i] = depth;
  }
  return DT_OK;
}

extern "C" int32_t dt_intersection_scratch(const int32_t* contours, int32_t contour_count, int32_t steps) {
  if (contour_count < 0 || steps < 1 || steps > kMaxSteps) return DT_ERR_INVALID;
  int64_t largest_points = 0;
  int64_t largest_nodes = 0;
  for (int32_t c = 0; c < contour_count; ++c) {
    const int32_t n = contours[c * DT_CONTOUR_STRIDE];
    if (n < 0) return DT_ERR_INVALID;
    const int64_t m = flattened_points(n, steps);
    if (m > largest_points) largest_points = m;
    if (n > largest_nodes) largest_nodes = n;
  }
  // Polyline xy (2 per point), then per node: first edge (1, plus one end
  // slot), edge-range box (4), sweep order (1) and active list (1).
  const int64_t total = largest_points * 2 + largest_nodes * 7 + 1;
  return total > 0x7fffffff ? DT_ERR_INVALID : static_cast<int32_t>(total);
}

namespace {

// True when points start .. start + count - 1 (indices modulo m) are monotone
// in x or in y. Two edges of such a chain cannot cross each other properly.
bool monotone_chain(const double* xy, int32_t m, int32_t start, int32_t count) {
  bool x_up = true, x_down = true, y_up = true, y_down = true;
  int32_t prev = start % m;
  for (int32_t t = 1; t < count; ++t) {
    const int32_t at = (start + t) % m;
    const double dx = xy[at * 2] - xy[prev * 2];
    const double dy = xy[at * 2 + 1] - xy[prev * 2 + 1];
    if (dx < 0) x_up = false;
    if (dx > 0) x_down = false;
    if (dy < 0) y_up = false;
    if (dy > 0) y_down = false;
    if (!(x_up || x_down || y_up || y_down)) return false;
    prev = at;
  }
  return true;
}

// Tests every pair of edges k < l with k in node segment i and l in node
// segment j (i <= j) and offers the proper crossings to the table.
void test_segments(const double* xy, int32_t m, const double* first_edge, int32_t contour, int32_t i, int32_t j,
                   HitTable& table) {
  const int32_t k_begin = static_cast<int32_t>(first_edge[i]);
  const int32_t k_end = static_cast<int32_t>(first_edge[i + 1]);
  const int32_t l_begin = static_cast<int32_t>(first_edge[j]);
  const int32_t l_end = static_cast<int32_t>(first_edge[j + 1]);
  for (int32_t k = k_begin; k < k_end; ++k) {
    const int32_t k1 = k + 1 == m ? 0 : k + 1;
    const double ax = xy[k * 2], ay = xy[k * 2 + 1];
    const double bx = xy[k1 * 2], by = xy[k1 * 2 + 1];
    const double ab_lo = ay < by ? ay : by, ab_hi = ay < by ? by : ay;
    const double abx_lo = ax < bx ? ax : bx, abx_hi = ax < bx ? bx : ax;
    for (int32_t l = (i == j ? k + 1 : l_begin); l < l_end; ++l) {
      if (l - k == 1 || (k == 0 && l == m - 1)) continue;
      const int32_t l1 = l + 1 == m ? 0 : l + 1;
      const double cx = xy[l * 2], cy = xy[l * 2 + 1];
      const double dx = xy[l1 * 2], dy = xy[l1 * 2 + 1];
      const double cd_lo = cy < dy ? cy : dy, cd_hi = cy < dy ? dy : cy;
      if (ab_hi < cd_lo || cd_hi < ab_lo) continue;
      const double cdx_lo = cx < dx ? cx : dx, cdx_hi = cx < dx ? dx : cx;
      if (abx_hi < cdx_lo || cdx_hi < abx_lo) continue;
      const double o1 = orient(ax, ay, bx, by, cx, cy);
      const double o2 = orient(ax, ay, bx, by, dx, dy);
      const double o3 = orient(cx, cy, dx, dy, ax, ay);
      const double o4 = orient(cx, cy, dx, dy, bx, by);
      const bool cross_ab = (o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0);
      const bool cross_cd = (o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0);
      if (!cross_ab || !cross_cd) continue;
      const double t_ab = o3 / (o3 - o4);
      table.offer(Hit{contour, i, j, k, l, ax + (bx - ax) * t_ab, ay + (by - ay) * t_ab});
    }
  }
}

}  // namespace

extern "C" int32_t dt_self_intersections(const double* nodes, int32_t node_total, const int32_t* contours,
                                         int32_t contour_count, int32_t steps, double* scratch,
                                         int32_t scratch_capacity, int32_t* out_ids, double* out_xy,
                                         int32_t out_capacity, int32_t* out_truncated) {
  *out_truncated = 0;
  if (!valid_input(nodes, node_total, contours, contour_count)) return DT_ERR_INVALID;
  if (out_capacity < 0 || out_capacity > DT_MAX_INTERSECTIONS) return DT_ERR_INVALID;
  const int32_t needed = dt_intersection_scratch(contours, contour_count, steps);
  if (needed < 0) return needed;
  if (scratch_capacity < needed) return DT_ERR_CAPACITY;

  int64_t largest_points = 0;
  int64_t largest_nodes = 0;
  for (int32_t c = 0; c < contour_count; ++c) {
    const int32_t n = contours[c * DT_CONTOUR_STRIDE];
    const int64_t m = flattened_points(n, steps);
    if (m > largest_points) largest_points = m;
    if (n > largest_nodes) largest_nodes = n;
  }
  double* xy = scratch;
  double* first_edge = xy + largest_points * 2;   // n + 1
  double* box = first_edge + largest_nodes + 1;   // 4 per node
  double* order = box + largest_nodes * 4;        // n
  double* active = order + largest_nodes;         // n
  Hit hits[DT_MAX_INTERSECTIONS];
  HitTable table{hits, out_capacity, 0, false};

  int32_t offset = 0;
  for (int32_t c = 0; c < contour_count; ++c) {
    const int32_t n = contours[c * DT_CONTOUR_STRIDE];
    const bool closed = contours[c * DT_CONTOUR_STRIDE + 1] & DT_CONTOUR_CLOSED;
    const double* cn = nodes + static_cast<int64_t>(offset) * kNodeStride;
    offset += n;
    if (!closed || n < 2 || !valid_coordinates(cn, n)) continue;
    const int32_t m = flatten(cn, n, true, steps, xy, nullptr);
    if (m < 3) continue;

    // Edge k joins point k to point k + 1 (mod m). Node i owns the edges
    // first_edge[i] .. first_edge[i + 1] - 1: one for a line, `steps` for a curve.
    int32_t edge = 0;
    for (int32_t i = 0; i < n; ++i) {
      first_edge[i] = edge;
      const double degree = cn[i * kNodeStride + kDegree];
      edge += (degree == 3.0 || degree == 2.0) ? steps : 1;
    }
    first_edge[n] = edge;  // == m

    for (int32_t i = 0; i < n; ++i) {
      const int32_t from = static_cast<int32_t>(first_edge[i]);
      const int32_t to = static_cast<int32_t>(first_edge[i + 1]);
      double x0 = xy[from * 2], y0 = xy[from * 2 + 1], x1 = x0, y1 = y0;
      for (int32_t p = from + 1; p <= to; ++p) {
        const int32_t at = p == m ? 0 : p;
        const double x = xy[at * 2], y = xy[at * 2 + 1];
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
      box[i * 4] = x0;
      box[i * 4 + 1] = y0;
      box[i * 4 + 2] = x1;
      box[i * 4 + 3] = y1;
    }

    // A node segment can only cross itself where its polyline is not monotone.
    for (int32_t i = 0; i < n; ++i) {
      const int32_t from = static_cast<int32_t>(first_edge[i]);
      const int32_t len = static_cast<int32_t>(first_edge[i + 1]) - from;
      if (len >= 3 && !monotone_chain(xy, m, from, len + 1)) test_segments(xy, m, first_edge, c, i, i, table);
    }
    // Neighbouring node segments share a point; test them unless their joint
    // polyline is monotone.
    for (int32_t i = 0; i < n; ++i) {
      const int32_t j = i + 1 == n ? 0 : i + 1;
      if (n == 2 && i == 1) break;  // (0, 1) is the only neighbouring pair
      const int32_t from = static_cast<int32_t>(first_edge[i]);
      const int32_t len = static_cast<int32_t>(first_edge[i + 1] - first_edge[i] + first_edge[j + 1] - first_edge[j]);
      if (monotone_chain(xy, m, from, len + 1)) continue;
      test_segments(xy, m, first_edge, c, i < j ? i : j, i < j ? j : i, table);
    }
    // Other pairs only where their polyline boxes overlap (sweep on x).
    for (int32_t i = 0; i < n; ++i) order[i] = i;
    heap_sort(order, n, [&](double a, double b) {
      const double ma = box[static_cast<int32_t>(a) * 4], mb = box[static_cast<int32_t>(b) * 4];
      return ma != mb ? ma < mb : a < b;
    });
    int32_t active_count = 0;
    for (int32_t o = 0; o < n; ++o) {
      const int32_t s = static_cast<int32_t>(order[o]);
      int32_t kept = 0;
      for (int32_t a = 0; a < active_count; ++a) {
        if (!(box[static_cast<int32_t>(active[a]) * 4 + 2] < box[s * 4])) active[kept++] = active[a];
      }
      active_count = kept;
      for (int32_t a = 0; a < active_count; ++a) {
        const int32_t t = static_cast<int32_t>(active[a]);
        const int32_t i = s < t ? s : t;
        const int32_t j = s < t ? t : s;
        if (j - i == 1 || (i == 0 && j == n - 1)) continue;
        if (box[i * 4 + 3] < box[j * 4 + 1] || box[j * 4 + 3] < box[i * 4 + 1]) continue;
        test_segments(xy, m, first_edge, c, i, j, table);
      }
      active[active_count++] = s;
    }
  }

  heap_sort(table.hits, table.count, [](const Hit& a, const Hit& b) { return key_less(a, b); });
  for (int32_t i = 0; i < table.count; ++i) {
    out_ids[i * 3] = table.hits[i].contour;
    out_ids[i * 3 + 1] = table.hits[i].node_a;
    out_ids[i * 3 + 2] = table.hits[i].node_b;
    out_xy[i * 2] = table.hits[i].x;
    out_xy[i * 2 + 1] = table.hits[i].y;
  }
  *out_truncated = table.truncated ? 1 : 0;
  return table.count;
}
