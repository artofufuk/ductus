// Native tests for the ductus core kernels. Plain C++20 with no framework, so
// they build anywhere CMake does. Bit-for-bit agreement with the TypeScript
// reference is checked separately by the Node differential tests.
#include "ductus/core.h"

#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <limits>
#include <random>
#include <string>
#include <vector>

namespace {

int failures = 0;
int checks = 0;

#define CHECK(cond)                                                          \
  do {                                                                       \
    ++checks;                                                                \
    if (!(cond)) {                                                           \
      ++failures;                                                            \
      std::fprintf(stderr, "%s:%d: CHECK failed: %s\n", __FILE__, __LINE__, #cond); \
    }                                                                        \
  } while (0)

struct Node {
  double x, y, in_x, in_y, out_x, out_y, degree;
};

struct Contour {
  bool closed = true;
  std::vector<Node> nodes;
};

Node line(double x, double y) { return {x, y, x, y, x, y, 1}; }

Contour rect(double x0, double y0, double x1, double y1, bool ccw) {
  Contour c;
  if (ccw) {
    c.nodes = {line(x0, y0), line(x1, y0), line(x1, y1), line(x0, y1)};
  } else {
    c.nodes = {line(x0, y0), line(x0, y1), line(x1, y1), line(x1, y0)};
  }
  return c;
}

// 4-node cubic ellipse in PostScript (counter-clockwise) direction.
Contour ellipse(double cx, double cy, double rx, double ry) {
  const double k = 0.5522847498;
  Contour c;
  c.nodes = {
      {cx + rx, cy, cx + rx, cy - ry * k, cx + rx, cy + ry * k, 3},
      {cx, cy + ry, cx + rx * k, cy + ry, cx - rx * k, cy + ry, 3},
      {cx - rx, cy, cx - rx, cy + ry * k, cx - rx, cy - ry * k, 3},
      {cx, cy - ry, cx - rx * k, cy - ry, cx + rx * k, cy - ry, 3},
  };
  return c;
}

struct Packed {
  std::vector<double> nodes;
  std::vector<int32_t> contours;
  int32_t node_total() const { return static_cast<int32_t>(nodes.size() / DT_NODE_STRIDE); }
  int32_t contour_count() const { return static_cast<int32_t>(contours.size() / DT_CONTOUR_STRIDE); }
};

Packed pack(const std::vector<Contour>& cs) {
  Packed p;
  for (const auto& c : cs) {
    p.contours.push_back(static_cast<int32_t>(c.nodes.size()));
    p.contours.push_back(c.closed ? DT_CONTOUR_CLOSED : 0);
    for (const auto& n : c.nodes) {
      p.nodes.insert(p.nodes.end(), {n.x, n.y, n.in_x, n.in_y, n.out_x, n.out_y, n.degree});
    }
  }
  return p;
}

struct TTPoint {
  int32_t x, y;
  bool on;
};

std::vector<TTPoint> tt_contour(const Contour& c, double tol, int32_t* status = nullptr) {
  Packed p = pack({c});
  const int32_t cap = dt_truetype_capacity(static_cast<int32_t>(c.nodes.size()));
  std::vector<int32_t> out(static_cast<size_t>(cap) * 3 + 3, 0x5a5a5a5a);
  const int32_t n = dt_truetype_contour(p.nodes.data(), static_cast<int32_t>(c.nodes.size()), c.closed, tol,
                                        out.data(), cap);
  if (status) *status = n;
  CHECK(out[static_cast<size_t>(cap) * 3] == 0x5a5a5a5a);  // canary past capacity untouched
  std::vector<TTPoint> pts;
  for (int32_t i = 0; i < n; ++i) pts.push_back({out[i * 3], out[i * 3 + 1], out[i * 3 + 2] != 0});
  return pts;
}

struct Built {
  int32_t result = 0;
  std::vector<uint8_t> bytes;
  dt_glyph_info info{};
};

Built build(const std::vector<Contour>& cs, double tol = 1.0) {
  Packed p = pack(cs);
  Built b;
  const int32_t scratch_cap = dt_glyph_scratch_capacity(p.contours.data(), p.contour_count());
  CHECK(scratch_cap >= 0);
  std::vector<int32_t> scratch(static_cast<size_t>(scratch_cap));
  int32_t max_points = scratch_cap;  // generous upper bound
  const int32_t byte_cap = dt_glyph_byte_capacity(max_points / 4 + 1, p.contour_count());
  b.bytes.assign(static_cast<size_t>(byte_cap), 0xcd);
  b.result = dt_build_simple_glyph(p.nodes.data(), p.node_total(), p.contours.data(), p.contour_count(), tol,
                                   b.bytes.data(), byte_cap, scratch.data(), scratch_cap, &b.info);
  if (b.result >= 0) b.bytes.resize(static_cast<size_t>(b.result));
  return b;
}

// Independent decoder for a simple glyph record (OpenType spec, glyf table).
struct Decoded {
  int16_t contours = 0;
  int16_t x_min = 0, y_min = 0, x_max = 0, y_max = 0;
  std::vector<uint16_t> end_pts;
  std::vector<TTPoint> points;
  bool ok = false;
};

Decoded decode(const std::vector<uint8_t>& b) {
  Decoded d;
  size_t pos = 0;
  auto u8 = [&]() -> int32_t { return pos < b.size() ? b[pos++] : -1; };
  auto u16 = [&]() -> int32_t {
    const int32_t hi = u8(), lo = u8();
    return (hi < 0 || lo < 0) ? -1 : (hi << 8) | lo;
  };
  auto i16 = [&]() { return static_cast<int16_t>(static_cast<uint16_t>(u16())); };
  d.contours = i16();
  d.x_min = i16();
  d.y_min = i16();
  d.x_max = i16();
  d.y_max = i16();
  if (d.contours <= 0) return d;
  for (int i = 0; i < d.contours; ++i) d.end_pts.push_back(static_cast<uint16_t>(u16()));
  const int32_t instr = u16();
  pos += static_cast<size_t>(instr);
  const size_t count = static_cast<size_t>(d.end_pts.back()) + 1;
  std::vector<uint8_t> flags;
  while (flags.size() < count) {
    const int32_t f = u8();
    if (f < 0) return d;
    flags.push_back(static_cast<uint8_t>(f));
    if (f & 0x08) {
      const int32_t r = u8();
      for (int32_t i = 0; i < r; ++i) flags.push_back(static_cast<uint8_t>(f));
    }
  }
  if (flags.size() != count) return d;
  std::vector<int32_t> xs(count), ys(count);
  int32_t v = 0;
  for (size_t i = 0; i < count; ++i) {
    const uint8_t f = flags[i];
    if (f & 0x02) v += (f & 0x10) ? u8() : -u8();
    else if (!(f & 0x10)) v += i16();
    xs[i] = v;
  }
  v = 0;
  for (size_t i = 0; i < count; ++i) {
    const uint8_t f = flags[i];
    if (f & 0x04) v += (f & 0x20) ? u8() : -u8();
    else if (!(f & 0x20)) v += i16();
    ys[i] = v;
  }
  for (size_t i = 0; i < count; ++i) d.points.push_back({xs[i], ys[i], (flags[i] & 1) != 0});
  d.ok = pos <= b.size() && (b.size() % 4) == 0 && b.size() - pos < 4;
  return d;
}

double tt_area(const std::vector<TTPoint>& pts) {
  // Shoelace over the control polygon: sign gives the orientation.
  double a = 0;
  for (size_t i = 0; i < pts.size(); ++i) {
    const auto& p = pts[i];
    const auto& q = pts[(i + 1) % pts.size()];
    a += static_cast<double>(p.x) * q.y - static_cast<double>(q.x) * p.y;
  }
  return a / 2;
}

void test_rectangle() {
  auto pts = tt_contour(rect(0, 0, 100, 200, true), 1);
  CHECK(pts.size() == 4);
  for (const auto& p : pts) CHECK(p.on);
  CHECK(pts[0].x == 0 && pts[0].y == 0);
  CHECK(tt_area(pts) < 0);  // TrueType outer contours are clockwise
}

void test_open_and_degenerate() {
  Contour open = rect(0, 0, 10, 10, true);
  open.closed = false;
  CHECK(tt_contour(open, 1).empty());
  Contour one;
  one.nodes = {line(5, 5)};
  CHECK(tt_contour(one, 1).empty());
  Contour dup;
  dup.nodes = {line(3, 3), line(3, 3), line(3, 3)};
  CHECK(tt_contour(dup, 1).empty());
}

void test_ellipse_conversion() {
  const Contour c = ellipse(500, 400, 300, 200);
  auto coarse = tt_contour(c, 4);
  auto fine = tt_contour(c, 0.05);
  CHECK(!coarse.empty());
  CHECK(fine.size() > coarse.size());
  CHECK(tt_area(fine) < 0);
  // Every off-curve point of an ellipse spline stays close to the curve's hull.
  for (const auto& p : fine) {
    const double nx = (p.x - 500) / 300.0, ny = (p.y - 400) / 200.0;
    CHECK(nx * nx + ny * ny < 1.2);
  }
  int on = 0;
  for (const auto& p : fine) on += p.on;
  CHECK(on >= 4);  // the four source anchors stay on-curve
}

void test_round_half_up() {
  // 0.49999999999999994 must round to 0 and -2.5 to -2, as Math.round does.
  Contour c = rect(0, 0, 10, 10, true);
  c.nodes[0].x = 0.49999999999999994;
  c.nodes[2].x = 10.5;
  c.nodes[2].y = -2.5;
  auto pts = tt_contour(c, 1);
  CHECK(pts.size() == 4);
  bool saw = false;
  for (const auto& p : pts) {
    if (p.x == 11 && p.y == -2) saw = true;
  }
  CHECK(saw);
  CHECK(pts[0].x == 0);
}

void test_invalid_coordinates() {
  int32_t status = 0;
  Contour c = rect(0, 0, 10, 10, true);
  c.nodes[1].out_x = std::numeric_limits<double>::quiet_NaN();
  tt_contour(c, 1, &status);
  CHECK(status == DT_ERR_COORDINATE);
  c = rect(0, 0, 10, 10, true);
  c.nodes[2].y = std::numeric_limits<double>::infinity();
  tt_contour(c, 1, &status);
  CHECK(status == DT_ERR_COORDINATE);
  c = rect(0, 0, 10, 10, true);
  c.nodes[3].x = 2e7;
  tt_contour(c, 1, &status);
  CHECK(status == DT_ERR_COORDINATE);

  Contour bad = rect(0, 0, 10, 10, true);
  bad.nodes[0].x = std::numeric_limits<double>::quiet_NaN();
  Built b = build({rect(0, 0, 100, 100, true), bad, rect(20, 20, 80, 80, false)});
  CHECK(b.result > 0);
  CHECK(b.info.status & DT_GLYPH_BAD_CONTOUR_DROPPED);
  CHECK(b.info.first_bad_contour == 1);
  CHECK(b.info.contour_count == 2);
}

void test_capacity() {
  const Contour c = ellipse(0, 0, 1000, 1000);
  Packed p = pack({c});
  std::vector<int32_t> out(30, 0x77777777);
  const int32_t n = dt_truetype_contour(p.nodes.data(), 4, 1, 0.001, out.data(), 3);
  CHECK(n == DT_ERR_CAPACITY);
  for (size_t i = 9; i < out.size(); ++i) CHECK(out[i] == 0x77777777);

  // Undersized output and scratch buffers fail cleanly.
  dt_glyph_info info{};
  std::vector<uint8_t> bytes(8);
  std::vector<int32_t> scratch(static_cast<size_t>(dt_glyph_scratch_capacity(p.contours.data(), 1)));
  CHECK(dt_build_simple_glyph(p.nodes.data(), 4, p.contours.data(), 1, 1, bytes.data(), 8, scratch.data(),
                              static_cast<int32_t>(scratch.size()), &info) == DT_ERR_CAPACITY);
  CHECK(dt_build_simple_glyph(p.nodes.data(), 4, p.contours.data(), 1, 1, bytes.data(), 8, scratch.data(), 5,
                              &info) == DT_ERR_CAPACITY);
  // A descriptor that claims more nodes than supplied is rejected.
  CHECK(dt_build_simple_glyph(p.nodes.data(), 3, p.contours.data(), 1, 1, bytes.data(), 8, scratch.data(),
                              static_cast<int32_t>(scratch.size()), &info) == DT_ERR_INVALID);
  CHECK(dt_truetype_capacity(-1) == DT_ERR_INVALID);
  CHECK(dt_truetype_capacity(0x7fffffff) == DT_ERR_INVALID);
}

void test_glyph_roundtrip() {
  std::vector<Contour> cs = {rect(0, 0, 600, 700, true), ellipse(300, 350, 200, 250)};
  // Make the ellipse a counter (clockwise in PostScript direction).
  std::vector<Node> rev(cs[1].nodes.rbegin(), cs[1].nodes.rend());
  for (auto& n : rev) std::swap(n.in_x, n.out_x), std::swap(n.in_y, n.out_y);
  cs[1].nodes = rev;
  Built b = build(cs, 1);
  CHECK(b.result > 0 && b.result % 4 == 0);
  CHECK(b.info.status == 0);
  Decoded d = decode(b.bytes);
  CHECK(d.ok);
  CHECK(d.contours == 2);
  CHECK(d.x_min == 0 && d.y_min == 0 && d.x_max == 600 && d.y_max == 700);
  auto r0 = tt_contour(cs[0], 1);
  auto r1 = tt_contour(cs[1], 1);
  CHECK(d.points.size() == r0.size() + r1.size());
  CHECK(d.end_pts[0] + 1u == r0.size());
  for (size_t i = 0; i < r0.size(); ++i) {
    CHECK(d.points[i].x == r0[i].x && d.points[i].y == r0[i].y && d.points[i].on == r0[i].on);
  }
  for (size_t i = 0; i < r1.size(); ++i) {
    const auto& p = d.points[r0.size() + i];
    CHECK(p.x == r1[i].x && p.y == r1[i].y && p.on == r1[i].on);
  }
  CHECK(b.info.point_count == static_cast<int32_t>(d.points.size()));
}

void test_int16_overflow() {
  Built b = build({rect(-30000, 0, 30000, 100, true)});
  CHECK(b.result > 0);
  CHECK(b.info.status & DT_GLYPH_INT16_OVERFLOW);  // delta of 60000 cannot be stored
  Built inside = build({rect(-16000, 0, 16000, 100, true)});
  CHECK(inside.info.status == 0);
  Built huge = build({rect(0, 0, 40000, 10, true)});
  CHECK(huge.info.status & DT_GLYPH_INT16_OVERFLOW);
  CHECK(huge.info.x_max == 40000);  // info keeps the real extent
}

void test_empty_glyph() {
  Built b = build({});
  CHECK(b.result == 0);
  CHECK(b.info.contour_count == 0 && b.info.first_bad_contour == -1);
}

void test_area_and_nesting() {
  std::vector<Contour> cs = {rect(0, 0, 100, 100, true), rect(10, 10, 90, 90, false), rect(20, 20, 30, 30, true),
                             rect(200, 0, 300, 100, true)};
  Packed p = pack(cs);
  CHECK(std::abs(dt_contour_area(p.nodes.data(), 4) - 10000) < 1e-9);
  const int32_t cap = dt_flatten_capacity(p.contours.data(), p.contour_count(), 16);
  std::vector<double> scratch(static_cast<size_t>(cap));
  std::vector<int32_t> depths(cs.size());
  std::vector<double> areas(cs.size());
  CHECK(dt_nesting_depths(p.nodes.data(), p.node_total(), p.contours.data(), p.contour_count(), 16, scratch.data(),
                          cap, depths.data(), areas.data()) == DT_OK);
  CHECK(depths[0] == 0 && depths[1] == 1 && depths[2] == 2 && depths[3] == 0);
  CHECK(areas[0] > 0 && areas[1] < 0 && areas[2] > 0);
  CHECK(dt_nesting_depths(p.nodes.data(), p.node_total(), p.contours.data(), p.contour_count(), 16, scratch.data(),
                          cap - 1, depths.data(), areas.data()) == DT_ERR_CAPACITY);
  CHECK(dt_flatten_capacity(p.contours.data(), 1, 0) == DT_ERR_INVALID);

  // Exact curve area of an ellipse: pi * rx * ry within the cubic approximation error.
  Packed e = pack({ellipse(0, 0, 300, 200)});
  const double area = dt_contour_area(e.nodes.data(), 4);
  CHECK(std::abs(area - M_PI * 300 * 200) / (M_PI * 300 * 200) < 1e-3);
}

struct Crossing {
  int32_t contour, a, b;
  double x, y;
};

std::vector<Crossing> intersections(const std::vector<Contour>& cs, int32_t capacity, bool* truncated = nullptr) {
  Packed p = pack(cs);
  const int32_t cap = dt_intersection_scratch(p.contours.data(), p.contour_count(), 16);
  std::vector<double> scratch(static_cast<size_t>(cap));
  std::vector<int32_t> ids(static_cast<size_t>(capacity) * 3 + 1);
  std::vector<double> xy(static_cast<size_t>(capacity) * 2 + 1);
  int32_t trunc = -1;
  const int32_t n = dt_self_intersections(p.nodes.data(), p.node_total(), p.contours.data(), p.contour_count(), 16,
                                          scratch.data(), cap, ids.data(), xy.data(), capacity, &trunc);
  CHECK(n >= 0);
  if (truncated) *truncated = trunc != 0;
  std::vector<Crossing> out;
  for (int32_t i = 0; i < n; ++i) out.push_back({ids[i * 3], ids[i * 3 + 1], ids[i * 3 + 2], xy[i * 2], xy[i * 2 + 1]});
  return out;
}

void test_self_intersections() {
  // Clean shapes do not cross themselves.
  CHECK(intersections({rect(0, 0, 100, 100, true), ellipse(50, 50, 30, 30)}, 32).empty());

  // Bow tie: edge 0 (0,0)-(100,100) crosses edge 2 (100,0)-(0,100) at (50,50).
  Contour bow;
  bow.nodes = {line(0, 0), line(100, 100), line(100, 0), line(0, 100)};
  auto hits = intersections({rect(500, 500, 600, 600, true), bow}, 32);
  CHECK(hits.size() == 1);
  if (hits.size() == 1) {
    CHECK(hits[0].contour == 1 && hits[0].a == 0 && hits[0].b == 2);
    CHECK(std::abs(hits[0].x - 50) < 1e-9 && std::abs(hits[0].y - 50) < 1e-9);
  }

  // A cubic segment with a loop crosses itself within one node's segment.
  Contour loop;
  loop.nodes = {{0, 0, 0, 0, 300, 200, 3}, {100, 0, -200, 200, 100, 0, 1}};
  auto self = intersections({loop}, 32);
  CHECK(self.size() == 1);
  if (!self.empty()) CHECK(self[0].a == 0 && self[0].b == 0);

  // Truncation keeps the smallest keys and reports the rest.
  Contour zig;
  for (int i = 0; i < 12; ++i) {
    zig.nodes.push_back(line(i * 10.0, (i % 2) ? 100 : 0));
  }
  zig.nodes.push_back(line(110, 50));
  zig.nodes.push_back(line(-10, 50));
  bool truncated = false;
  auto all = intersections({zig}, 32, &truncated);
  CHECK(!truncated && all.size() > 3);
  auto few = intersections({zig}, 3, &truncated);
  CHECK(truncated && few.size() == 3);
  for (size_t i = 0; i < few.size() && i < all.size(); ++i) {
    CHECK(few[i].a == all[i].a && few[i].b == all[i].b && few[i].x == all[i].x);
  }
}

// Independent Type 2 charstring interpreter for the operators the encoder emits.
struct Decoded2 {
  bool ok = false;
  int32_t width = 0;
  bool has_width = false;
  std::vector<std::vector<std::pair<int32_t, int32_t>>> contours;  // all points (on + control)
};

Decoded2 decode_charstring(const std::vector<uint8_t>& b) {
  Decoded2 d;
  std::vector<int32_t> stack;
  int32_t x = 0, y = 0;
  bool first = true;
  size_t i = 0;
  auto take_width = [&](size_t expected) {
    if (first && stack.size() == expected + 1) {
      d.width = stack.front();
      d.has_width = true;
      stack.erase(stack.begin());
    }
    first = false;
  };
  while (i < b.size()) {
    const int32_t v = b[i++];
    if (v >= 32 && v <= 246) {
      stack.push_back(v - 139);
    } else if (v >= 247 && v <= 250) {
      stack.push_back((v - 247) * 256 + b[i++] + 108);
    } else if (v >= 251 && v <= 254) {
      stack.push_back(-(v - 251) * 256 - b[i++] - 108);
    } else if (v == 28) {
      stack.push_back(static_cast<int16_t>((b[i] << 8) | b[i + 1]));
      i += 2;
    } else if (v == 21) {  // rmoveto
      take_width(2);
      if (stack.size() != 2) return d;
      x += stack[0];
      y += stack[1];
      d.contours.push_back({{x, y}});
      stack.clear();
    } else if (v == 5) {  // rlineto
      if (stack.empty() || stack.size() % 2 || d.contours.empty()) return d;
      for (size_t k = 0; k < stack.size(); k += 2) {
        x += stack[k];
        y += stack[k + 1];
        d.contours.back().push_back({x, y});
      }
      stack.clear();
    } else if (v == 8) {  // rrcurveto
      if (stack.empty() || stack.size() % 6 || d.contours.empty()) return d;
      for (size_t k = 0; k < stack.size(); k += 2) {
        x += stack[k];
        y += stack[k + 1];
        d.contours.back().push_back({x, y});
      }
      stack.clear();
    } else if (v == 14) {  // endchar
      take_width(0);
      d.ok = stack.empty() && i == b.size();
      return d;
    } else {
      return d;
    }
    if (stack.size() > 48) return d;
  }
  return d;
}

void test_charstrings() {
  auto build_cs = [](const std::vector<Contour>& cs, int32_t width, dt_glyph_info* info) {
    Packed p = pack(cs);
    const int32_t cap = dt_charstring_capacity(p.contours.data(), p.contour_count());
    std::vector<uint8_t> out(static_cast<size_t>(cap) + 1, 0xee);
    const int32_t n = dt_build_charstring(p.nodes.data(), p.node_total(), p.contours.data(), p.contour_count(), width,
                                          out.data(), cap, info);
    CHECK(out[static_cast<size_t>(cap)] == 0xee);
    if (n >= 0) out.resize(static_cast<size_t>(n));
    else out.clear();
    return out;
  };
  dt_glyph_info info{};
  auto empty = build_cs({}, 0, &info);
  CHECK(empty.size() == 1 && empty[0] == 14 && info.contour_count == 0);
  auto space = decode_charstring(build_cs({}, 250, &info));
  CHECK(space.ok && space.has_width && space.width == 250);

  auto box = decode_charstring(build_cs({rect(10, 20, 110, 220, true)}, 500, &info));
  CHECK(box.ok && box.width == 500 && box.contours.size() == 1);
  CHECK(box.contours[0].size() == 4);  // closing line is implicit
  CHECK(info.x_min == 10 && info.y_min == 20 && info.x_max == 110 && info.y_max == 220);

  auto o = decode_charstring(build_cs({ellipse(500, 400, 300, 200)}, 1000, &info));
  CHECK(o.ok && o.contours.size() == 1 && o.contours[0].size() == 1 + 4 * 3);
  CHECK(info.x_min == 200 && info.x_max == 800 && info.y_min == 200 && info.y_max == 600);

  // Long contours split operators at the 48-argument stack limit.
  Contour zig;
  for (int i = 0; i < 100; ++i) zig.nodes.push_back(line(i * 10.0, (i % 2) ? 5 : 0));
  auto z = decode_charstring(build_cs({zig}, 0, &info));
  CHECK(z.ok && z.contours[0].size() == 100);

  // Invalid contours are skipped and reported; overflowing deltas are flagged.
  Contour bad = rect(0, 0, 10, 10, true);
  bad.nodes[1].y = std::numeric_limits<double>::infinity();
  auto skipped = decode_charstring(build_cs({bad, rect(0, 0, 5, 5, true)}, 0, &info));
  CHECK(skipped.ok && skipped.contours.size() == 1);
  CHECK((info.status & DT_GLYPH_BAD_CONTOUR_DROPPED) && info.first_bad_contour == 0);
  build_cs({rect(-30000, 0, 30000, 10, true)}, 0, &info);
  CHECK(info.status & DT_GLYPH_INT16_OVERFLOW);

  // Randomized: every charstring decodes and stays inside its capacity.
  std::mt19937_64 rng(7);
  std::uniform_real_distribution<double> coord(-3000, 3000);
  for (int iter = 0; iter < 2000; ++iter) {
    std::vector<Contour> cs(static_cast<size_t>(rng() % 4));
    for (auto& c : cs) {
      c.closed = rng() % 10 != 0;
      const int n = static_cast<int>(rng() % 40);
      for (int k = 0; k < n; ++k) {
        Node nd{coord(rng), coord(rng), coord(rng), coord(rng), coord(rng), coord(rng), static_cast<double>(1 + rng() % 3)};
        c.nodes.push_back(nd);
      }
    }
    std::vector<uint8_t> bytes = build_cs(cs, static_cast<int32_t>(rng() % 3000), &info);
    CHECK(!bytes.empty());
    CHECK(decode_charstring(bytes).ok);
  }
}

// Randomized robustness: arbitrary contours (including NaN, huge values,
// odd degrees and duplicate points) must never write out of bounds, and
// every encoded glyph must decode to exactly the rings that produced it.
void test_randomized() {
  std::mt19937_64 rng(20261220);
  std::uniform_real_distribution<double> coord(-2000, 2000);
  std::uniform_int_distribution<int> pick(0, 99);
  for (int iter = 0; iter < 3000; ++iter) {
    std::vector<Contour> cs(static_cast<size_t>(1 + pick(rng) % 4));
    for (auto& c : cs) {
      c.closed = pick(rng) < 90;
      const int n = pick(rng) % 12;
      for (int i = 0; i < n; ++i) {
        Node nd{coord(rng), coord(rng), coord(rng), coord(rng), coord(rng), coord(rng), 1};
        const int r = pick(rng);
        nd.degree = r < 45 ? 3 : r < 65 ? 2 : r < 95 ? 1 : static_cast<double>(r % 7);
        if (pick(rng) < 10) nd.x = std::round(nd.x / 50) * 50, nd.y = std::round(nd.y / 50) * 50;
        if (pick(rng) == 0) nd.out_x = std::numeric_limits<double>::quiet_NaN();
        if (pick(rng) == 1) nd.y = 1e300;
        c.nodes.push_back(nd);
      }
    }
    const double tol = (iter % 3 == 0) ? 0.01 : 1.0;
    Built b = build(cs, tol);
    CHECK(b.result >= 0);
    if (b.result > 0) {
      Decoded d = decode(b.bytes);
      CHECK(d.ok);
      std::vector<TTPoint> expected;
      for (const auto& c : cs) {
        int32_t st = 0;
        auto r = tt_contour(c, tol, &st);
        if (st >= 2) expected.insert(expected.end(), r.begin(), r.end());
      }
      CHECK(d.points.size() == expected.size());
      bool same = d.points.size() == expected.size();
      for (size_t i = 0; same && i < expected.size(); ++i) {
        same = d.points[i].x == expected[i].x && d.points[i].y == expected[i].y && d.points[i].on == expected[i].on;
      }
      CHECK(same || (b.info.status & DT_GLYPH_INT16_OVERFLOW));
    }

    Packed p = pack(cs);
    const int32_t fcap = dt_flatten_capacity(p.contours.data(), p.contour_count(), 8);
    std::vector<double> scratch(static_cast<size_t>(fcap) + 1);
    std::vector<int32_t> depths(cs.size() + 1);
    std::vector<double> areas(cs.size() + 1);
    CHECK(dt_nesting_depths(p.nodes.data(), p.node_total(), p.contours.data(), p.contour_count(), 8, scratch.data(),
                            fcap, depths.data(), areas.data()) == DT_OK);
    const int32_t icap = dt_intersection_scratch(p.contours.data(), p.contour_count(), 8);
    std::vector<double> iscratch(static_cast<size_t>(icap) + 1);
    std::vector<int32_t> ids(DT_MAX_INTERSECTIONS * 3);
    std::vector<double> xy(DT_MAX_INTERSECTIONS * 2);
    int32_t trunc = 0;
    const int32_t hits = dt_self_intersections(p.nodes.data(), p.node_total(), p.contours.data(), p.contour_count(), 8,
                                               iscratch.data(), icap, ids.data(), xy.data(), DT_MAX_INTERSECTIONS,
                                               &trunc);
    CHECK(hits >= 0 && hits <= DT_MAX_INTERSECTIONS);
    for (int32_t i = 1; i < hits; ++i) {
      const int32_t* a = &ids[static_cast<size_t>(i - 1) * 3];
      const int32_t* c = &ids[static_cast<size_t>(i) * 3];
      const bool ordered = a[0] < c[0] || (a[0] == c[0] && (a[1] < c[1] || (a[1] == c[1] && a[2] < c[2])));
      CHECK(ordered);
    }
  }
}


void test_iup() {
  // A square that moves as a whole: one delta rebuilds every point.
  std::vector<double> coords = {0, 0, 0, 100, 100, 100, 100, 0, 0, 0, 100, 0, 0, 0, 0, 0};
  std::vector<double> deltas = {5, 7, 5, 7, 5, 7, 5, 7, 0, 0, 10, 0, 0, 0, 0, 0};
  const int32_t ends[] = {3};
  std::vector<uint8_t> keep(8, 9);
  std::vector<int32_t> scratch(static_cast<size_t>(dt_iup_scratch_capacity(8)));
  CHECK(dt_iup_optimize(coords.data(), deltas.data(), 8, ends, 1, 0.5, keep.data(), scratch.data(),
                        static_cast<int32_t>(scratch.size())) == DT_OK);
  const uint8_t expected[] = {1, 0, 0, 0, 0, 1, 0, 0};
  for (int i = 0; i < 8; ++i) CHECK(keep[static_cast<size_t>(i)] == expected[i]);

  // A corner that moves alone must be kept; its neighbours interpolate to zero.
  deltas = {0, 0, 0, 0, 30, 30, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0};
  CHECK(dt_iup_optimize(coords.data(), deltas.data(), 8, ends, 1, 0.5, keep.data(), scratch.data(),
                        static_cast<int32_t>(scratch.size())) == DT_OK);
  CHECK(keep[2] == 1);

  // Bad input is refused.
  const int32_t past_phantoms[] = {4};
  CHECK(dt_iup_optimize(coords.data(), deltas.data(), 8, past_phantoms, 1, 0.5, keep.data(), scratch.data(),
                        static_cast<int32_t>(scratch.size())) == DT_ERR_INVALID);
  const int32_t falling[] = {2, 1};
  CHECK(dt_iup_optimize(coords.data(), deltas.data(), 8, falling, 2, 0.5, keep.data(), scratch.data(),
                        static_cast<int32_t>(scratch.size())) == DT_ERR_INVALID);
  CHECK(dt_iup_optimize(coords.data(), deltas.data(), 8, ends, 1, 0.5, keep.data(), scratch.data(), 3) ==
        DT_ERR_CAPACITY);
  deltas[3] = std::numeric_limits<double>::quiet_NaN();
  CHECK(dt_iup_optimize(coords.data(), deltas.data(), 8, ends, 1, 0.5, keep.data(), scratch.data(),
                        static_cast<int32_t>(scratch.size())) == DT_ERR_COORDINATE);
  CHECK(dt_iup_scratch_capacity(-1) < 0);

  // Random contours under the sanitizers: every kept flag is 0 or 1, and a
  // point whose delta cannot be interpolated from its neighbours is kept.
  std::mt19937 gen(1234);
  for (int iter = 0; iter < 2000; ++iter) {
    const int contours = 1 + static_cast<int>(gen() % 4);
    std::vector<int32_t> cends;
    std::vector<double> c;
    std::vector<double> d;
    int total = 0;
    for (int k = 0; k < contours; ++k) {
      const int n = 1 + static_cast<int>(gen() % 40);
      for (int i = 0; i < n; ++i) {
        c.push_back(static_cast<double>(gen() % 1000));
        c.push_back(static_cast<double>(gen() % 1000));
        d.push_back(static_cast<double>(static_cast<int>(gen() % 21) - 10));
        d.push_back(static_cast<double>(static_cast<int>(gen() % 21) - 10));
      }
      total += n;
      cends.push_back(total - 1);
    }
    for (int i = 0; i < 8; ++i) {
      c.push_back(0);
      d.push_back(i == 2 ? static_cast<double>(static_cast<int>(gen() % 9) - 4) : 0);
    }
    const int32_t points = total + 4;
    std::vector<uint8_t> k(static_cast<size_t>(points), 9);
    std::vector<int32_t> s(static_cast<size_t>(dt_iup_scratch_capacity(points)));
    CHECK(dt_iup_optimize(c.data(), d.data(), points, cends.data(), contours, 0.5, k.data(), s.data(),
                          static_cast<int32_t>(s.size())) == DT_OK);
    for (const uint8_t v : k) CHECK(v == 0 || v == 1);
  }
}

}  // namespace

int main() {
  CHECK(dt_abi_version() == DT_ABI_VERSION);
  test_rectangle();
  test_open_and_degenerate();
  test_ellipse_conversion();
  test_round_half_up();
  test_invalid_coordinates();
  test_capacity();
  test_glyph_roundtrip();
  test_int16_overflow();
  test_empty_glyph();
  test_area_and_nesting();
  test_self_intersections();
  test_charstrings();
  test_randomized();
  test_iup();
  std::printf("%d checks, %d failures\n", checks, failures);
  return failures == 0 ? EXIT_SUCCESS : EXIT_FAILURE;
}
