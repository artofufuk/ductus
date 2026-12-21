/*
 * ductus native core: C ABI for the geometry and TrueType kernels.
 *
 * The same sources build as a native static library (tests, sanitizers) and as a
 * freestanding wasm32 module that @ductus/native-core embeds for the panel and
 * the MCP server. Kernels never allocate: callers pass every buffer and its
 * capacity, and every write is bounds-checked against that capacity.
 *
 * Outline layout
 *   nodes:    DT_NODE_STRIDE doubles per node: x, y, inX, inY, outX, outY, degree.
 *             degree 3 = cubic, 2 = quadratic (control point in outX/outY), any
 *             other value = line. This mirrors @ductus/shared GlyphNode.
 *   contours: DT_CONTOUR_STRIDE int32 per contour: node count, flags
 *             (DT_CONTOUR_CLOSED). Contours index consecutive runs of `nodes`.
 *
 * Arithmetic follows the TypeScript reference implementation operation by
 * operation (IEEE-754 binary64, no fused multiply-add), so results are
 * bit-identical to the fallback path.
 */
#ifndef DUCTUS_CORE_H
#define DUCTUS_CORE_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define DT_ABI_VERSION 1

#define DT_NODE_STRIDE 7
#define DT_CONTOUR_STRIDE 2
#define DT_CONTOUR_CLOSED 1

/* Maximum quadratic pieces a single cubic segment is split into. */
#define DT_MAX_SPLINE_PIECES 64
/* TrueType limits for one simple glyph. */
#define DT_MAX_GLYPH_POINTS 65535
#define DT_MAX_GLYPH_CONTOURS 32767
/* Coordinates beyond this magnitude are rejected as invalid input. */
#define DT_MAX_COORDINATE 1.0e7
/* Maximum self-intersections reported for one glyph. */
#define DT_MAX_INTERSECTIONS 32

/* Return codes (negative values are errors). */
#define DT_OK 0
#define DT_ERR_CAPACITY (-1)
#define DT_ERR_COORDINATE (-2) /* NaN, Infinity or |value| > DT_MAX_COORDINATE */
#define DT_ERR_INVALID (-3)

/* dt_glyph_info.status bits */
#define DT_GLYPH_BAD_CONTOUR_DROPPED 1 /* contours with invalid coordinates were skipped */
#define DT_GLYPH_INT16_OVERFLOW 2     /* a coordinate or delta exceeded int16 and was clamped */
#define DT_GLYPH_LIMIT_EXCEEDED 4     /* too many points or contours: glyph left empty */

typedef struct dt_glyph_info {
  int32_t x_min;
  int32_t y_min;
  int32_t x_max;
  int32_t y_max;
  int32_t point_count;
  int32_t contour_count;
  int32_t status;
  int32_t first_bad_contour; /* index of the first contour skipped as invalid, or -1 */
} dt_glyph_info;

int32_t dt_abi_version(void);

/* Upper bound of TrueType points produced from a contour with `node_count` nodes. */
int32_t dt_truetype_capacity(int32_t node_count);

/*
 * Converts one closed PostScript-direction contour into a TrueType point ring
 * (cubic segments approximated by quadratic splines within `tolerance`,
 * implied on-curve points omitted, direction reversed, integer coordinates).
 * Writes (x, y, onCurve) int32 triples to `out`. Returns the number of points
 * (0 for open or degenerate contours), DT_ERR_COORDINATE when a value is not
 * finite or exceeds DT_MAX_COORDINATE, or DT_ERR_CAPACITY.
 */
int32_t dt_truetype_contour(const double* nodes, int32_t node_count, int32_t closed,
                            double tolerance, int32_t* out, int32_t out_capacity_points);

/*
 * Builds a complete simple-glyph `glyf` record for the given contours.
 * Contours with invalid coordinates are skipped and reported in `info`.
 * `scratch` must hold dt_glyph_scratch_capacity(...) int32.
 * Returns the number of bytes written to `out` (0 = empty glyph, info is
 * still filled) or a negative error.
 */
