export type Point2D = [number, number];

/** OpenType GDEF glyph class. Omitted means infer from anchors and Unicode. */
export type GlyphCategory = "base" | "ligature" | "mark" | "component";

/**
 * Exact Illustrator pathPoint representation, directly compatible with
 * artofufuk/glyphometry's `build_font` / `open_design` drawing schema.
 */
export interface IllustratorPathPoint {
  anchor: Point2D;
  leftDirection: Point2D;
  rightDirection: Point2D;
  pointType?: "smooth" | "corner";
}

export interface IllustratorPath {
  closed: boolean;
  reverse?: boolean;
  /** `#rrggbb`; left out for black. */
  fill?: string | undefined;
  /** In the coordinates of the drawing. */
  gradient?: Gradient | undefined;
  blend?: BlendMode | undefined;
  pathPoints: IllustratorPathPoint[];
}

export interface IllustratorDrawing {
  origin: Point2D;
  unitsPerPoint: number;
  yDown: boolean;
  paths: IllustratorPath[];
}

/**
 * Normalized UPM glyph contour node (cubic Bézier / line / quadratic).
 * Matches glyphometry C11 `gm_anchor_t` semantics.
 */
export interface GlyphNode {
  x: number;
  y: number;
  inX: number;
  inY: number;
  outX: number;
  outY: number;
  degree: 1 | 2 | 3;
  smooth?: boolean | undefined;
}

/** How the color of a contour mixes with what lies behind it in its letter, by the names of CSS. */
export type BlendMode =
  | "multiply" | "screen" | "overlay" | "darken" | "lighten" | "color-dodge" | "color-burn" | "hard-light"
  | "soft-light" | "difference" | "exclusion" | "hue" | "saturation" | "color" | "luminosity";

export interface GlyphContour {
  closed: boolean;
  nodes: GlyphNode[];
  /**
   * `#rrggbb` or `#rrggbbaa` in a color font; without it the contour has the
   * color of the text. Contours lie one over the other with the first in front.
   */
  fill?: string | undefined;
  /** A gradient in place of one color; `fill` then says what programs show that have none. */
  gradient?: Gradient | undefined;
  /** Without it the contour covers what is behind it. */
  blend?: BlendMode | undefined;
}

/**
 * Colors from `start` to `end`. In a linear gradient a color goes on in the
 * direction from `start` to `side`; in a radial one `start` is the center, and
 * `end` and `side` are where the two axes of the ellipse end. So any affine
 * change of the three points changes the gradient as it does the outline. In a
 * sweeping one the colors go once around `start`, counter-clockwise from the
 * direction of `end` over that of `side`.
 */
export interface Gradient {
  type: "linear" | "radial" | "sweep";
  /** From 0 to 1, with colors as in `fill`. */
  stops: { offset: number; color: string }[];
  start: Point2D;
  end: Point2D;
  side: Point2D;
  /** Where a radial gradient begins, in parts of the two axes; at the center unless said otherwise. */
  focus?: Point2D | undefined;
}

export interface GlyphAnchor {
  name: string;
  x: number;
  y: number;
}

export interface GlyphComponent {
  baseGlyph: string;
  xOffset: number;
  yOffset: number;
  xScale?: number;
  yScale?: number;
  xyScale?: number;
  yxScale?: number;
  /** Of a smart part (`_part.arch`): how far it goes towards each of its extremes (`_part.arch.Width`), 0 to 1. */
  smart?: Record<string, number> | undefined;
}

export type GlyphStatus = "draft" | "review" | "approved" | "issue";

/** What somebody has written about a letter. */
export interface ReviewComment {
  author: string;
  /** ISO 8601, in UTC. */
  at: string;
  text: string;
}

/**
 * A remark about a letter and the answers to it. It is part of the project
 * file and of the document, and of no font or source that is exported.
 */
export interface ReviewThread {
  id: string;
  /** The remark, then the answers. */
  comments: ReviewComment[];
  /** Who has settled it, and when. */
  resolved?: { author: string; at: string } | undefined;
}

