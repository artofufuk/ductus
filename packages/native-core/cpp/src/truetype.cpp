// Cubic-to-quadratic conversion and TrueType `glyf` encoding.
//
// Every expression mirrors packages/compiler/src/glyphs/quadratic.ts and
// simple.ts operation by operation, so the native and TypeScript paths produce
// the same bytes. Change both together and keep the differential tests green.
#include "outline.hpp"

namespace ductus::core {
namespace {

constexpr int32_t kPointsPerNode = 2 * DT_MAX_SPLINE_PIECES;  // on + off per piece

// One node of the quadratic contour that cubicToQuadratic() produces. Only the
// fields contourToTrueTypePoints() reads are kept.
struct QuadNode {
  Point on;
  Point out;
  int32_t degree;
};

Point lerp(Point a, Point b, double t) { return {a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t}; }

Point midpoint(Point a, Point b) { return {0.5 * (a.x + b.x), 0.5 * (a.y + b.y)}; }

// The part of `c` from t0 to t1, by de Casteljau subdivision (quadratic.ts subCubic).
Cubic part_of(const Cubic& c, double t0, double t1) {
  const Point a1 = lerp(c.p0, c.p1, t1);
  const Point b1 = lerp(c.p1, c.p2, t1);
  const Point c1 = lerp(c.p2, c.p3, t1);
  const Point a2 = lerp(a1, b1, t1);
  const Point b2 = lerp(b1, c1, t1);
  const Point a3 = lerp(a2, b2, t1);
  if (t0 == 0.0) return {c.p0, a1, a2, a3};
  const double u = t0 / t1;
  const Point d0 = lerp(c.p0, a1, u);
  const Point d1 = lerp(a1, a2, u);
  const Point d2 = lerp(a2, a3, u);
  const Point e0 = lerp(d0, d1, u);
  const Point e1 = lerp(d1, d2, u);
  return {lerp(e0, e1, u), e1, d2, a3};
}

// Number of equal-parameter quadratic pieces whose midpoint-matched error is
// within tolerance: the smallest n with |P3 - 3P2 + 3P1 - P0| / (12 sqrt 3) <= tol n^3,
// evaluated on squares so that no square or cube root is needed.
int32_t spline_pieces(const Cubic& c, double tol) {
  const double ex = c.p3.x - 3 * c.p2.x + 3 * c.p1.x - c.p0.x;
  const double ey = c.p3.y - 3 * c.p2.y + 3 * c.p1.y - c.p0.y;
  const double e2 = ex * ex + ey * ey;
  const double limit = 432 * tol * tol;
  int32_t n = 1;
  while (n < DT_MAX_SPLINE_PIECES) {
    const double n3 = static_cast<double>(n) * n * n;
    if (e2 <= limit * n3 * n3) break;
    ++n;
  }
  return n;
}

// approximateCubicWithQuadratics(): off-curve controls of the spline. Returns how many there are.
int32_t approximate_cubic(const Cubic& cubic, double tolerance, Point off[DT_MAX_SPLINE_PIECES]) {
  const int32_t n = spline_pieces(cubic, tolerance > 1e-4 ? tolerance : 1e-4);
  for (int32_t i = 0; i < n; ++i) {
    const Cubic piece = part_of(cubic, static_cast<double>(i) / n, static_cast<double>(i + 1) / n);
    off[i].x = 0.75 * (piece.p1.x + piece.p2.x) - 0.25 * (piece.p0.x + piece.p3.x);
    off[i].y = 0.75 * (piece.p1.y + piece.p2.y) - 0.25 * (piece.p0.y + piece.p3.y);
  }
  return n;
}

// Streams the quadratic nodes of the segment from `a` to `b` (cubicToQuadratic body).
template <typename Sink>
void emit_segment(const double* a, const double* b, double tolerance, Sink&& sink) {
  const Point start{a[kX], a[kY]};
  switch (node_degree(a)) {
    case 3: {
      Point off[DT_MAX_SPLINE_PIECES];
      const int32_t n = approximate_cubic(cubic_segment(a, b), tolerance, off);
      sink(QuadNode{start, off[0], 2});
      for (int32_t k = 1; k < n; ++k) sink(QuadNode{midpoint(off[k - 1], off[k]), off[k], 2});
      return;
    }
    case 2:
      sink(QuadNode{start, {a[kOutX], a[kOutY]}, 2});
      return;
    default:
      sink(QuadNode{start, start, 1});
  }
}

// TrueType leaves out an on-curve point halfway between two off-curve ones.
bool is_implied(const QuadNode& previous, const QuadNode& node) {
  if (previous.degree != 2 || node.degree != 2) return false;
  const Point middle = midpoint(previous.out, node.out);
  return abs(node.on.x - middle.x) <= 1e-3 && abs(node.on.y - middle.y) <= 1e-3;
}

// Points of one TrueType contour as (x, y, on curve) triples in the caller's memory.
class Ring {
 public:
  Ring(int32_t* out, int32_t capacity) : points_(out), capacity_(capacity) {}