int32_t dt_build_simple_glyph(const double* nodes, int32_t node_total, const int32_t* contours,
                              int32_t contour_count, double tolerance, uint8_t* out,
                              int32_t out_capacity, int32_t* scratch, int32_t scratch_capacity,
                              dt_glyph_info* info);

/* int32 scratch that dt_build_simple_glyph needs for these contours. */
int32_t dt_glyph_scratch_capacity(const int32_t* contours, int32_t contour_count);

/* Upper bound in bytes of the glyf record built from `total_points` points. */
int32_t dt_glyph_byte_capacity(int32_t total_points, int32_t contour_count);

/* Exact signed area (Green's theorem on the curves); > 0 means counter-clockwise. */
double dt_contour_area(const double* nodes, int32_t node_count);

/* Number of doubles of scratch the polyline kernels need for these contours. */
int32_t dt_flatten_capacity(const int32_t* contours, int32_t contour_count, int32_t steps);

/*
 * Nesting depth of every contour (even = outer, odd = counter) and its signed
 * area. Same rules as @ductus/font-engine contourNestingDepths.
 */
int32_t dt_nesting_depths(const double* nodes, int32_t node_total, const int32_t* contours,
                          int32_t contour_count,
                          int32_t steps, double* scratch, int32_t scratch_capacity,
                          int32_t* out_depths, double* out_areas);

/*
 * Finds points where a closed contour crosses itself (flattened with `steps`
 * points per curve, proper crossings of non-adjacent edges only; contours with
 * invalid coordinates are skipped). Writes up to
 * `out_capacity` (<= DT_MAX_INTERSECTIONS) records of (contour, nodeA, nodeB)
 * to `out_ids` and the crossing (x, y) to `out_xy`: the smallest node-pair
 * keys, each once, with the crossing of its first pair of edges. Sets
 * *out_truncated when more pairs existed. `scratch` must hold
 * dt_intersection_scratch(...) doubles. Returns the record count or a
 * negative error.
 */
int32_t dt_intersection_scratch(const int32_t* contours, int32_t contour_count, int32_t steps);
int32_t dt_self_intersections(const double* nodes, int32_t node_total, const int32_t* contours,
                              int32_t contour_count,
                              int32_t steps, double* scratch, int32_t scratch_capacity,
                              int32_t* out_ids, double* out_xy, int32_t out_capacity,
                              int32_t* out_truncated);

/*
 * Type 2 charstring (CFF outline) for one glyph: closed contours with valid
 * coordinates, rounded to integers, as rmoveto / rlineto / rrcurveto batches
 * (quadratic segments elevated to cubic, the closing line left implicit) and
 * endchar. `width` is the advance width minus nominalWidthX and is written
 * when it differs from defaultWidthX, both assumed 0. Fills `info` with the
 * integer bounds (floor / ceil of the exact curve bounds), emitted contour and
 * point counts and status flags. Returns the byte count or a negative error.
 */
int32_t dt_charstring_capacity(const int32_t* contours, int32_t contour_count);
int32_t dt_build_charstring(const double* nodes, int32_t node_total, const int32_t* contours,
                            int32_t contour_count, int32_t width, uint8_t* out, int32_t out_capacity,
                            dt_glyph_info* info);

/*
 * IUP optimization of one gvar tuple (fontTools varLib.iup.iup_delta_optimize
 * for integer coordinates and deltas). `coords` and `deltas` hold x, y per
 * point, `point_count` points including the four phantom points; `ends` holds
 * the last point of each contour (ascending, before the phantom points, which
 * count as one-point contours). Sets keep[i] to 1 for every point whose delta
 * must be stored and to 0 for the deltas interpolation rebuilds within
 * `tolerance`. `scratch` must hold dt_iup_scratch_capacity(point_count) int32.
 */
int32_t dt_iup_scratch_capacity(int32_t point_count);
int32_t dt_iup_optimize(const double* coords, const double* deltas, int32_t point_count, const int32_t* ends,
                        int32_t end_count, double tolerance, uint8_t* keep, int32_t* scratch,
                        int32_t scratch_capacity);

#ifdef __cplusplus
} /* extern "C" */
#endif

#endif /* DUCTUS_CORE_H */