export interface GlyphMetrics {
  advanceWidth: number;
  lsb: number;
  rsb: number;
  xMin: number;
  yMin: number;
  xMax: number;
  yMax: number;
}

/** The place of a letter in text that runs from top to bottom. */
export interface VerticalMetrics {
  /** How far the next letter is below; one em unless said otherwise. */
  advanceHeight?: number | undefined;
  /** The height at which the letter begins; what puts the em around the middle of the line unless said otherwise. */
  verticalOrigin?: number | undefined;
}

export interface GlyphLayer extends VerticalMetrics {
  advanceWidth: number;
  contours: GlyphContour[];
  anchors: GlyphAnchor[];
  components?: GlyphComponent[];
}

/**
 * Glyph record.
 *
 * Outline convention: y-up, UPM units, PostScript direction
 * (outer contours counter-clockwise, counters clockwise), same as UFO.
 * The TrueType compiler reverses direction on output.
 *
 * `contours`, `anchors`, `components` and `advanceWidth` hold the outline of
 * the default master (the master located at every axis default). Other
 * masters live in `layers[masterId]`.
 */
export interface GlyphData extends VerticalMetrics {
  name: string;
  unicode: number | null;
  /** Additional code points mapped to the same glyph */
  unicodes?: number[];
  character?: string;
  status: GlyphStatus;
  advanceWidth: number;
  contours: GlyphContour[];
  anchors: GlyphAnchor[];
  components: GlyphComponent[];
  /** Metric keys: "=H", "=O*0.95", "=|n" (opposite side of n), "=H+10" */
  leftMetricsKey?: string;
  rightMetricsKey?: string;
  widthMetricsKey?: string;
  /** Exclude from export (working or helper glyph) */
  export?: boolean;
  /** Explicit OpenType GDEF glyph class. Omitted means infer from anchors and Unicode. */
  category?: GlyphCategory | undefined;
  /** Corrections of the hints at single sizes. */
  nudges?: HintNudge[] | undefined;
  /** A color label to keep track of the work, 1 to 6. */
  label?: number | undefined;
  note?: string;
  /** What the team says about the letter. */
  reviews?: ReviewThread[] | undefined;
  /** Optional raw Illustrator drawing preserved for lossless round-trip */
  sourceDrawing?: IllustratorDrawing;
  /** Per-master layer overrides keyed by master id */
  layers?: Record<string, GlyphLayer> | undefined;
}

export interface FontLineMetrics {
  hhea?: { ascender: number; descender: number; lineGap: number } | undefined;
  typo?: { ascender: number; descender: number; lineGap: number } | undefined;
  vhea?: { ascender: number; descender: number; lineGap: number } | undefined;
  /** `top` and `bottom` are how far the letters went over these when the font was opened. Only what goes further makes them larger. */
  win?: { ascent: number; descent: number; top?: number | undefined; bottom?: number | undefined } | undefined;
  useTypo?: boolean | undefined;
}

export interface FontVerticalMetrics {
  unitsPerEm: number;
  ascender: number;
  descender: number;
  capHeight: number;
  xHeight: number;
  baseline: number;
  italicAngle: number;
  lineGap: number;
  /** Separate table line metrics preserved from imported fonts or sources. */
  lines?: FontLineMetrics | undefined;
  underlinePosition?: number | undefined;
  underlineThickness?: number | undefined;
  strikeoutSize?: number | undefined;
  strikeoutPosition?: number | undefined;
  subscriptXSize?: number | undefined;
  subscriptYSize?: number | undefined;
  subscriptXOffset?: number | undefined;
  subscriptYOffset?: number | undefined;
  superscriptXSize?: number | undefined;
  superscriptYSize?: number | undefined;
  superscriptXOffset?: number | undefined;
  superscriptYOffset?: number | undefined;
}

/** A localized entry for the OpenType name table (language is BCP-47, e.g. "ja", "zh-Hans", "tr"). */
export interface LocalizedName {
  nameID: number;
  language: string;
  value: string;
}