  int32_t length() const { return length_; }
  bool overflowed() const { return overflowed_; }

  void push(Point p, bool on_curve) {
    if (length_ >= capacity_) {
      overflowed_ = true;
      return;
    }
    int32_t* point = at(length_++);
    point[0] = round_i32(p.x);
    point[1] = round_i32(p.y);
    point[2] = on_curve ? 1 : 0;
  }

  // Turns PostScript direction into TrueType direction, keeping point 0.
  void reverse() {
    for (int32_t a = 1, b = length_ - 1; a < b; ++a, --b) {
      for (int32_t k = 0; k < 3; ++k) swap_values(at(a)[k], at(b)[k]);
    }
  }

  // Drops on-curve points equal to the one before them (zero-length lines), around the end too.
  void collapse() {
    int32_t kept = 0;
    for (int32_t i = 0; i < length_; ++i) {
      if (kept > 0 && is_repeated(at(kept - 1), at(i))) continue;
      for (int32_t k = 0; k < 3; ++k) at(kept)[k] = at(i)[k];
      ++kept;
    }
    if (kept > 1 && is_repeated(at(kept - 1), at(0))) --kept;
    length_ = kept;
  }

 private:
  int32_t* at(int32_t i) const { return points_ + static_cast<ptrdiff_t>(i) * 3; }

  static bool is_repeated(const int32_t* a, const int32_t* b) {
    return a[2] != 0 && b[2] != 0 && a[0] == b[0] && a[1] == b[1];
  }

  int32_t* points_;
  int32_t capacity_;
  int32_t length_ = 0;
  bool overflowed_ = false;
};

// dt_truetype_contour() on a contour of the outline.
int32_t truetype_ring(const Contour& contour, double tolerance, int32_t* out, int32_t capacity) {
  if (!contour.closed || contour.count < 2) return 0;
  if (!contour.has_valid_coordinates()) return DT_ERR_COORDINATE;

  // What comes before the first node is the last node of the last segment.
  QuadNode previous{};
  emit_segment(contour.node(contour.count - 1), contour.nodes, tolerance,
               [&](const QuadNode& node) { previous = node; });

  Ring ring(out, capacity);
  for (int32_t i = 0; i < contour.count && !ring.overflowed(); ++i) {
    emit_segment(contour.node(i), contour.next(i), tolerance, [&](const QuadNode& node) {
      if (!is_implied(previous, node)) ring.push(node.on, true);
      if (node.degree == 2) ring.push(node.out, false);
      previous = node;
    });
  }
  if (ring.overflowed()) return DT_ERR_CAPACITY;
  if (ring.length() < 2) return 0;
  ring.reverse();
  ring.collapse();
  return ring.length() >= 2 ? ring.length() : 0;
}

// The contours of one glyph in the caller's scratch memory: for each its
// number of points, and then their (x, y, on curve) triples.
class Rings {
 public:
  Rings(int32_t* scratch, int32_t capacity) : scratch_(scratch), capacity_(capacity) {}

  int32_t count() const { return count_; }
  int64_t point_count() const { return points_; }
  // The memory after the rings.
  int32_t* rest() const { return scratch_ + used_; }
  int32_t rest_capacity() const { return capacity_ - used_; }

  // Adds a contour, unless it has fewer than two points. Returns that number or a negative error.
  int32_t add(const Contour& contour, double tolerance) {
    const int32_t available = rest_capacity() < 1 ? -1 : (rest_capacity() - 1) / 3;
    if (available < 0) return DT_ERR_CAPACITY;
    const int32_t length = truetype_ring(contour, tolerance, rest() + 1, available);
    if (length < 2) return length;
    *rest() = length;
    used_ += 1 + length * 3;
    points_ += length;
    ++count_;
    return length;
  }

