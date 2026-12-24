// Search for contours that cross themselves.
//
// Mirrors packages/font-engine/src/intersections.ts operation by operation.
// Keep them in step.
#include "flatten.hpp"

namespace ductus::core {
namespace {

struct Hit {
  int32_t contour, node_a, node_b;
  int32_t edge_a, edge_b;
  Point at;

  bool has_same_nodes(const Hit& other) const {
    return contour == other.contour && node_a == other.node_a && node_b == other.node_b;
  }
  // Order of the records: by contour and then by nodes.
  bool is_before(const Hit& other) const {
    if (contour != other.contour) return contour < other.contour;
    if (node_a != other.node_a) return node_a < other.node_a;
    return node_b < other.node_b;
  }
  bool has_earlier_edges(const Hit& other) const {
    return edge_a != other.edge_a ? edge_a < other.edge_a : edge_b < other.edge_b;
  }
};

// Keeps the `capacity` first records, each with the crossing of its first pair
// of edges. What is kept does not depend on the order of discovery.
class HitTable {
 public:
  explicit HitTable(int32_t capacity) : capacity_(capacity) {}

  bool truncated() const { return truncated_; }

  void offer(const Hit& hit) {
    for (int32_t i = 0; i < count_; ++i) {
      if (!hits_[i].has_same_nodes(hit)) continue;
      if (hit.has_earlier_edges(hits_[i])) hits_[i] = hit;
      return;
    }
    if (count_ < capacity_) {
      hits_[count_++] = hit;
      return;
    }
    truncated_ = true;
    if (capacity_ == 0) return;
    int32_t last = 0;
    for (int32_t i = 1; i < count_; ++i) {
      if (hits_[last].is_before(hits_[i])) last = i;
    }
    if (hit.is_before(hits_[last])) hits_[last] = hit;
  }

  // Writes the records in order and returns how many there are.
  int32_t write(int32_t* ids, double* xy) {
    heap_sort(hits_, count_, [](const Hit& a, const Hit& b) { return a.is_before(b); });
    for (int32_t i = 0; i < count_; ++i) {
      ids[i * 3] = hits_[i].contour;
      ids[i * 3 + 1] = hits_[i].node_a;
      ids[i * 3 + 2] = hits_[i].node_b;
      xy[i * 2] = hits_[i].at.x;
      xy[i * 2 + 1] = hits_[i].at.y;
    }
    return count_;
  }

 private:
  Hit hits_[DT_MAX_INTERSECTIONS]{};
  int32_t capacity_;
  int32_t count_ = 0;
  bool truncated_ = false;
};

// Twice the signed area of the triangle a, b, c.
double orient(Point a, Point b, Point c) { return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x); }

bool are_on_both_sides(double a, double b) { return (a > 0 && b < 0) || (a < 0 && b > 0); }

struct Edge {
  Point a, b;
  double x_min, y_min, x_max, y_max;

  Edge(Point from, Point to)
      : a(from),
        b(to),
        x_min(from.x < to.x ? from.x : to.x),
        y_min(from.y < to.y ? from.y : to.y),
        x_max(from.x < to.x ? to.x : from.x),
        y_max(from.y < to.y ? to.y : from.y) {}
};

// Sizes of the scratch buffers for the largest contour of an outline.
struct ScratchPlan {
  int64_t points = 0;
  int64_t nodes = 0;

  ScratchPlan(const int32_t* contours, int32_t contour_count, int32_t steps) {
    for (int32_t c = 0; c < contour_count; ++c) {
      const int32_t n = contours[c * DT_CONTOUR_STRIDE];
      if (n > nodes) nodes = n;
    }
    if (contour_count > 0) points = flattened_points(static_cast<int32_t>(nodes), steps);
  }

  // Two per point, and per node an edge index (and one more), a box, a sweep position and an active entry.
  int64_t doubles() const { return points * 2 + nodes * 7 + 1; }
};

// The polyline of one contour. Edge k joins point k to the next one, and node
// i owns the edges first_edge(i) .. first_edge(i + 1) - 1: one for a line,
// `steps` for a curve. Indices are stored as doubles, like the rest of scratch.
class Polyline {
 public:
  Polyline(double* scratch, const ScratchPlan& plan)
      : xy_(scratch),
        first_edges_(xy_ + plan.points * 2),
        boxes_(first_edges_ + plan.nodes + 1),
        order_(boxes_ + plan.nodes * 4),
        active_(order_ + plan.nodes) {}

