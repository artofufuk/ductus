#include "ductus/bridge.hpp"

#include <cmath>

namespace ductus {

namespace {

Point2D to_upm(const Point2D& pt, const TransformFrame& frame) {
  const double dx = (pt.x - frame.origin.x) * frame.units_per_point;
  const double dy_raw = (pt.y - frame.origin.y) * frame.units_per_point;
  const double dy = frame.y_down ? -dy_raw : dy_raw;
  return {dx, dy};
}

bool nearly_equal(const Point2D& a, const Point2D& b, double eps = 1e-6) {
  return std::abs(a.x - b.x) <= eps && std::abs(a.y - b.y) <= eps;
}

}  // namespace

std::vector<AnchorNode> normalize_illustrator_contour(const std::vector<AnchorNode>& ai_points,
                                                      const TransformFrame& frame) {
  std::vector<AnchorNode> out;
  out.reserve(ai_points.size());

  for (const auto& pt : ai_points) {
    AnchorNode node;
    node.anchor = to_upm(pt.anchor, frame);
    node.incoming = to_upm(pt.incoming, frame);
    node.outgoing = to_upm(pt.outgoing, frame);
    node.degree = pt.degree;
    out.push_back(node);
  }

  const std::size_t n = out.size();
  for (std::size_t i = 0; i < n; ++i) {
    const auto& curr = out[i];
    const auto& next = out[(i + 1) % n];
    if (nearly_equal(curr.outgoing, curr.anchor) && nearly_equal(next.incoming, next.anchor)) {
      out[i].degree = 1;
    } else {
      out[i].degree = 3;
    }
  }

  return out;
}

double signed_contour_area(const std::vector<AnchorNode>& contour) {
  const std::size_t n = contour.size();
  if (n < 3) return 0.0;
  double sum = 0.0;
  for (std::size_t i = 0; i < n; ++i) {
    const auto& a = contour[i].anchor;
    const auto& b = contour[(i + 1) % n].anchor;
    sum += (a.x * b.y - b.x * a.y);
  }
  return 0.5 * sum;
}

}  // namespace ductus