  // Calls body(length) for every ring.
  template <typename Body>
  void for_each_ring(Body&& body) const {
    const int32_t* ring = scratch_;
    for (int32_t r = 0; r < count_; ++r, ring += 1 + *ring * 3) body(*ring);
  }

  // Calls body(point) for every (x, y, on curve) triple.
  template <typename Body>
  void for_each_point(Body&& body) const {
    const int32_t* ring = scratch_;
    for (int32_t r = 0; r < count_; ++r) {
      const int32_t* const end = ring + 1 + static_cast<ptrdiff_t>(*ring) * 3;
      for (const int32_t* point = ring + 1; point != end; point += 3) body(point);
      ring = end;
    }
  }

 private:
  int32_t* scratch_;
  int32_t capacity_;
  int32_t used_ = 0;
  int32_t count_ = 0;
  int64_t points_ = 0;
};

// Big-endian output; the caller has checked that it fits.
class ByteWriter {
 public:
  explicit ByteWriter(uint8_t* out) : out_(out) {}

  int32_t length() const { return length_; }
  // Whether every int16() was within range.
  bool exact() const { return exact_; }

  void byte(int32_t v) { out_[length_++] = static_cast<uint8_t>(v & 0xff); }

  void uint16(int32_t v) {
    byte(v >> 8);
    byte(v);
  }

  // Clamped to the int16 range, as BinaryWriter.int16() is.
  void int16(int32_t v) {
    const int32_t clamped = clamp(v, INT16_MIN, INT16_MAX);
    if (clamped != v) exact_ = false;
    uint16(clamped);
  }

  void pad() {
    while ((length_ & 3) != 0) byte(0);
  }

 private:
  uint8_t* out_;
  int32_t length_ = 0;
  bool exact_ = true;
};

enum Flag : uint8_t {
  kOnCurve = 0x01,
  kXShort = 0x02,
  kYShort = 0x04,
  kRepeat = 0x08,
  // On a short delta: it is positive. Otherwise: it is 0 and left out.
  kXSameOrPositive = 0x10,
  kYSameOrPositive = 0x20,
};

bool is_short(int32_t delta) { return delta >= -255 && delta <= 255; }

int32_t delta_flags(int32_t delta, int32_t is_short_flag, int32_t same_or_positive) {
  if (delta == 0) return same_or_positive;
  if (!is_short(delta)) return 0;
  return delta > 0 ? is_short_flag | same_or_positive : is_short_flag;
}

// `flags` is scratch memory for one int32 per point.
void write_flags(ByteWriter& writer, const Rings& rings, int32_t* flags) {
  int32_t x = 0;
  int32_t y = 0;
  int32_t count = 0;
  rings.for_each_point([&](const int32_t* point) {
    flags[count++] = (point[2] != 0 ? kOnCurve : 0) | delta_flags(point[0] - x, kXShort, kXSameOrPositive) |
                     delta_flags(point[1] - y, kYShort, kYSameOrPositive);
    x = point[0];
    y = point[1];
  });
  for (int32_t i = 0; i < count;) {
    int32_t run = 1;
    while (i + run < count && flags[i + run] == flags[i] && run < 256) ++run;
    if (run > 2) {
      writer.byte(flags[i] | kRepeat);
      writer.byte(run - 1);
      i += run;
    } else {
      writer.byte(flags[i]);
      ++i;
    }
  }
}

// The deltas along one axis: 0 for x, 1 for y.
void write_deltas(ByteWriter& writer, const Rings& rings, int32_t axis) {
  int32_t previous = 0;
  rings.for_each_point([&](const int32_t* point) {
    const int32_t delta = point[axis] - previous;
    previous = point[axis];
    if (delta == 0) return;
    if (is_short(delta)) {
      writer.byte(delta > 0 ? delta : -delta);
    } else {
      writer.int16(delta);
    }
  });
}

void find_bounds(const Rings& rings, dt_glyph_info& info) {
  info.x_min = info.y_min = INT32_MAX;
  info.x_max = info.y_max = INT32_MIN;
  rings.for_each_point([&](const int32_t* point) {
    if (point[0] < info.x_min) info.x_min = point[0];
    if (point[1] < info.y_min) info.y_min = point[1];
    if (point[0] > info.x_max) info.x_max = point[0];
    if (point[1] > info.y_max) info.y_max = point[1];
  });
}

}  // namespace
}  // namespace ductus::core