export interface DesignAxis {
  tag: string;       // e.g. "wght", "wdth", "opsz", "slnt"
  name: string;      // e.g. "Weight"
  localizedNames?: Record<string, string> | undefined;
  min: number;
  default: number;
  max: number;
  /**
   * How the axis bends between its ends, as the avar table has it: pairs of
   * normalized values (-1 to 1), from the even scale of the axis to where the
   * design is. Master and instance locations are in axis values all the same.
   */
  map?: [from: number, to: number][] | undefined;
}

/** A height at which many letters end. Letters that end within it are set on one line of pixels. */
export interface AlignmentZone {
  /** Where flat letters end. */
  position: number;
  /** How far round ones go beyond it: negative below the letters, positive above. */
  overshoot: number;
}

/** What letters are hinted with. Values that are left out are measured. */
export interface MasterHinting {
  zones?: AlignmentZone[] | undefined;
  /** Thickness of level strokes, the usual one first. */
  horizontalStems?: number[] | undefined;
  verticalStems?: number[] | undefined;
  /** Up to this many pixels per em letters are hinted; 200 unless said otherwise. TrueType outlines. */
  largestSize?: number | undefined;
  /** Below this size the height of small letters is rounded up more often; 15 unless said otherwise. TrueType outlines. */
  roundUpBelow?: number | undefined;
  /** What the Private DICT of PostScript outlines says about zones; made from them unless said otherwise. */
  blueScale?: number | undefined;
  blueShift?: number | undefined;
  blueFuzz?: number | undefined;
}

/** A height of a letter that is set higher or lower at one size than its hints say. */
export interface HintNudge {
  /** In pixels per em. */
  size: number;
  /** The height in the default master, in units. */
  at: number;
  /** In pixels, up. */
  by: number;
}

export interface FontMaster {
  id: string;
  name: string;
  illustratorLayerName?: string;
  /** Further layers of the document that its letters are drawn on. */
  moreLayers?: string[] | undefined;
  location: Record<string, number>; // e.g. { wght: 400 }
  metrics: FontVerticalMetrics;
  /**
   * Kerning of its own. The default master's is that of the project; another
   * master without any lies between those that have some.
   */
  kerning?: KerningPair[] | undefined;
  verticalKerning?: KerningPair[] | undefined;
  hinting?: MasterHinting | undefined;
}

export interface KerningPair {
  left: string;   // glyph name or @MMK_L_class
  right: string;  // glyph name or @MMK_R_class
  value: number;  // horizontal adjustment in UPM
  exception?: boolean;
}

export interface KerningClasses {
  left: Record<string, string[]>;  // e.g. { "@MMK_L_A": ["A", "Aacute", "Agrave"] }
  right: Record<string, string[]>;
}

export interface OpenTypeFeatureSpec {
  tag: string;
  title: string;
  enabled: boolean;
  autoGenerate: boolean;
  code: string;
}

/** A Unicode Variation Sequence entry mapped in cmap format 14. */
export interface VariationSequence {
  base: number;
  selector: number;
  /** Target glyph name; omitted or null selects the default UVS list. */
  glyph?: string | null | undefined;
}

export interface FontInstance {
  name: string;          // style name, e.g. "SemiBold"
  localizedNames?: Record<string, string> | undefined;
  postscriptName?: string;
  location: Record<string, number>; // axis tag -> user value
}

/**
 * Kerning group naming: left classes use the `@MMK_L_` or `public.kern1.`
 * prefix, right classes use `@MMK_R_` or `public.kern2.`. Any pair side that
 * is not a known class name is a glyph name.
 * Resolution priority: glyph-glyph > glyph-class > class-glyph > class-class.
 */
