// Cubic-to-quadratic conversion and TrueType `glyf` encoding.
//
// Every expression mirrors packages/compiler/src/quadratic.ts and glyf.ts
// operation by operation, so the native and TypeScript paths produce the same
// bytes. Change both together and keep the differential tests green.
#include "ductus/core.h"

#include "numeric.hpp"

namespace ductus::core {
namespace {

constexpr int32_t kPointsPerNode = 2 * DT_MAX_SPLINE_PIECES;  // on + off per piece

struct Pt {
  double x;
  double y;
};

// One node of the quadratic contour that cubicToQuadratic() produces. Only the
// fields contourToTrueTypePoints() reads are kept.
struct QuadNode {
  double x;
  double y;
  double out_x;
  double out_y;
  int32_t degree;
};

inline Pt lerp(const Pt& a, const Pt& b, double t) {
  return {a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t};
}

// Sub-cubic on [t0, t1] by de Casteljau subdivision (quadratic.ts subCubic).
void sub_cubic(const Pt& p0, const Pt& p1, const Pt& p2, const Pt& p3, double t0, double t1,
               Pt out[4]) {
  const Pt a0 = p0;
  const Pt a1 = lerp(p0, p1, t1);
  const Pt b1 = lerp(p1, p2, t1);
  const Pt c1 = lerp(p2, p3, t1);
  const Pt a2 = lerp(a1, b1, t1);
  const Pt b2 = lerp(b1, c1, t1);
  const Pt a3 = lerp(a2, b2, t1);
  if (t0 == 0.0) {
    out[0] = a0;
    out[1] = a1;
    out[2] = a2;
    out[3] = a3;
    return;
  }
  const double u = t0 / t1;
  const Pt d0 = lerp(a0, a1, u);
  const Pt d1 = lerp(a1, a2, u);
  const Pt d2 = lerp(a2, a3, u);
  const Pt e0 = lerp(d0, d1, u);
  const Pt e1 = lerp(d1, d2, u);
  const Pt f0 = lerp(e0, e1, u);
  out[0] = f0;
  out[1] = e1;
  out[2] = d2;
  out[3] = a3;
}

// Number of equal-parameter quadratic pieces whose midpoint-matched error is
// within tolerance: the smallest n with |P3 - 3P2 + 3P1 - P0| / (12 sqrt 3) <= tol n^3,
// evaluated on squares so that no square or cube root is needed.
int32_t spline_pieces(const Pt& p0, const Pt& p1, const Pt& p2, const Pt& p3, double tol) {
  const double ex = p3.x - 3 * p2.x + 3 * p1.x - p0.x;
  const double ey = p3.y - 3 * p2.y + 3 * p1.y - p0.y;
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

// approximateCubicWithQuadratics(): off-curve controls of the spline.
int32_t approximate_cubic(const Pt& p0, const Pt& p1, const Pt& p2, const Pt& p3, double tolerance,
                          Pt off[DT_MAX_SPLINE_PIECES]) {
  const double tol = tolerance > 1e-4 ? tolerance : 1e-4;
  const int32_t n = spline_pieces(p0, p1, p2, p3, tol);
  Pt sp[4];
  for (int32_t i = 0; i < n; ++i) {
    const double t0 = static_cast<double>(i) / n;
    const double t1 = static_cast<double>(i + 1) / n;
    sub_cubic(p0, p1, p2, p3, t0, t1, sp);
    off[i].x = 0.75 * (sp[1].x + sp[2].x) - 0.25 * (sp[0].x + sp[3].x);
    off[i].y = 0.75 * (sp[1].y + sp[2].y) - 0.25 * (sp[0].y + sp[3].y);
  }
  return n;
}

// Streams the quadratic nodes of one source segment (cubicToQuadratic body).
template <typename Sink>
void emit_segment(const double* curr, const double* next, double tolerance, Sink&& sink) {
  const int32_t degree = node_degree(curr);
  if (degree == 3) {
    const Pt p0{curr[kX], curr[kY]};
    const Pt p1{curr[kOutX], curr[kOutY]};
    const Pt p2{next[kInX], next[kInY]};
    const Pt p3{next[kX], next[kY]};
    Pt off[DT_MAX_SPLINE_PIECES];
    const int32_t n = approximate_cubic(p0, p1, p2, p3, tolerance, off);
    sink(QuadNode{curr[kX], curr[kY], off[0].x, off[0].y, 2});
    for (int32_t k = 1; k < n; ++k) {
      const Pt& prev_q = off[k - 1];
      const Pt& next_q = off[k];
      sink(QuadNode{0.5 * (prev_q.x + next_q.x), 0.5 * (prev_q.y + next_q.y), next_q.x, next_q.y, 2});
    }
  } else if (degree == 2) {
    sink(QuadNode{curr[kX], curr[kY], curr[kOutX], curr[kOutY], 2});
  } else {
    sink(QuadNode{curr[kX], curr[kY], curr[kX], curr[kY], 1});
  }
}

bool valid_coordinates(const double* nodes, int32_t node_count) {
  const int32_t values = node_count * kNodeStride;
  for (int32_t i = 0; i < values; ++i) {
    const double v = nodes[i];
    if (!is_finite(v) || abs(v) > DT_MAX_COORDINATE) return false;
  }
  return true;
}

inline void put_u16(uint8_t* p, int32_t v) {
  p[0] = static_cast<uint8_t>((v >> 8) & 0xff);
  p[1] = static_cast<uint8_t>(v & 0xff);
}

// BinaryWriter.int16(): clamp to the int16 range, big-endian.
inline bool put_i16(uint8_t* p, int32_t v) {
  const int32_t c = v < -32768 ? -32768 : (v > 32767 ? 32767 : v);
  put_u16(p, c & 0xffff);
  return c == v;
}

constexpr int32_t kOnCurve = 0x01;
constexpr int32_t kXShort = 0x02;
constexpr int32_t kYShort = 0x04;
constexpr int32_t kRepeat = 0x08;
constexpr int32_t kXSame = 0x10;
constexpr int32_t kYSame = 0x20;

}  // namespace
}  // namespace ductus::core

using namespace ductus::core;

extern "C" int32_t dt_abi_version(void) { return DT_ABI_VERSION; }

extern "C" int32_t dt_truetype_capacity(int32_t node_count) {
  if (node_count < 0 || node_count > 0x7fffffff / kPointsPerNode) return DT_ERR_INVALID;
  return node_count * kPointsPerNode;
}

extern "C" int32_t dt_truetype_contour(const double* nodes, int32_t node_count, int32_t closed,
                                       double tolerance, int32_t* out, int32_t out_capacity_points) {
  if (node_count < 0 || out_capacity_points < 0) return DT_ERR_INVALID;
  if (!closed || node_count < 2) return 0;
  if (!valid_coordinates(nodes, node_count)) return DT_ERR_COORDINATE;

  // The ring loop looks back at the previous quadratic node, which for the
  // first node is the last node of the last segment.
  QuadNode prev{};
  {
    const double* last = nodes + (node_count - 1) * kNodeStride;
    emit_segment(last, nodes, tolerance, [&](const QuadNode& q) { prev = q; });
  }

  int32_t len = 0;
  bool overflow = false;
  auto push = [&](double x, double y, int32_t on) {
    if (len >= out_capacity_points) {
      overflow = true;
      return;
    }
    out[len * 3 + 0] = static_cast<int32_t>(js_round(x));
    out[len * 3 + 1] = static_cast<int32_t>(js_round(y));
    out[len * 3 + 2] = on;
    ++len;
  };

  for (int32_t i = 0; i < node_count && !overflow; ++i) {
    const double* curr = nodes + i * kNodeStride;
    const double* next = nodes + ((i + 1) % node_count) * kNodeStride;
    emit_segment(curr, next, tolerance, [&](const QuadNode& q) {
      bool implied = false;
      if (prev.degree == 2 && q.degree == 2) {
        const double mid_x = 0.5 * (prev.out_x + q.out_x);
        const double mid_y = 0.5 * (prev.out_y + q.out_y);
        implied = abs(q.x - mid_x) <= 1e-3 && abs(q.y - mid_y) <= 1e-3;
      }
      if (!implied) push(q.x, q.y, 1);
      if (q.degree == 2) push(q.out_x, q.out_y, 0);
      prev = q;
    });
  }
  if (overflow) return DT_ERR_CAPACITY;
  if (len < 2) return 0;

  // Reverse PostScript direction into TrueType direction, keeping point 0.
  for (int32_t a = 1, b = len - 1; a < b; ++a, --b) {
    for (int32_t k = 0; k < 3; ++k) swap_values(out[a * 3 + k], out[b * 3 + k]);
  }

  // Collapse consecutive identical on-curve points (zero-length lines).
  int32_t kept = 0;
  for (int32_t i = 0; i < len; ++i) {
    const int32_t x = out[i * 3], y = out[i * 3 + 1], on = out[i * 3 + 2];
    if (kept > 0) {
      const int32_t* p = out + (kept - 1) * 3;
      if (p[2] && on && p[0] == x && p[1] == y) continue;
    }
    out[kept * 3] = x;
    out[kept * 3 + 1] = y;
    out[kept * 3 + 2] = on;
    ++kept;
  }
  if (kept > 1) {
    const int32_t* first = out;
    const int32_t* last = out + (kept - 1) * 3;
    if (first[2] && last[2] && first[0] == last[0] && first[1] == last[1]) --kept;
  }
  return kept >= 2 ? kept : 0;
}

extern "C" int32_t dt_glyph_scratch_capacity(const int32_t* contours, int32_t contour_count) {
  if (contour_count < 0) return DT_ERR_INVALID;
  int64_t total = 0;
  for (int32_t c = 0; c < contour_count; ++c) {
    const int32_t cap = dt_truetype_capacity(contours[c * DT_CONTOUR_STRIDE]);
    if (cap < 0) return DT_ERR_INVALID;
    // ring length prefix + (x, y, on) triples + one flag slot per point
    total += 1 + static_cast<int64_t>(cap) * 4;
    if (total > 0x7fffffff) return DT_ERR_INVALID;
  }
  return static_cast<int32_t>(total);
}

extern "C" int32_t dt_glyph_byte_capacity(int32_t total_points, int32_t contour_count) {
  if (total_points < 0 || contour_count < 0) return DT_ERR_INVALID;
  const int64_t bytes = 10 + 2 * static_cast<int64_t>(contour_count) + 2 +
                        5 * static_cast<int64_t>(total_points) + 3;
  return bytes > 0x7fffffff ? DT_ERR_INVALID : static_cast<int32_t>(bytes);
}

extern "C" int32_t dt_build_simple_glyph(const double* nodes, int32_t node_total,
                                         const int32_t* contours, int32_t contour_count,
                                         double tolerance, uint8_t* out, int32_t out_capacity,
                                         int32_t* scratch, int32_t scratch_capacity,
                                         dt_glyph_info* info) {
  *info = dt_glyph_info{0, 0, 0, 0, 0, 0, 0, -1};
  if (node_total < 0 || contour_count < 0 || out_capacity < 0 || scratch_capacity < 0) {
    return DT_ERR_INVALID;
  }

  // Pass 1: TrueType rings, stored in scratch as [length, x, y, on, ...].
  int32_t used = 0;
  int32_t node_offset = 0;
  int32_t ring_count = 0;
  int64_t point_count = 0;
  for (int32_t c = 0; c < contour_count; ++c) {
    const int32_t count = contours[c * DT_CONTOUR_STRIDE];
    const int32_t closed = contours[c * DT_CONTOUR_STRIDE + 1] & DT_CONTOUR_CLOSED;
    if (count < 0 || count > node_total - node_offset) return DT_ERR_INVALID;
    const int32_t available = (scratch_capacity - used - 1) / 3;
    if (available < 0) return DT_ERR_CAPACITY;
    const int32_t n = dt_truetype_contour(nodes + node_offset * kNodeStride, count, closed, tolerance,
                                          scratch + used + 1, available);
    node_offset += count;
    if (n == DT_ERR_COORDINATE) {
      info->status |= DT_GLYPH_BAD_CONTOUR_DROPPED;
      if (info->first_bad_contour < 0) info->first_bad_contour = c;
      continue;
    }
    if (n < 0) return n;
    if (n < 2) continue;
    scratch[used] = n;
    used += 1 + n * 3;
    ++ring_count;
    point_count += n;
  }

  if (ring_count == 0) return 0;
  if (point_count > DT_MAX_GLYPH_POINTS || ring_count > DT_MAX_GLYPH_CONTOURS) {
    info->status |= DT_GLYPH_LIMIT_EXCEEDED;
    return 0;
  }
  const int32_t total_points = static_cast<int32_t>(point_count);
  const int32_t needed = dt_glyph_byte_capacity(total_points, ring_count);
  if (needed < 0 || needed > out_capacity) return DT_ERR_CAPACITY;
  if (scratch_capacity - used < total_points) return DT_ERR_CAPACITY;
  int32_t* flags = scratch + used;

  // Bounding box of the integer points.
  int32_t x_min = 0x7fffffff, y_min = 0x7fffffff, x_max = -0x7fffffff - 1, y_max = -0x7fffffff - 1;
  for (int32_t r = 0, at = 0; r < ring_count; ++r) {
    const int32_t n = scratch[at];
    const int32_t* p = scratch + at + 1;
    for (int32_t i = 0; i < n; ++i) {
      const int32_t x = p[i * 3], y = p[i * 3 + 1];
      if (x < x_min) x_min = x;
      if (y < y_min) y_min = y;
      if (x > x_max) x_max = x;
      if (y > y_max) y_max = y;
    }
    at += 1 + n * 3;
  }
  info->x_min = x_min;
  info->y_min = y_min;
  info->x_max = x_max;
  info->y_max = y_max;
  info->point_count = total_points;
  info->contour_count = ring_count;

  bool exact = true;
  int32_t pos = 0;
  exact &= put_i16(out + pos, ring_count);
  exact &= put_i16(out + pos + 2, x_min);
  exact &= put_i16(out + pos + 4, y_min);
  exact &= put_i16(out + pos + 6, x_max);
  exact &= put_i16(out + pos + 8, y_max);
  pos += 10;

  int32_t end_pt = 0;
  for (int32_t r = 0, at = 0; r < ring_count; ++r) {
    const int32_t n = scratch[at];
    end_pt += n;
    put_u16(out + pos, (end_pt - 1) & 0xffff);
    pos += 2;
    at += 1 + n * 3;
  }
  put_u16(out + pos, 0);  // instructionLength
  pos += 2;

  // Pass 2: flags.
  {
    int32_t prev_x = 0, prev_y = 0, k = 0;
    for (int32_t r = 0, at = 0; r < ring_count; ++r) {
      const int32_t n = scratch[at];
      const int32_t* p = scratch + at + 1;
      for (int32_t i = 0; i < n; ++i, ++k) {
        const int32_t x = p[i * 3], y = p[i * 3 + 1];
        const int32_t dx = x - prev_x, dy = y - prev_y;
        prev_x = x;
        prev_y = y;
        int32_t f = p[i * 3 + 2] ? kOnCurve : 0;
        if (dx == 0) {
          f |= kXSame;
        } else if (dx >= -255 && dx <= 255) {
          f |= kXShort;
          if (dx > 0) f |= kXSame;
        }
        if (dy == 0) {
          f |= kYSame;
        } else if (dy >= -255 && dy <= 255) {
          f |= kYShort;
          if (dy > 0) f |= kYSame;
        }
        flags[k] = f;
      }
      at += 1 + n * 3;
    }
  }
  for (int32_t i = 0; i < total_points;) {
    const int32_t f = flags[i];
    int32_t run = 1;
    while (i + run < total_points && flags[i + run] == f && run < 256) ++run;
    if (run > 2) {
      out[pos++] = static_cast<uint8_t>(f | kRepeat);
      out[pos++] = static_cast<uint8_t>(run - 1);
      i += run;
    } else {
      out[pos++] = static_cast<uint8_t>(f);
      i += 1;
    }
  }

  // Pass 3 and 4: x then y deltas.
  for (int32_t axis = 0; axis < 2; ++axis) {
    int32_t prev = 0;
    for (int32_t r = 0, at = 0; r < ring_count; ++r) {
      const int32_t n = scratch[at];
      const int32_t* p = scratch + at + 1;
      for (int32_t i = 0; i < n; ++i) {
        const int32_t v = p[i * 3 + axis];
        const int32_t d = v - prev;
        prev = v;
        if (d == 0) continue;
        if (d >= -255 && d <= 255) {
          out[pos++] = static_cast<uint8_t>(d > 0 ? d : -d);
        } else {
          exact &= put_i16(out + pos, d);
          pos += 2;
        }
      }
      at += 1 + n * 3;
    }
  }

  while (pos & 3) out[pos++] = 0;
  if (!exact) info->status |= DT_GLYPH_INT16_OVERFLOW;
  return pos;
}
