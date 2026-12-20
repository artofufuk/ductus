// Bezier evaluation and extrema shared by the kernels. Mirrors
// packages/font-engine/src/outline.ts (evalCubic1D, cubicExtrema1D, ...).
#pragma once

#include "numeric.hpp"

namespace ductus::core {

inline constexpr double kCurveEps = 1e-9;

inline double eval_cubic(double p0, double p1, double p2, double p3, double t) {
  const double mt = 1 - t;
  return mt * mt * mt * p0 + 3 * mt * mt * t * p1 + 3 * mt * t * t * p2 + t * t * t * p3;
}

inline double eval_quad(double p0, double p1, double p2, double t) {
  const double mt = 1 - t;
  return mt * mt * p0 + 2 * mt * t * p1 + t * t * p2;
}

// Interior roots of the derivative of a 1D cubic in (min_t, max_t); <= 2.
inline int32_t cubic_extrema(double p0, double p1, double p2, double p3, double min_t, double max_t,
                             double roots[2]) {
  const double a = -p0 + 3 * p1 - 3 * p2 + p3;
  const double b = p0 - 2 * p1 + p2;
  const double c = p1 - p0;
  int32_t count = 0;
  if (abs(a) < kCurveEps) {
    if (abs(b) > kCurveEps) {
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

// Interior root of the derivative of a 1D quadratic in (min_t, max_t); <= 1.
inline int32_t quad_extrema(double p0, double p1, double p2, double min_t, double max_t, double roots[1]) {
  const double denom = p0 - 2 * p1 + p2;
  if (abs(denom) < kCurveEps) return 0;
  const double t = (p0 - p1) / denom;
  if (t > min_t && t < max_t) {
    roots[0] = t;
    return 1;
  }
  return 0;
}

}  // namespace ductus::core
