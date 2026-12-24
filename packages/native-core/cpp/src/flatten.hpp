// Contours as polylines.
#pragma once

#include "outline.hpp"

namespace ductus::core {

inline constexpr int32_t kMaxSteps = 1024;

inline bool are_valid_steps(int32_t steps) { return steps >= 1 && steps <= kMaxSteps; }

// Upper bound of the points that flatten() writes for a contour of `node_count` nodes.
inline int64_t flattened_points(int32_t node_count, int32_t steps) {
  return static_cast<int64_t>(node_count) * steps + 1;
}

// Points that the segment from this node adds to the polyline.
inline int32_t points_of_segment(const double* node, int32_t steps) { return node_degree(node) == 1 ? 1 : steps; }

// flattenContour(): writes `steps` points per curve and one per line as (x, y)
// pairs, and the last node of an open contour. Returns the number of points.
inline int32_t flatten(const Contour& contour, int32_t steps, double* xy) {
  int32_t count = 0;
  const auto push = [&](Point p) {
    xy[count * 2] = p.x;
    xy[count * 2 + 1] = p.y;
    ++count;
  };
  const auto push_curve = [&](const auto& curve) {
    for (int32_t s = 1; s < steps; ++s) push(curve.at(static_cast<double>(s) / steps));
  };
  for (int32_t i = 0; i < contour.count; ++i) {
    const double* a = contour.node(i);
    push({a[kX], a[kY]});
    if (i >= contour.segment_count()) break;
    const int32_t degree = node_degree(a);
    if (degree == 3) push_curve(cubic_segment(a, contour.next(i)));
    if (degree == 2) push_curve(quadratic_segment(a, contour.next(i)));
  }
  return count;
}

}  // namespace ductus::core
