// Numeric helpers shared by the kernels. Header-only and freestanding: only
// compiler builtins, no C or C++ library, so the same code builds for wasm32
// without a sysroot and natively with the host toolchain.
#pragma once

#include <stdint.h>

namespace ductus::core {

inline constexpr int32_t kNodeStride = 7;

// Node field offsets inside one DT_NODE_STRIDE block.
inline constexpr int32_t kX = 0;
inline constexpr int32_t kY = 1;
inline constexpr int32_t kInX = 2;
inline constexpr int32_t kInY = 3;
inline constexpr int32_t kOutX = 4;
inline constexpr int32_t kOutY = 5;
inline constexpr int32_t kDegree = 6;

inline bool is_finite(double v) {
  // NaN and +/-Infinity are the only values for which v - v is not 0.
  return (v - v) == 0.0;
}

inline double abs(double v) { return __builtin_fabs(v); }
inline double floor(double v) { return __builtin_floor(v); }
inline double sqrt(double v) { return __builtin_sqrt(v); }

// ECMAScript Math.round: nearest integer, ties toward +Infinity.
// x - floor(x) is exact for every finite double, so this reproduces
// Math.round bit for bit, including 0.49999999999999994 -> 0.
inline double js_round(double v) {
  const double f = floor(v);
  return (v - f >= 0.5) ? f + 1.0 : f;
}

// Segment degree as the TypeScript code reads it: 3 and 2 are curves, every
// other value is treated as a straight line.
inline int32_t node_degree(const double* node) {
  const double d = node[kDegree];
  if (d == 3.0) return 3;
  if (d == 2.0) return 2;
  return 1;
}

inline int32_t clamp_i32(double v, int32_t lo, int32_t hi) {
  if (!(v >= static_cast<double>(lo))) return lo;  // also maps NaN to lo
  if (v > static_cast<double>(hi)) return hi;
  return static_cast<int32_t>(v);
}

template <typename T>
inline void swap_values(T& a, T& b) {
  T t = a;
  a = b;
  b = t;
}

// In-place heap sort with a strict-weak-order comparator. Iterative, O(n log n)
// worst case and no recursion, so stack use is constant on every target.
template <typename T, typename Less>
void heap_sort(T* data, int32_t count, Less less) {
  if (count < 2) return;
  auto sift_down = [&](int32_t start, int32_t end) {
    int32_t root = start;
    for (;;) {
      int32_t child = 2 * root + 1;
      if (child > end) return;
      if (child + 1 <= end && less(data[child], data[child + 1])) ++child;
      if (!less(data[root], data[child])) return;
      swap_values(data[root], data[child]);
      root = child;
    }
  };
  for (int32_t start = (count - 2) / 2; start >= 0; --start) sift_down(start, count - 1);
  for (int32_t end = count - 1; end > 0; --end) {
    swap_values(data[0], data[end]);
    sift_down(0, end - 1);
  }
}

}  // namespace ductus::core
