// Type 2 charstrings (CFF outlines) for OpenType fonts with PostScript outlines.
//
// Mirrors packages/compiler/src/glyphs/charstring.ts operation by operation;
// keep both in step and the differential tests green.
#include "outline.hpp"

namespace ductus::core {
namespace {

enum Operator : uint8_t { kNone = 0, kRlineto = 5, kRrcurveto = 8, kEndchar = 14, kRmoveto = 21 };

// Type 2 argument stack limit is 48: 24 line pairs or 8 curves per operator.
constexpr int32_t kMaxLines = 24;
constexpr int32_t kMaxCurves = 8;

struct IntPoint {
  int32_t x;
  int32_t y;
};

IntPoint rounded(Point p) { return {round_i32(p.x), round_i32(p.y)}; }
Point exact(IntPoint p) { return {static_cast<double>(p.x), static_cast<double>(p.y)}; }

class CharstringWriter {
 public:
  CharstringWriter(uint8_t* out, int32_t capacity, int32_t width) : out_(out), capacity_(capacity), width_(width) {}

  void move_to(IntPoint p) {
    end_batch();
    write_width();
    delta_to(p);
    byte(kRmoveto);
    bounds_.include(exact(p));
  }

  void line_to(IntPoint p) {
    continue_batch(kRlineto, kMaxLines);
    delta_to(p);
    bounds_.include(exact(p));
  }

  void curve_to(IntPoint p1, IntPoint p2, IntPoint p3) {
    const Cubic curve{exact(current_), exact(p1), exact(p2), exact(p3)};
    continue_batch(kRrcurveto, kMaxCurves);
    delta_to(p1);
    delta_to(p2);
    delta_to(p3);
    bounds_.include(curve.p3);
    bounds_.include_turns(curve);
  }

  void end() {
    end_batch();
    write_width();
    byte(kEndchar);
  }

  IntPoint current() const { return current_; }
  int32_t length() const { return length_; }
  bool overflowed() const { return overflowed_; }
  bool clamped() const { return clamped_; }
  const Box& bounds() const { return bounds_; }

 private:
  void byte(int32_t v) {
    if (length_ >= capacity_) {
      overflowed_ = true;
      return;
    }
    out_[length_++] = static_cast<uint8_t>(v & 0xff);
  }

  // Type 2 integer operand encoding.
  void number(int32_t v) {
    if (v < -32768 || v > 32767) {
      clamped_ = true;
      v = v < 0 ? -32768 : 32767;
    }
    if (v >= -107 && v <= 107) {
      byte(v + 139);
    } else if (v >= 108 && v <= 1131) {
      byte(((v - 108) >> 8) + 247);
      byte(v - 108);
    } else if (v >= -1131 && v <= -108) {
      byte(((-v - 108) >> 8) + 251);
      byte(-v - 108);
    } else {
      byte(28);
      byte(v >> 8);
      byte(v);
    }
  }

  void delta_to(IntPoint p) {
    number(p.x - current_.x);
    number(p.y - current_.y);
    current_ = p;
  }

  // The width goes before the first operator, unless it is defaultWidthX = nominalWidthX = 0.
  void write_width() {
    if (width_ != 0) number(width_);
    width_ = 0;
  }

  // Operators follow their operands, so one is written once its batch is complete.
  void continue_batch(Operator op, int32_t limit) {
    if (batch_ != op || batch_size_ >= limit) end_batch();
    batch_ = op;
    ++batch_size_;
  }

  void end_batch() {
    if (batch_ != kNone) byte(batch_);
    batch_ = kNone;
    batch_size_ = 0;
  }

  uint8_t* out_;
  int32_t capacity_;
  int32_t width_;
  int32_t length_ = 0;
  bool overflowed_ = false;  // ran out of output capacity
  bool clamped_ = false;     // a number exceeded the int16 range
  IntPoint current_{0, 0};
  Box bounds_;
  Operator batch_ = kNone;
  int32_t batch_size_ = 0;
};

// Writes a closed contour and returns the number of points drawn.
int32_t write_contour(CharstringWriter& writer, const Contour& contour) {
  writer.move_to(rounded({contour.nodes[kX], contour.nodes[kY]}));
  int32_t points = 1;
  for (int32_t i = 0; i < contour.count; ++i) {
    const double* a = contour.node(i);
    const double* b = contour.next(i);
    const int32_t degree = node_degree(a);
    if (degree == 1) {
      const IntPoint to = rounded({b[kX], b[kY]});
      const IntPoint from = writer.current();
      // The closing line back to the start is implicit; zero-length lines are dropped.
      if (i == contour.count - 1 || (to.x == from.x && to.y == from.y)) continue;
      writer.line_to(to);
    } else {
      const Cubic curve = degree == 3 ? cubic_segment(a, b) : quadratic_segment(a, b).elevated();
      writer.curve_to(rounded(curve.p1), rounded(curve.p2), rounded(curve.p3));
    }
    ++points;
  }
  return points;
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
    if (total > INT32_MAX) return DT_ERR_INVALID;
  }
  return static_cast<int32_t>(total);
}

extern "C" int32_t dt_build_charstring(const double* nodes, int32_t node_total, const int32_t* contours,
                                       int32_t contour_count, int32_t width, uint8_t* out, int32_t out_capacity,
                                       dt_glyph_info* info) {
  *info = dt_glyph_info{0, 0, 0, 0, 0, 0, 0, -1};
  if (out_capacity < 0 || !contours_fit(contours, contour_count, node_total)) return DT_ERR_INVALID;

  CharstringWriter writer(out, out_capacity, width);
  for_each_contour(nodes, contours, contour_count, [&](const Contour& contour, int32_t index) {
    if (!contour.closed || contour.count < 2) return;
    if (!contour.has_valid_coordinates()) {
      info->status |= DT_GLYPH_BAD_CONTOUR_DROPPED;
      if (info->first_bad_contour < 0) info->first_bad_contour = index;
      return;
    }
    info->point_count += write_contour(writer, contour);
    ++info->contour_count;
  });
  writer.end();

  if (writer.overflowed()) return DT_ERR_CAPACITY;
  if (writer.clamped()) info->status |= DT_GLYPH_INT16_OVERFLOW;
  const Box& bounds = writer.bounds();
  if (!bounds.is_empty()) {
    info->x_min = clamp_i32(floor(bounds.x_min), -INT32_MAX, INT32_MAX);
    info->y_min = clamp_i32(floor(bounds.y_min), -INT32_MAX, INT32_MAX);
    info->x_max = clamp_i32(-floor(-bounds.x_max), -INT32_MAX, INT32_MAX);
    info->y_max = clamp_i32(-floor(-bounds.y_max), -INT32_MAX, INT32_MAX);
  }
  return writer.length();
}