  // Finds the crossings of a closed contour with valid coordinates.
  void search(const Contour& contour, int32_t contour_index, int32_t steps, HitTable& table) {
    contour_ = contour_index;
    nodes_ = contour.count;
    points_ = flatten(contour, steps, xy_);
    if (points_ < 3) return;
    int32_t edge = 0;
    for (int32_t i = 0; i < nodes_; ++i) {
      first_edges_[i] = edge;
      edge += points_of_segment(contour.node(i), steps);
    }
    first_edges_[nodes_] = edge;  // == points_
    find_boxes();
    test_within_segments(table);
    test_neighbours(table);
    test_overlapping_boxes(table);
  }

 private:
  int32_t first_edge(int32_t node) const { return static_cast<int32_t>(first_edges_[node]); }
  int32_t edge_count(int32_t node) const { return first_edge(node + 1) - first_edge(node); }
  Point point(int32_t i) const { return {xy_[i * 2], xy_[i * 2 + 1]}; }
  Edge edge(int32_t k) const { return {point(k), point(k + 1 == points_ ? 0 : k + 1)}; }

  double x_min(int32_t node) const { return boxes_[node * 4]; }
  double y_min(int32_t node) const { return boxes_[node * 4 + 1]; }
  double x_max(int32_t node) const { return boxes_[node * 4 + 2]; }
  double y_max(int32_t node) const { return boxes_[node * 4 + 3]; }

  void find_boxes() {
    for (int32_t i = 0; i < nodes_; ++i) {
      Box box;
      for (int32_t p = first_edge(i); p <= first_edge(i + 1); ++p) box.include(point(p == points_ ? 0 : p));
      boxes_[i * 4] = box.x_min;
      boxes_[i * 4 + 1] = box.y_min;
      boxes_[i * 4 + 2] = box.x_max;
      boxes_[i * 4 + 3] = box.y_max;
    }
  }

  // A node segment can only cross itself where its polyline is not monotone.
  void test_within_segments(HitTable& table) const {
    for (int32_t i = 0; i < nodes_; ++i) {
      if (edge_count(i) >= 3 && !is_monotone(first_edge(i), edge_count(i) + 1)) test_segments(i, i, table);
    }
  }

  // Neighbouring node segments share a point, so their boxes always meet.
  void test_neighbours(HitTable& table) const {
    const int32_t pairs = nodes_ == 2 ? 1 : nodes_;
    for (int32_t i = 0; i < pairs; ++i) {
      const int32_t j = i + 1 == nodes_ ? 0 : i + 1;
      if (is_monotone(first_edge(i), edge_count(i) + edge_count(j) + 1)) continue;
      test_segments(i < j ? i : j, i < j ? j : i, table);
    }
  }

  // Other node segments, where their boxes overlap: a sweep over x.
  void test_overlapping_boxes(HitTable& table) {
    for (int32_t i = 0; i < nodes_; ++i) order_[i] = i;
    heap_sort(order_, nodes_, [&](double a, double b) {
      const double left_a = x_min(static_cast<int32_t>(a));
      const double left_b = x_min(static_cast<int32_t>(b));
      return left_a != left_b ? left_a < left_b : a < b;
    });
    int32_t active_count = 0;
    for (int32_t o = 0; o < nodes_; ++o) {
      const int32_t s = static_cast<int32_t>(order_[o]);
      int32_t kept = 0;
      for (int32_t a = 0; a < active_count; ++a) {
        if (!(x_max(static_cast<int32_t>(active_[a])) < x_min(s))) active_[kept++] = active_[a];
      }
      active_count = kept;
      for (int32_t a = 0; a < active_count; ++a) {
        const int32_t t = static_cast<int32_t>(active_[a]);
        const int32_t i = s < t ? s : t;
        const int32_t j = s < t ? t : s;
        const bool are_neighbours = j - i == 1 || (i == 0 && j == nodes_ - 1);
        if (are_neighbours || y_max(i) < y_min(j) || y_max(j) < y_min(i)) continue;
        test_segments(i, j, table);
      }
      active_[active_count++] = s;
    }
  }

