// Type 2 charstrings (CFF outlines) for OpenType fonts with PostScript outlines.
//
// Mirrors packages/compiler/src/charstring.ts operation by operation; keep both
// in step and the differential tests green.
#include "ductus/core.h"

#include "curve.hpp"
#include "numeric.hpp"

namespace ductus::core {
namespace {

constexpr int32_t kOpRlineto = 5;
constexpr int32_t kOpRrcurveto = 8;
constexpr int32_t kOpEndchar = 14;
constexpr int32_t kOpRmoveto = 21;
// Type 2 argument stack limit is 48: 24 line pairs or 8 curves per operator.
constexpr int32_t kMaxLinePairs = 24;
constexpr int32_t kMaxCurves = 8;

struct Writer {
  uint8_t* out;
  int32_t capacity;
  int32_t pos;
  bool overflow;   // ran out of output capacity
  bool clamped;    // a number exceeded the int16 range

  void byte(int32_t v) {
    if (pos >= capacity) {
      overflow = true;
      return;
    }
    out[pos++] = static_cast<uint8_t>(v & 0xff);
  }

  // Type 2 integer operand encoding.
  void number(int32_t v) {
    if (v < -32768 || v > 32767) {
      clamped = true;
      v = v < 0 ? -32768 : 32767;
    }
    if (v >= -107 && v <= 107) {
      byte(v + 139);
    } else if (v >= 108 && v <= 1131) {
      const int32_t w = v - 108;
      byte((w >> 8) + 247);
      byte(w & 0xff);
    } else if (v >= -1131 && v <= -108) {
      const int32_t w = -v - 108;
      byte((w >> 8) + 251);
      byte(w & 0xff);
    } else {
      byte(28);
      byte((v >> 8) & 0xff);
      byte(v & 0xff);
    }
  }
};

struct Bounds {
  double x_min, y_min, x_max, y_max;
  bool any;
  void include(double x, double y) {
    if (!any) {
      x_min = x_max = x;
      y_min = y_max = y;
      any = true;
      return;
    }
    if (x < x_min) x_min = x;
    if (x > x_max) x_max = x;
    if (y < y_min) y_min = y;
    if (y > y_max) y_max = y;
  }
};

bool valid_coordinates(const double* nodes, int32_t n) {
  const int32_t values = n * kNodeStride;
  for (int32_t i = 0; i < values; ++i) {
    if (!is_finite(nodes[i]) || abs(nodes[i]) > DT_MAX_COORDINATE) return false;
  }
  return true;
}

void include_cubic(Bounds& b, double x0, double y0, double x1, double y1, double x2, double y2, double x3,
                   double y3) {
  b.include(x3, y3);
  double roots[2];
  const int32_t rx = cubic_extrema(x0, x1, x2, x3, 0, 1, roots);
  for (int32_t r = 0; r < rx; ++r) {
    b.include(eval_cubic(x0, x1, x2, x3, roots[r]), eval_cubic(y0, y1, y2, y3, roots[r]));
  }
  const int32_t ry = cubic_extrema(y0, y1, y2, y3, 0, 1, roots);
  for (int32_t r = 0; r < ry; ++r) {
    b.include(eval_cubic(x0, x1, x2, x3, roots[r]), eval_cubic(y0, y1, y2, y3, roots[r]));
  }
}

}  // namespace
}  // namespace ductus::core

using namespace ductus::core;

extern "C" int32_t dt_charstring_capacity(const int32_t* contours, int32_t contour_count) {
  if (contour_count < 0) return DT_ERR_INVALID;
  int64_t total = 16;  // width, endchar, slack
  for (int32_t c = 0; c < contour_count; ++c) {
    const int32_t n = contours[c * DT_CONTOUR_STRIDE];
    if (n < 0) return DT_ERR_INVALID;
    // rmoveto (2 numbers + op) and, per node, a curve: 6 numbers of up to 3 bytes plus
    // an operator every 8 curves; lines need less.
    total += 7 + static_cast<int64_t>(n) * 19;
    if (total > 0x7fffffff) return DT_ERR_INVALID;
  }
  return static_cast<int32_t>(total);
}