export interface FontProject {
  schemaVersion: "1.0";
  id: string;
  familyName: string;
  styleName: string;
  postscriptName: string;
  /** usWeightClass, 1 to 1000. Without it the weight follows from the style name. */
  weightClass?: number | undefined;
  /** usWidthClass, 1 (ultra-condensed) to 9 (ultra-expanded). Without it the width follows from the style name. */
  widthClass?: number | undefined;
  versionMajor: number;
  versionMinor: number;
  designer?: string;
  designerURL?: string;
  manufacturer?: string;
  manufacturerURL?: string;
  copyright?: string;
  trademark?: string;
  license?: string;
  licenseURL?: string;
  vendorID?: string;
  /** What a document may do with the font (OS/2 fsType): 0 installable, 2 none, 4 preview and print, 8 editable. */
  embedding?: number | undefined;
  /** The font is for text from top to bottom, too, as in Chinese, Japanese and Korean: it gets `vhea` and `vmtx`. */
  verticalText?: boolean | undefined;
  /** Localized name table entries outside default US English. */
  localizedNames?: LocalizedName[] | undefined;
  /** The ten PANOSE numbers. */
  panose?: number[] | undefined;
  /** OS/2 sFamilyClass: `(classID << 8) | subclassID`. */
  familyClass?: number | undefined;
  /** OS/2 ulUnicodeRange bit indices (0..122). */
  unicodeRanges?: number[] | undefined;
  /** OS/2 ulCodePageRange bit indices (0..63). */
  codePageRanges?: number[] | undefined;
  description?: string;
  sampleText?: string;
  note?: string;
  instances?: FontInstance[] | undefined;
  /** Explicit glyph order for export; defaults to `.notdef`, `space`, then insertion order */
  glyphOrder?: string[] | undefined;
  metrics: FontVerticalMetrics;
  axes: DesignAxis[];
  masters: FontMaster[];
  /** The master that is worked on. */
  activeMasterId: string;
  /** The master whose letters are on the artboards of the document; the default one unless said otherwise. */
  artboardMasterId?: string | undefined;
  glyphs: Record<string, GlyphData>;
  kerning: KerningPair[];
  kerningClasses: KerningClasses;
  verticalKerning?: KerningPair[] | undefined;
  verticalKerningClasses?: KerningClasses | undefined;
  features: OpenTypeFeatureSpec[];
  variationSequences?: VariationSequence[] | undefined;
  rawFeaHeader?: string | undefined;
}

export type QASeverity = "error" | "warning" | "info";

export interface QADiagnostic {
  code:
    | "OPEN_CONTOUR"
    | "WRONG_WINDING"
    | "MISSING_EXTREMA"
    | "ZERO_LENGTH_SEGMENT"
    | "NEGATIVE_ADVANCE"
    | "MASTER_CONTOUR_MISMATCH"
    | "MASTER_NODE_MISMATCH"
    | "MASTER_SEGMENT_MISMATCH"
    | "MASTER_ANCHOR_MISMATCH"
    | "MISSING_COMPONENT_BASE"
    | "SELF_INTERSECTION"
    | "OFF_GRID"
    | "EMPTY_GLYPH"
    | "KINK"
    | "LONG_HANDLE"
    | "MASTER_KINK"
    | "SMART_MISMATCH"
    | "DUPLICATE_UNICODE";
  severity: QASeverity;
  glyphName: string;
  contourIndex?: number;
  nodeIndex?: number;
  message: string;
}

export type IllustratorThemeId =
  | "darkest"
  | "medium-dark"
  | "medium-light"
  | "lightest";

export interface IllustratorDocumentStatus {
  connected: boolean;
  appVersion?: string;
  documentName?: string;
  artboardName?: string;
  artboardBounds?: [number, number, number, number];
  selectionCount: number;
  layers: string[];
  guidesFound: Record<string, number>;
}

export interface BridgeRequest {
  id: string;
  method:
    | "illustrator.status"
    | "illustrator.pullSelection"
    | "illustrator.pushGlyph"
    | "illustrator.syncGuides"
    | "illustrator.pullArtboards"
    | "illustrator.createGlyphArtboards"
    | "panel.getProject"
    | "panel.getProjectStart"
    | "panel.getProjectPart"
    | "panel.setProject"
    | "panel.drawFont"
    | "panel.drawFontStart"
    | "panel.drawFontPart"
    | "panel.drawFontFinish"
    | "panel.notifyProjectUpdated";
  params?: Record<string, unknown> | undefined;
}

export interface BridgeResponse {
  id: string;
  ok: boolean;
  result?: unknown;
  error?: string;
}