  // True when `count` points from `start` are monotone in x or in y. Two edges
  // of such a chain cannot cross each other properly.
  bool is_monotone(int32_t start, int32_t count) const {
    bool x_up = true, x_down = true, y_up = true, y_down = true;
    Point previous = point(start % points_);
    for (int32_t t = 1; t < count; ++t) {
      const Point p = point((start + t) % points_);
      const double dx = p.x - previous.x;
      const double dy = p.y - previous.y;
      if (dx < 0) x_up = false;
      if (dx > 0) x_down = false;
      if (dy < 0) y_up = false;
      if (dy > 0) y_down = false;
      if (!(x_up || x_down || y_up || y_down)) return false;
      previous = p;
    }
    return true;
  }

  // Offers the proper crossings between the edges of node i and those of node j (i <= j).
  void test_segments(int32_t i, int32_t j, HitTable& table) const {
    for (int32_t k = first_edge(i); k < first_edge(i + 1); ++k) {
      const Edge first = edge(k);
      for (int32_t l = i == j ? k + 1 : first_edge(j); l < first_edge(j + 1); ++l) {
        const bool share_a_point = l - k == 1 || (k == 0 && l == points_ - 1);
        if (share_a_point) continue;
        const Edge second = edge(l);
        if (first.y_max < second.y_min || second.y_max < first.y_min) continue;
        if (first.x_max < second.x_min || second.x_max < first.x_min) continue;
        if (!are_on_both_sides(orient(first.a, first.b, second.a), orient(first.a, first.b, second.b))) continue;
        const double from_a = orient(second.a, second.b, first.a);
        const double from_b = orient(second.a, second.b, first.b);
        if (!are_on_both_sides(from_a, from_b)) continue;
        const double t = from_a / (from_a - from_b);
        const Point at{first.a.x + (first.b.x - first.a.x) * t, first.a.y + (first.b.y - first.a.y) * t};
        table.offer(Hit{contour_, i, j, k, l, at});
      }
    }
  }

  double* xy_;
  double* first_edges_;
  double* boxes_;
  double* order_;
  double* active_;
  int32_t contour_ = 0;
  int32_t nodes_ = 0;
  int32_t points_ = 0;
};

}  // namespace
}  // namespace ductus::core

using namespace ductus::core;

extern "C" int32_t dt_intersection_scratch(const int32_t* contours, int32_t contour_count, int32_t steps) {
  if (contour_count < 0 || !are_valid_steps(steps)) return DT_ERR_INVALID;
  for (int32_t c = 0; c < contour_count; ++c) {
    if (contours[c * DT_CONTOUR_STRIDE] < 0) return DT_ERR_INVALID;
  }
  const int64_t doubles = ScratchPlan(contours, contour_count, steps).doubles();
  return doubles > INT32_MAX ? DT_ERR_INVALID : static_cast<int32_t>(doubles);
}

extern "C" int32_t dt_self_intersections(const double* nodes, int32_t node_total, const int32_t* contours,
                                         int32_t contour_count, int32_t steps, double* scratch,
                                         int32_t scratch_capacity, int32_t* out_ids, double* out_xy,
                                         int32_t out_capacity, int32_t* out_truncated) {
  *out_truncated = 0;
  if (!contours_fit(contours, contour_count, node_total)) return DT_ERR_INVALID;
  if (out_capacity < 0 || out_capacity > DT_MAX_INTERSECTIONS) return DT_ERR_INVALID;
  const int32_t needed = dt_intersection_scratch(contours, contour_count, steps);
  if (needed < 0) return needed;
  if (scratch_capacity < needed) return DT_ERR_CAPACITY;

  HitTable table(out_capacity);
  Polyline polyline(scratch, ScratchPlan(contours, contour_count, steps));
  for_each_contour(nodes, contours, contour_count, [&](const Contour& contour, int32_t index) {
    if (!contour.closed || contour.count < 2 || !contour.has_valid_coordinates()) return;
    polyline.search(contour, index, steps, table);
  });
  *out_truncated = table.truncated() ? 1 : 0;
  return table.write(out_ids, out_xy);
}
