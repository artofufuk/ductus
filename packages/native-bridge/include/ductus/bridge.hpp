#pragma once

#include <cstdint>
#include <vector>

namespace ductus {

struct Point2D {
  double x = 0.0;
  double y = 0.0;
};

/**
 * An on-curve point with its handles, laid out like glyphometry's
 * `gm_anchor_t`. The degree is that of the segment to the next point: 1 for a
 * line, 2 for a quadratic curve, 3 for a cubic one.
 */
struct AnchorNode {
  Point2D anchor;
  Point2D incoming;
  Point2D outgoing;
  std::uint32_t degree = 3;
};

struct TransformFrame {
  Point2D origin{0.0, 0.0};
  double units_per_point = 1.0;
  bool y_down = false;
};

/**
 * Converts Adobe Illustrator document-space cubic anchor points into
 * normalized UPM glyph-frame anchors (x right, y up).
 */
std::vector<AnchorNode> normalize_illustrator_contour(const std::vector<AnchorNode>& ai_points,
                                                      const TransformFrame& frame);

/**
 * Computes signed shoelace area on polygonized anchors.
 * Positive => counter-clockwise (outer contour in PostScript/OTF),
 * Negative => clockwise (counter in PostScript/OTF).
 */
double signed_contour_area(const std::vector<AnchorNode>& contour);

}  // namespace ductus
