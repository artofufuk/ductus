#pragma once

#include <cstdint>
#include <vector>

namespace glyphometry_studio {

struct Point2D {
  double x = 0.0;
  double y = 0.0;
};

/**
 * Binary-compatible layout with glyphometry's C11 `gm_anchor_t`:
 *   anchor, incoming handle, outgoing handle, segment degree (1=line, 2=quad, 3=cubic).
 */
struct AnchorNode {
  Point2D anchor;
  Point2D incoming;
  Point2D outgoing;
  std::uint8_t degree = 3;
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
std::vector<AnchorNode> normalize_illustrator_contour(
    const std::vector<AnchorNode>& ai_points,
    const TransformFrame& frame);

/**
 * Computes signed shoelace area on polygonized anchors.
 * Positive => counter-clockwise (hole in PostScript/OTF),
 * Negative => clockwise (exterior in PostScript/OTF).
 */
double signed_contour_area(const std::vector<AnchorNode>& contour);

} // namespace glyphometry_studio