extern "C" int32_t dt_build_charstring(const double* nodes, int32_t node_total, const int32_t* contours,
                                       int32_t contour_count, int32_t width, uint8_t* out,
                                       int32_t out_capacity, dt_glyph_info* info) {
  *info = dt_glyph_info{0, 0, 0, 0, 0, 0, 0, -1};
  if (node_total < 0 || contour_count < 0 || out_capacity < 0) return DT_ERR_INVALID;

  Writer w{out, out_capacity, 0, false, false};
  Bounds bounds{0, 0, 0, 0, false};
  bool width_pending = width != 0;  // defaultWidthX = nominalWidthX = 0
  int32_t cx = 0, cy = 0;           // current point (last point drawn)

  int32_t pending_op = 0;  // operator of the batch being collected (0 = none)
  int32_t pending_count = 0;

  auto flush = [&]() {
    if (pending_op != 0) w.byte(pending_op);
    pending_op = 0;
    pending_count = 0;
  };
  auto begin = [&](int32_t op, int32_t limit) {
    if (pending_op != op || pending_count >= limit) {
      flush();
      pending_op = op;
    }
    ++pending_count;
  };
  auto delta = [&](int32_t x, int32_t y) {
    w.number(x - cx);
    w.number(y - cy);
    cx = x;
    cy = y;
  };

  int32_t node_offset = 0;
  int32_t emitted = 0;
  int32_t points = 0;
  for (int32_t c = 0; c < contour_count; ++c) {
    const int32_t n = contours[c * DT_CONTOUR_STRIDE];
    const bool closed = contours[c * DT_CONTOUR_STRIDE + 1] & DT_CONTOUR_CLOSED;
    if (n < 0 || n > node_total - node_offset) return DT_ERR_INVALID;
    const double* cn = nodes + static_cast<int64_t>(node_offset) * kNodeStride;
    node_offset += n;
    if (!closed || n < 2) continue;
    if (!valid_coordinates(cn, n)) {
      info->status |= DT_GLYPH_BAD_CONTOUR_DROPPED;
      if (info->first_bad_contour < 0) info->first_bad_contour = c;
      continue;
    }

    flush();
    const int32_t sx = static_cast<int32_t>(js_round(cn[kX]));
    const int32_t sy = static_cast<int32_t>(js_round(cn[kY]));
    if (width_pending) {
      w.number(width);
      width_pending = false;
    }
    delta(sx, sy);
    w.byte(kOpRmoveto);
    bounds.include(sx, sy);
    ++emitted;
    ++points;

    for (int32_t i = 0; i < n; ++i) {
      const double* a = cn + i * kNodeStride;
      const double* b = cn + ((i + 1) % n) * kNodeStride;
      const bool last = i == n - 1;
      const int32_t degree = node_degree(a);
      const int32_t bx = static_cast<int32_t>(js_round(b[kX]));
      const int32_t by = static_cast<int32_t>(js_round(b[kY]));
      if (degree == 1) {
        // The closing line back to the start is implicit; zero-length lines are dropped.
        if (last || (bx == cx && by == cy)) continue;
        begin(kOpRlineto, kMaxLinePairs);
        delta(bx, by);
        bounds.include(bx, by);
        ++points;
        continue;
      }
      double c1x, c1y, c2x, c2y;
      if (degree == 3) {
        c1x = a[kOutX];
        c1y = a[kOutY];
        c2x = b[kInX];
        c2y = b[kInY];
      } else {
        const double qx = a[kOutX], qy = a[kOutY];
        c1x = a[kX] + (2.0 / 3.0) * (qx - a[kX]);
        c1y = a[kY] + (2.0 / 3.0) * (qy - a[kY]);
        c2x = b[kX] + (2.0 / 3.0) * (qx - b[kX]);
        c2y = b[kY] + (2.0 / 3.0) * (qy - b[kY]);
      }
      const int32_t r1x = static_cast<int32_t>(js_round(c1x));
      const int32_t r1y = static_cast<int32_t>(js_round(c1y));
      const int32_t r2x = static_cast<int32_t>(js_round(c2x));
      const int32_t r2y = static_cast<int32_t>(js_round(c2y));
      const double x0 = cx, y0 = cy;
      begin(kOpRrcurveto, kMaxCurves);
      delta(r1x, r1y);
      delta(r2x, r2y);
      delta(bx, by);
      include_cubic(bounds, x0, y0, r1x, r1y, r2x, r2y, bx, by);
      ++points;
    }
  }
  flush();
  if (width_pending) w.number(width);
  w.byte(kOpEndchar);

  if (w.overflow) return DT_ERR_CAPACITY;
  if (w.clamped) info->status |= DT_GLYPH_INT16_OVERFLOW;
  if (bounds.any) {
    info->x_min = clamp_i32(floor(bounds.x_min), -0x7fffffff, 0x7fffffff);
    info->y_min = clamp_i32(floor(bounds.y_min), -0x7fffffff, 0x7fffffff);
    info->x_max = clamp_i32(-floor(-bounds.x_max), -0x7fffffff, 0x7fffffff);
    info->y_max = clamp_i32(-floor(-bounds.y_max), -0x7fffffff, 0x7fffffff);
  }
  info->contour_count = emitted;
  info->point_count = points;
  return w.pos;
}
