// Tests for the conversion from Illustrator's coordinates to font units.
#include "ductus/bridge.hpp"

#include <cmath>
#include <cstdio>
#include <vector>

#ifdef DUCTUS_HAS_GLYPHOMETRY
#include <glyphometry/anchors.h>

#include <cstddef>
#include <type_traits>

static_assert(sizeof(ductus::AnchorNode) == sizeof(gm_anchor_t));
static_assert(offsetof(ductus::AnchorNode, incoming) == offsetof(gm_anchor_t, incoming));
static_assert(offsetof(ductus::AnchorNode, outgoing) == offsetof(gm_anchor_t, outgoing));
static_assert(offsetof(ductus::AnchorNode, degree) == offsetof(gm_anchor_t, degree));
static_assert(std::is_same_v<decltype(ductus::AnchorNode::degree), decltype(gm_anchor_t::degree)>);
#endif

namespace {

int failures = 0;

#define CHECK(cond)                                                                 \
  do {                                                                              \
    if (!(cond)) {                                                                  \
      ++failures;                                                                   \
      std::fprintf(stderr, "%s:%d: CHECK failed: %s\n", __FILE__, __LINE__, #cond); \
    }                                                                               \
  } while (0)

bool near(const ductus::Point2D& point, double x, double y) {
  return std::abs(point.x - x) < 1e-9 && std::abs(point.y - y) < 1e-9;
}

ductus::AnchorNode corner(double x, double y) { return {{x, y}, {x, y}, {x, y}, 3}; }

void square_becomes_lines_in_font_units() {
  const std::vector<ductus::AnchorNode> square{corner(100, 50), corner(110, 50), corner(110, 60), corner(100, 60)};
  const auto contour = ductus::normalize_illustrator_contour(square, {{100, 50}, 10.0, false});
  CHECK(contour.size() == 4);
  CHECK(near(contour[0].anchor, 0, 0));
  CHECK(near(contour[2].anchor, 100, 100));
  for (const auto& node : contour) CHECK(node.degree == 1);
  CHECK(std::abs(ductus::signed_contour_area(contour) - 10000.0) < 1e-6);
}

void downward_axis_is_turned_up() {
  const std::vector<ductus::AnchorNode> square{corner(0, 0), corner(10, 0), corner(10, 10), corner(0, 10)};
  const auto contour = ductus::normalize_illustrator_contour(square, {{0, 0}, 1.0, true});
  CHECK(near(contour[2].anchor, 10, -10));
  CHECK(ductus::signed_contour_area(contour) < 0);
}

void segment_with_a_handle_is_cubic() {
  std::vector<ductus::AnchorNode> shape{corner(0, 0), corner(10, 0), corner(10, 10)};
  shape[0].outgoing = {5, -5};
  shape[2].incoming = {12, 5};
  const auto contour = ductus::normalize_illustrator_contour(shape, {});
  CHECK(contour[0].degree == 3);
  CHECK(contour[1].degree == 3);
  CHECK(contour[2].degree == 1);
}

void too_few_points_have_no_area() {
  CHECK(ductus::normalize_illustrator_contour({}, {}).empty());
  CHECK(ductus::signed_contour_area({corner(0, 0), corner(5, 5)}) == 0.0);
}

}  // namespace

int main() {
  square_becomes_lines_in_font_units();
  downward_axis_is_turned_up();
  segment_with_a_handle_is_cubic();
  too_few_points_have_no_area();
  if (failures == 0) std::puts("bridge tests passed");
  return failures == 0 ? 0 : 1;
}
