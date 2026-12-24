// The outline that every kernel reads: contours of nodes, and the segments
// between them.
#pragma once

#include "curve.hpp"
#include "ductus/core.h"
#include "numeric.hpp"

namespace ductus::core {

// Node field offsets inside one DT_NODE_STRIDE block.
enum NodeField : uint8_t { kX, kY, kInX, kInY, kOutX, kOutY, kDegree };

// Segment degree as the TypeScript code reads it: 3 and 2 are curves, every
// other value is treated as a straight line.
inline int32_t node_degree(const double* node) {
  if (node[kDegree] == 3.0) return 3;
  if (node[kDegree] == 2.0) return 2;
  return 1;
}

struct Contour {
  const double* nodes;
  int32_t count;
  bool closed;

  const double* node(int32_t i) const { return nodes + static_cast<ptrdiff_t>(i) * DT_NODE_STRIDE; }
  const double* next(int32_t i) const { return node(i + 1 == count ? 0 : i + 1); }
  // An open contour has no segment from its last node.
  int32_t segment_count() const { return closed || count == 0 ? count : count - 1; }

  bool has_valid_coordinates() const {
    const double* end = node(count);
    for (const double* v = nodes; v != end; ++v) {
      if (!is_finite(*v) || abs(*v) > DT_MAX_COORDINATE) return false;
    }
    return true;
  }
};

inline bool contours_fit(const int32_t* contours, int32_t contour_count, int32_t node_total) {
  if (node_total < 0 || contour_count < 0) return false;
  int32_t remaining = node_total;
  for (int32_t c = 0; c < contour_count; ++c) {
    const int32_t count = contours[c * DT_CONTOUR_STRIDE];
    if (count < 0 || count > remaining) return false;
    remaining -= count;
  }
  return true;
}

// Calls body(contour, index) for every contour. The counts have to fit the nodes.
template <typename Body>
void for_each_contour(const double* nodes, const int32_t* contours, int32_t contour_count, Body&& body) {
  for (int32_t c = 0; c < contour_count; ++c) {
    const int32_t* contour = contours + static_cast<ptrdiff_t>(c) * DT_CONTOUR_STRIDE;
    const Contour view{nodes, contour[0], (contour[1] & DT_CONTOUR_CLOSED) != 0};
    body(view, c);
    nodes = view.node(view.count);
  }
}

struct Point {
  double x;
  double y;
};

struct Cubic {
  Point p0, p1, p2, p3;

  Point at(double t) const { return {eval_cubic(p0.x, p1.x, p2.x, p3.x, t), eval_cubic(p0.y, p1.y, p2.y, p3.y, t)}; }
};

struct Quadratic {
  Point p0, p1, p2;

  Point at(double t) const { return {eval_quad(p0.x, p1.x, p2.x, t), eval_quad(p0.y, p1.y, p2.y, t)}; }

  // The same curve as a cubic.
  Cubic elevated() const {
    return {p0,
            {p0.x + (2.0 / 3.0) * (p1.x - p0.x), p0.y + (2.0 / 3.0) * (p1.y - p0.y)},
            {p2.x + (2.0 / 3.0) * (p1.x - p2.x), p2.y + (2.0 / 3.0) * (p1.y - p2.y)},
            p2};
  }
};

inline Cubic cubic_segment(const double* a, const double* b) {
  return {{a[kX], a[kY]}, {a[kOutX], a[kOutY]}, {b[kInX], b[kInY]}, {b[kX], b[kY]}};
}

inline Quadratic quadratic_segment(const double* a, const double* b) {
  return {{a[kX], a[kY]}, {a[kOutX], a[kOutY]}, {b[kX], b[kY]}};
}

// Bounds of the points and curves included so far.
struct Box {
  double x_min = __builtin_inf();
  double y_min = __builtin_inf();
  double x_max = -__builtin_inf();
  double y_max = -__builtin_inf();

  bool is_empty() const { return x_min > x_max; }
  bool contains(Point p) const { return !(p.x < x_min || p.x > x_max || p.y < y_min || p.y > y_max); }

  void include(Point p) {
    if (p.x < x_min) x_min = p.x;
    if (p.x > x_max) x_max = p.x;
    if (p.y < y_min) y_min = p.y;
    if (p.y > y_max) y_max = p.y;
  }

  // Where the curve turns; its ends are not included.
  void include_turns(const Cubic& c) {
    double roots[2];
    const int32_t in_x = cubic_extrema(c.p0.x, c.p1.x, c.p2.x, c.p3.x, 0, 1, roots);
    for (int32_t r = 0; r < in_x; ++r) include(c.at(roots[r]));
    const int32_t in_y = cubic_extrema(c.p0.y, c.p1.y, c.p2.y, c.p3.y, 0, 1, roots);
    for (int32_t r = 0; r < in_y; ++r) include(c.at(roots[r]));
  }

  void include_turns(const Quadratic& q) {
    double root;
    if (quad_extrema(q.p0.x, q.p1.x, q.p2.x, 0, 1, root)) include(q.at(root));
    if (quad_extrema(q.p0.y, q.p1.y, q.p2.y, 0, 1, root)) include(q.at(root));
  }
};

}  // namespace ductus::core
