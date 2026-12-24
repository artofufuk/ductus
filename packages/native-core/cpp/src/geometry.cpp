// Signed area, curve bounds and nesting of contours.
//
// Mirrors packages/font-engine/src/outline/contour.ts and nesting.ts operation
// by operation. Keep them in step.
#include "flatten.hpp"

namespace ductus::core {
namespace {

// Twice the area between the origin and the way from a to b, as a term of the area of a curve.
double cross(Point a, Point b) { return a.x * b.y - b.x * a.y; }

double area_under(const Cubic& c) {
  return (6 * cross(c.p0, c.p1) + 3 * cross(c.p0, c.p2) + cross(c.p0, c.p3) + 3 * cross(c.p1, c.p2) +
          3 * cross(c.p1, c.p3) + 6 * cross(c.p2, c.p3)) /
         20;
}

// contourArea(): an open contour counts as closed by the segment from its last node.
double contour_area(const Contour& contour) {
  if (contour.count < 2) return 0;
  double area = 0;
  for (int32_t i = 0; i < contour.count; ++i) {
    const double* a = contour.node(i);
    const double* b = contour.next(i);
    switch (node_degree(a)) {
      case 3:
        area += area_under(cubic_segment(a, b));
        break;
      case 2:
        area += area_under(quadratic_segment(a, b).elevated());
        break;
      default:
        area += 0.5 * cross({a[kX], a[kY]}, {b[kX], b[kY]});
    }
  }
  return area;
}

// contoursBounds([contour]): exact curve bounds.
Box contour_bounds(const Contour& contour) {
  Box box;
  for (int32_t i = 0; i < contour.count; ++i) {
    const double* a = contour.node(i);
    box.include({a[kX], a[kY]});
    if (i >= contour.segment_count()) break;
    const int32_t degree = node_degree(a);
    if (degree == 3) box.include_turns(cubic_segment(a, contour.next(i)));
    if (degree == 2) box.include_turns(quadratic_segment(a, contour.next(i)));
  }
  return box;
}

// A closed contour as nesting compares it with the others, kept in the
// caller's scratch memory of doubles.
struct Shape {
  static constexpr int32_t kDoubles = 6;

  Box box;
  int32_t first_point;
  int32_t point_count;

  static Shape read(const double* at) {
    return {{at[0], at[1], at[2], at[3]}, static_cast<int32_t>(at[4]), static_cast<int32_t>(at[5])};
  }
  void write(double* at) const {
    at[0] = box.x_min;
    at[1] = box.y_min;
    at[2] = box.x_max;
    at[3] = box.y_max;
    at[4] = first_point;
    at[5] = point_count;
  }
};

bool is_in_polygon(Point p, const double* polygon, int32_t n) {
  bool inside = false;
  for (int32_t i = 0, j = n - 1; i < n; j = i++) {
    const Point a{polygon[i * 2], polygon[i * 2 + 1]};
    const Point b{polygon[j * 2], polygon[j * 2 + 1]};
    if ((a.y > p.y) != (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

}  // namespace
}  // namespace ductus::core

using namespace ductus::core;

extern "C" double dt_contour_area(const double* nodes, int32_t node_count) {
  return contour_area(Contour{nodes, node_count, true});
}

extern "C" int32_t dt_flatten_capacity(const int32_t* contours, int32_t contour_count, int32_t steps) {
  if (contour_count < 0 || !are_valid_steps(steps)) return DT_ERR_INVALID;
  int64_t total = static_cast<int64_t>(contour_count) * Shape::kDoubles;
  for (int32_t c = 0; c < contour_count; ++c) {
    const int32_t n = contours[c * DT_CONTOUR_STRIDE];
    if (n < 0) return DT_ERR_INVALID;
    total += flattened_points(n, steps) * 2;
    if (total > INT32_MAX) return DT_ERR_INVALID;
  }
  return static_cast<int32_t>(total);
}

extern "C" int32_t dt_nesting_depths(const double* nodes, int32_t node_total, const int32_t* contours,
                                     int32_t contour_count, int32_t steps, double* scratch, int32_t scratch_capacity,
                                     int32_t* out_depths, double* out_areas) {
  if (!contours_fit(contours, contour_count, node_total)) return DT_ERR_INVALID;
  const int32_t needed = dt_flatten_capacity(contours, contour_count, steps);
  if (needed < 0) return needed;
  if (scratch_capacity < needed) return DT_ERR_CAPACITY;

  // The shapes, and then the points of their polygons.
  double* shapes = scratch;
  double* points = shapes + static_cast<ptrdiff_t>(contour_count) * Shape::kDoubles;
  const auto shape_at = [&](int32_t i) { return shapes + static_cast<ptrdiff_t>(i) * Shape::kDoubles; };
  int32_t used = 0;
  for_each_contour(nodes, contours, contour_count, [&](const Contour& contour, int32_t c) {
    const bool has_inside = contour.closed && contour.count >= 2;
    const int32_t length = has_inside ? flatten(contour, steps, points + static_cast<ptrdiff_t>(used) * 2) : 0;
    Shape{contour_bounds(contour), used, length}.write(shape_at(c));
    out_areas[c] = contour_area(contour);
    used += length;
  });

  for (int32_t i = 0; i < contour_count; ++i) {
    out_depths[i] = 0;
    const Shape inner = Shape::read(shape_at(i));
    if (inner.point_count < 2) continue;
    const double* first = points + static_cast<ptrdiff_t>(inner.first_point) * 2;
    const Point probe{first[0], first[1]};
    for (int32_t j = 0; j < contour_count; ++j) {
      // Only a strictly larger contour can enclose this one.
      if (i == j || abs(out_areas[j]) <= abs(out_areas[i]) + 1e-6) continue;
      const Shape outer = Shape::read(shape_at(j));
      if (outer.point_count < 3 || !outer.box.contains(probe)) continue;
      if (is_in_polygon(probe, points + static_cast<ptrdiff_t>(outer.first_point) * 2, outer.point_count))
        ++out_depths[i];
    }
  }
  return DT_OK;
}