using namespace ductus::core;

extern "C" int32_t dt_abi_version(void) { return DT_ABI_VERSION; }

extern "C" int32_t dt_truetype_capacity(int32_t node_count) {
  if (node_count < 0 || node_count > INT32_MAX / kPointsPerNode) return DT_ERR_INVALID;
  return node_count * kPointsPerNode;
}

extern "C" int32_t dt_truetype_contour(const double* nodes, int32_t node_count, int32_t closed, double tolerance,
                                       int32_t* out, int32_t out_capacity_points) {
  if (node_count < 0 || out_capacity_points < 0) return DT_ERR_INVALID;
  return truetype_ring(Contour{nodes, node_count, closed != 0}, tolerance, out, out_capacity_points);
}

extern "C" int32_t dt_glyph_scratch_capacity(const int32_t* contours, int32_t contour_count) {
  if (contour_count < 0) return DT_ERR_INVALID;
  int64_t total = 0;
  for (int32_t c = 0; c < contour_count; ++c) {
    const int32_t points = dt_truetype_capacity(contours[c * DT_CONTOUR_STRIDE]);
    if (points < 0) return DT_ERR_INVALID;
    // Number of points, (x, y, on) triples and one flag per point.
    total += 1 + static_cast<int64_t>(points) * 4;
    if (total > INT32_MAX) return DT_ERR_INVALID;
  }
  return static_cast<int32_t>(total);
}

extern "C" int32_t dt_glyph_byte_capacity(int32_t total_points, int32_t contour_count) {
  if (total_points < 0 || contour_count < 0) return DT_ERR_INVALID;
  const int64_t bytes = 10 + 2 * static_cast<int64_t>(contour_count) + 2 + 5 * static_cast<int64_t>(total_points) + 3;
  return bytes > INT32_MAX ? DT_ERR_INVALID : static_cast<int32_t>(bytes);
}

extern "C" int32_t dt_build_simple_glyph(const double* nodes, int32_t node_total, const int32_t* contours,
                                         int32_t contour_count, double tolerance, uint8_t* out, int32_t out_capacity,
                                         int32_t* scratch, int32_t scratch_capacity, dt_glyph_info* info) {
  *info = dt_glyph_info{0, 0, 0, 0, 0, 0, 0, -1};
  if (out_capacity < 0 || scratch_capacity < 0 || !contours_fit(contours, contour_count, node_total)) {
    return DT_ERR_INVALID;
  }

  Rings rings(scratch, scratch_capacity);
  bool out_of_memory = false;
  for_each_contour(nodes, contours, contour_count, [&](const Contour& contour, int32_t index) {
    const int32_t added = rings.add(contour, tolerance);
    if (added == DT_ERR_CAPACITY) out_of_memory = true;
    if (added != DT_ERR_COORDINATE) return;
    info->status |= DT_GLYPH_BAD_CONTOUR_DROPPED;
    if (info->first_bad_contour < 0) info->first_bad_contour = index;
  });
  if (out_of_memory) return DT_ERR_CAPACITY;
  if (rings.count() == 0) return 0;
  if (rings.point_count() > DT_MAX_GLYPH_POINTS || rings.count() > DT_MAX_GLYPH_CONTOURS) {
    info->status |= DT_GLYPH_LIMIT_EXCEEDED;
    return 0;
  }
  info->point_count = static_cast<int32_t>(rings.point_count());
  info->contour_count = rings.count();
  const int32_t needed = dt_glyph_byte_capacity(info->point_count, info->contour_count);
  if (needed < 0 || needed > out_capacity || rings.rest_capacity() < info->point_count) return DT_ERR_CAPACITY;
  find_bounds(rings, *info);

  ByteWriter writer(out);
  writer.int16(info->contour_count);
  writer.int16(info->x_min);
  writer.int16(info->y_min);
  writer.int16(info->x_max);
  writer.int16(info->y_max);
  int32_t last_point = -1;
  rings.for_each_ring([&](int32_t length) { writer.uint16(last_point += length); });
  writer.uint16(0);  // instructionLength
  write_flags(writer, rings, rings.rest());
  write_deltas(writer, rings, 0);
  write_deltas(writer, rings, 1);
  writer.pad();
  if (!writer.exact()) info->status |= DT_GLYPH_INT16_OVERFLOW;
  return writer.length();
}
