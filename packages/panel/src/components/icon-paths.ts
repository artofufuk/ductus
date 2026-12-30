/**
 * The icons of the panel, as path data.
 *
 * One unit is one pixel. A line is 1 px wide and runs through the middle of a
 * pixel (x.5), so that it is sharp on every screen; filled shapes keep to whole
 * units. Ends are flat, and solid parts have corners of half a pixel at most. These
 * measures are those of Illustrator's own icons; the drawings are not.
 *
 * Tool icons are drawn in a 13 px box around the pixel at (6, 6), with the art
 * in 1 to 12 and 0 to 13 for what has to stick out. Field icons, which stand
 * before a number like those of the Character panel, have a 17 px box around
 * the pixel at (8, 8). An icon is never scaled: a larger or smaller size only
 * changes the margin. Its art lies in the exact middle of the box, from left to
 * right and from top to bottom: test/icons.test.mjs measures it.
 *
 * What the parts mean:
 *   small square    an anchor point
 *   dashed line     a guide, or a metric that the icon is not about
 *   solid triangle  a direction or a distance
 */
export interface IconDrawing {
  /** Lines, 1 px wide. */
  line?: string;
  /** Lines dashed 2 px on, 1 px off. */
  dash?: string;
  /** Lines dashed evenly around a circle of radius 4.5. */
  dots?: string;
  fill?: string;
}

/** A serif T with a stem of 3 px, so that an odd width has it in the middle. */
const T = (x: number, y: number, width: number, height: number) =>
  `M${x} ${y}h${width}v3h-1c-.1-1.3-.6-2-1.8-2H${x + (width + 3) / 2}v${height - 2}h1v1h-5v-1h1V${y + 1}H${x + 2.8}c-1.2 0-1.7.7-1.8 2h-1z`;
/** One of 7 x 8, to be placed with a moveto. */
const SMALL_T = "h7v2h-1c-.1-.7-.4-1-1-1h-1v6h1v1h-3v-1h1v-6h-1c-.6 0-.9.3-1 1h-1z";
/**
 * A solid sans-serif A, as Illustrator has it in the icons of its Character
 * panel: `x` is its left edge, `y` its foot, `stem` how thick it is, and `bar`
 * from where to where above the foot its bar goes.
 */
const A = (x: number, y: number, width: number, height: number, stem: number, ends = [height * 0.24, height * 0.24 + stem * 0.8]) => {
  const n = (v: number) => +v.toFixed(2);
  const slope = (width - stem) / 2 / height;
  const thick = stem * 1.02;
  const [bar, barTop] = ends;
  const middle = x + width / 2;
  const inside = (up: number) => n(x + thick + up * slope);
  const across = (up: number) => n(x + width - thick - up * slope);
  const peak = (middle - x - thick) / slope;
  return (
    `M${n(x)} ${n(y)}L${n(middle - stem / 2)} ${n(y - height)}H${n(middle + stem / 2)}L${n(x + width)} ${n(y)}H${across(0)}` +
    `L${across(bar)} ${n(y - bar)}H${inside(bar)}L${inside(0)} ${n(y)}zM${inside(barTop)} ${n(y - barTop)}H${across(barTop)}L${n(middle)} ${n(y - peak)}z`
  );
};
/** A solid V to go with it, by the left end of its top. */
const V = (x: number, y: number, width: number, height: number, stem: number) => {
  const n = (v: number) => +v.toFixed(2);
  const [middle, thick] = [x + width / 2, stem * 1.05];
  const inner = height - (stem / 2) * ((2 * height) / (width - stem));
  return `M${n(x)} ${n(y)}H${n(x + thick)}L${n(middle)} ${n(y + inner)}L${n(x + width - thick)} ${n(y)}H${n(x + width)}L${n(middle + stem / 2)} ${n(y + height)}H${n(middle - stem / 2)}z`;
};
/** A solid a with two stories to go with it, 5 x 6, from 8 to 13 and with its foot at 11. */
const SMALL_A =
  "M13 11h-1.4v-.8q-.6.8-1.7.8Q8 11 8 9.3 8 7.4 10.4 7.4h1.2V7q0-1-1.2-1-.9 0-1.6.5l-.5-1Q9.3 5 10.6 5 13 5 13 7zM11.6 8.4h-1q-1.2 0-1.2.8 0 .8.8.8 1.4 0 1.4-1.2z";
/** A solid box with corners of half a pixel, as Illustrator has them. */
const box = (x: number, y: number, w: number, h: number) =>
  `M${x + 0.5} ${y}h${w - 1}q.5 0 .5.5v${h - 1}q0 .5-.5.5h-${w - 1}q-.5 0-.5-.5v-${h - 1}q0-.5.5-.5z`;
/** An anchor point, by its top left corner. */
const node = (x: number, y: number) => box(x, y, 3, 3);
/** A ring of radius `r` around (x, y), to be filled: the inner circle runs the other way. */
const ring = (x: number, y: number, outer: number, inner: number) =>
  `M${x - outer} ${y}a${outer} ${outer} 0 0 1 ${2 * outer} 0a${outer} ${outer} 0 0 1-${2 * outer} 0z` +
  `M${x - inner} ${y}a${inner} ${inner} 0 0 0 ${2 * inner} 0a${inner} ${inner} 0 0 0-${2 * inner} 0z`;
/** Two hollow anchor points with a segment between them. */
const SEGMENT = "M1.5 2.5h2v2h-2zM9.5 2.5h2v2h-2zM4 3.5h5";
const EYE = "M.3 6.5C3.3 1.3 9.7 1.3 12.7 6.5 9.7 11.7 3.3 11.7.3 6.5z";
const LENS = "M9.5 5.5a4 4 0 1 1-8 0 4 4 0 0 1 8 0z";
const LENS_HANDLE = "M9.3 8.2l2.5 2.5q.4.4 0 .8l-.3.3q-.4.4-.8 0L8.2 9.3z";
/** The body of a padlock, with the keyhole left out. */
const PADLOCK = `${box(2, 6, 9, 6)}M6 8v2h1V8z`;

export const TOOL_ICONS = {
  // the font
  // a table of characters, one of which is chosen
  unicode: { line: "M1.5 1.5h10v10h-10zM4.5 2v9M8.5 2v9M2 4.5h9M2 8.5h9", fill: "M5 5h3v3H5z" },
  // figures, and one text in growing sizes
  figures: { line: "M2.5 2v8M1.2 3.5h1.3M1 10.5h3M7 4.7q0-2.2 2.2-2.2t2.3 2q0 1.4-1.5 2.9L7 10.5h5" },
  waterfall: { fill: "M1 1h5v1H1zM1 4h8v2H1zM1 8h11v4H1z" },
  plus: { line: "M2 1.5h9q.5 0 .5.5v9q0 .5-.5.5H2q-.5 0-.5-.5V2q0-.5.5-.5zM6.5 4v5M4 6.5h5" },
  sync: {
    line: "M2 6.5a4.5 4.5 0 0 1 7.9-3M11 6.5a4.5 4.5 0 0 1-7.9 3",
    fill: "M12 1v4.5H7.5zM1 12V7.5h4.5z"
  },
  typeTool: { fill: "M1 1h11v3.4h-1.2q-.1-1.6-1.6-1.6H8v7.4h1.5V12h-6v-1.8H5V2.8H3.8q-1.5 0-1.6 1.6H1z" },
  stageType: { line: "M11.5 1v11M10 .5h1l.5.5.5-.5h1M10 12.5h1l.5-.5.5.5h1", fill: "M0 2h9v3H8q-.1-1.4-1.3-1.4H6v6.8h1V12H2v-1.6h1V3.6h-.7Q1.1 3.6 1 5H0z" },
  save: { line: "M3.5 7.5h-2v4h10v-4h-2M6.5 1v4", fill: "M6.5 8.5L3.3 4.8h6.4z" },
  open: { line: "M1.5 11.5V2q0-.5.5-.5h3l1.5 2H10q.5 0 .5.5v1.5M1.5 11.5h8l2-6h-8z" },
  export: { line: "M7.5 4V2q0-.5-.5-.5H2q-.5 0-.5.5v9q0 .5.5.5h5q.5 0 .5-.5V9M4 6.5h5", fill: "M12 6.5L8.5 4v5z" },
  info: { line: "M11.5 6.5a5 5 0 1 1-10 0 5 5 0 0 1 10 0zM5 5.5h2M5 9.5h3M6.5 6v3", fill: "M5.9 3h1.3v1.3H5.9z" },
  // a remark
  notes: { line: "M1.5 1.5h10v8h-4l-2 2h-1v-2h-3z", fill: "M4 4h5v1H4zM4 6h4v1H4z" },
  problems: { fill: "M5.8 1.55q.7-1.1 1.4 0l5.4 9.25q.5 1.2-.7 1.2H1.1q-1.2 0-.7-1.2zM5.7 4v4h1.6V4zM5.7 9v1.5h1.6V9z" },

  // glyphs
  outline: {
    line: "M1.5 10c0-5.2 2-8.5 5-8.5s5 3.3 5 8.5M1 1.5h11",
    fill: `${node(5, 0)}${node(0, 10)}${node(10, 10)}M2 1.5a1 1 0 1 1-2 0 1 1 0 0 1 2 0zM13 1.5a1 1 0 1 1-2 0 1 1 0 0 1 2 0z`
  },
  anchors: { line: "M4.5.5h4v3h-4z", fill: A(2.2, 13, 8.6, 8.6, 1.7) },
  accents: { fill: `${A(2.2, 13, 8.6, 9.4, 1.7)}M8.2 0h2L7.4 2.5H6z` },
  alternates: { fill: "M2.2 5H1V3.8h1.2q0-2.8 3.8-2.8h2.4q2.2 0 2.2 1.5 0 .8-.9.8T8.8 2.6q0-.5-1-.5H6.4Q4 2.1 4 3.8h6.4v7.1h1.7V12H7.3v-1.1h1.3V5H4v5.9h1.4V12H.9v-1.1h1.3z" },
  openType: { fill: "M8.15.8c2.6.3 3.7 2.6 3 5.8-.8 3.8-3.4 6-6.2 5.6-2.6-.3-3.8-2.6-3.1-5.8C2.65 2.6 5.25.4 8.15.8zM7.95 2C6.05 1.8 4.45 3.7 3.75 6.8c-.6 2.7 0 4 1.3 4.2 1.9.2 3.5-1.7 4.2-4.8.6-2.7 0-4-1.3-4.2z" },
  masters: { line: "M0 10.5h2M7 10.5h6M.5.5h4M2.5 1v5", fill: `M6 0h7v2.5h-2V6H8V2.5H6z${ring(4.5, 10.5, 2.5, 1.5)}` },
  proof: { fill: `${A(0, 11, 7.6, 9, 1.6, [2, 3])}${SMALL_A}` },
  rows: { line: "M5 2.5h7M5 6.5h7M5 10.5h7", fill: "M1 1.5h2v2H1zM1 5.5h2v2H1zM1 9.5h2v2H1z" },
  columns: { line: "M.5 1.5h12v10H.5zM4.5 2v9M8.5 2v9" },
  sort: { line: "M10.5 1v7", fill: `M10.5 12L8 8h5z${box(0, 1, 4, 2)}${box(0, 5, 6, 2)}${box(0, 9, 7, 2)}` },

  // spacing and kerning
  spacing: { line: "M1.5 1v11M11.5 1v11M5 6.5h3", fill: "M2.5 6.5L6 4v5zM10.5 6.5L7 4v5z" },
  metrics: { line: "M.5 1v11M12.5 1v11M9.5 6.5a3 3 0 1 1-6 0 3 3 0 0 1 6 0z" },
  sidebearings: { line: "M4.5 3.5h4v6h-4z", dash: "M1.5 1v11M11.5 1v11" },
  equalize: { line: "M1.5 1v11M11.5 1v11M2 6.5h9", fill: box(4, 4, 5, 5) },
  autoSpace: { line: "M2.5 0v3M10.5 0v3M3 1.5h7", fill: `${box(0, 4, 5, 9)}${box(8, 4, 5, 9)}` },
  kerning: { line: "M8.1.17L5 8.6M5 11.5h7", fill: `${V(0, 0.6, 5.6, 7.4, 1.3)}${A(7.4, 8.4, 5.6, 7.4, 1.3)}M2 11.5L5 10v3z` },
  autoKern: { line: "M0 11.5h3M10 11.5h3", fill: `${V(0, 0, 6.2, 8, 1.4)}${A(6.8, 8, 6.2, 8, 1.4)}M6 11.5L3 10v3zM7 11.5l3-1.5v3z` },
  applyKeys: { line: "M2 4.5h9M2 8.5h9" },
  kernStage: { line: "M.5 1.5h12v10H.5zM1 7.5h11" },
  kernStageOpen: { line: "M.5 1.5h12v10H.5z", fill: "M1 7h11v4.5H1z" },

  // the kerning stage
  previous: { line: "M8.78 2.3L4.58 6.5l4.2 4.2" },
  next: { line: "M4.22 2.3l4.2 4.2-4.2 4.2" },
  eye: { fill: `${EYE}M3.7 6.5a2.8 2.8 0 0 0 5.6 0a2.8 2.8 0 0 0-5.6 0zM8.2 6.5a1.7 1.7 0 1 1-3.4 0 1.7 1.7 0 0 1 3.4 0z` },
  eyeOff: { line: "M.6 6.5C3.4 1.8 9.6 1.8 12.4 6.5 9.6 11.2 3.4 11.2.6 6.5zM1.5 1L11.5 12" },
  flipOver: { fill: "M1.8 1.5h1.8l.9 2.4h4l.9-2.4h1.8L7.4 11.5H5.6zM5.1 5.3h2.8L6.5 9.4z" },
  blur: { dots: "M11 6.5a4.5 4.5 0 1 1-9 0 4.5 4.5 0 0 1 9 0z", fill: "M8.5 6.5a2 2 0 1 1-4 0 2 2 0 0 1 4 0z" },
  textLeft: { line: "M1 2.5h11M1 4.5h7M1 6.5h11M1 8.5h7M1 10.5h11" },
  textCenter: { line: "M1 2.5h11M3 4.5h7M1 6.5h11M3 8.5h7M1 10.5h11" },
  textRight: { line: "M1 2.5h11M5 4.5h7M1 6.5h11M5 8.5h7M1 10.5h11" },
  // letters that belong together
  classes: { line: "M1.5 1.5h10v10h-10z", fill: "M3 4h2v5H3zM6 4h1v5H6zM8 4h2v5H8z" },
  // a letter in whole pixels
  hinting: { fill: "M1 1h3v11H1zM5 1h3v3H5zM9 5h3v7H9z", dash: "M8.5 1.5h3v3" },
  guides: { line: "M0 9.5h13", dash: "M1 3.5h11M8.5 1v11" },
  zoomOut: { line: `${LENS}M3 5.5h5`, fill: LENS_HANDLE },
  zoomIn: { line: `${LENS}M3 5.5h5M5.5 3v5`, fill: LENS_HANDLE },
  invert: { line: "M11.5 6.5a5 5 0 1 1-10 0 5 5 0 0 1 10 0z", fill: "M6.5 3a3.5 3.5 0 0 1 0 7z" },
  swap: { line: "M1 3.5h8M12 9.5H4", fill: "M12.5 3.5L9 1v5zM.5 9.5L4 7v5z" },
  reset: { line: "M3.5 6.5V5a3.5 3.5 0 0 1 7 0q0 1.9-1.2 3.4M1 11.5h11", fill: "M3.5 9.5L1 6h5z" },

  // outlines
  alignLeft: { line: "M1.5 0v13", fill: `${box(3, 2, 5, 4)}${box(3, 7, 9, 4)}` },
  alignCenter: { line: "M6.5 0v2M6.5 6v1M6.5 11v2", fill: `${box(4, 2, 5, 4)}${box(2, 7, 9, 4)}` },
  alignRight: { line: "M11.5 0v13", fill: `${box(5, 2, 5, 4)}${box(1, 7, 9, 4)}` },
  alignBaseline: { line: "M0 11.5h13", fill: `${box(2, 1, 4, 9)}${box(7, 5, 4, 5)}` },
  direction: { line: `${SEGMENT}M1 8.5h8`, fill: "M12 8.5L8 6v5z" },
  reverse: { line: `${SEGMENT}M12 8.5H4`, fill: "M1 8.5L5 6v5z" },
  extremes: { line: "M11.5 6.5a5 5 0 1 1-10 0 5 5 0 0 1 10 0z", fill: `${node(5, 0)}${node(5, 10)}${node(0, 5)}${node(10, 5)}` },
  grid: { line: "M4.5 0v13M8.5 0v13M0 4.5h13M0 8.5h13", fill: `${node(7, 3)}` },
  flipHorizontal: { line: "M.5 2.5v8l4-4z", dash: "M6.5 1v11", fill: "M13 1.5v10l-5-5z" },
  flipVertical: { line: "M2.5 12.5h8l-4-4z", dash: "M1 6.5h11", fill: "M1.5 0h10l-5 5z" },
  unite: { fill: "M1.5 1h7q.5 0 .5.5V4h2.5q.5 0 .5.5v7q0 .5-.5.5h-7q-.5 0-.5-.5V9H1.5Q1 9 1 8.5v-7q0-.5.5-.5z" },
  outlineStroke: { line: "M.7 9.3L9.3.7M3.7 12.3l8.6-8.6", dash: "M2.2 10.8l8.6-8.6" },
  simplify: { line: "M2.5 10C2.5 5.5 5.5 2.5 10 2.5", fill: `${node(1, 9)}${node(9, 1)}` },

  // masters
  metricLines: { line: "M0 8.5h13", dash: "M1 1.5h11M1 4.5h11M1 11.5h11" },
  textDown: { line: "M4.5 1v8M8.5 1v11M10.5 1v7", fill: "M4.5 12L2 8h5z" },
  label: { line: "M1.5 1.5h5.3l4.5 4.5q.4.4 0 .8l-4.5 4.5q-.4.4-.8 0L1.5 6.8z", fill: "M3 3h2v2H3z" },
  slantLetters: { line: "M5 1.5h7M1 11.5h7", fill: "M7.5 2h2.2L5.9 11H3.7z" },
  instance: { line: "M0 10.5h4M9 10.5h4M6.5 0v3", fill: `M6.5 6.5L3.5 3h6z${ring(6.5, 10.5, 2.5, 1.5)}` },

  // lists and forms
  search: { line: LENS, fill: LENS_HANDLE },
  copy: { fill: `${box(4, 4, 8, 8)}M1.5 1h6q.5 0 .5.5V3H3.5q-.5 0-.5.5V8H1.5Q1 8 1 7.5v-6q0-.5.5-.5z` },
  trash: { line: "M1 3.5h11M4.5 3V2q0-.5.5-.5h3q.5 0 .5.5v1M2.5 4l.4 6.6q.1.9 1 .9h5.2q.9 0 1-.9l.4-6.6M5.5 5.5v4M7.5 5.5v4" },
  check: { line: "M1.64 6.8L4.94 10l6.4-7.4" },
  checkAll: { line: "M4.5 4V1.5h7v7H9M1.5 4.5h7v7h-7zM3 8l1.7 1.7L7.5 6" },
  code: { line: "M4 2.8L.7 6.5 4 10.2M9 2.8l3.3 3.7L9 10.2M7.6 2L5.4 11" },
  lock: { line: "M4.5 6V3.5a2 2 0 0 1 4 0V6", fill: PADLOCK },
  unlock: { line: "M4.5 6V3.5a2 2 0 0 1 4 0", fill: PADLOCK },
  clear: { line: "M2.7 2.7l7.6 7.6M10.3 2.7l-7.6 7.6" },
  browser: { line: "M.5 1.5h12v10H.5zM1 4.5h11", fill: "M2 2.5h1v1H2zM4 2.5h1v1H4zM6 2.5h1v1H6z" },
  languages: { line: "M11.5 6.5a5 5 0 1 1-10 0 5 5 0 0 1 10 0zM1.5 6.5h10M6.5 1.5c-3 2.6-3 7.4 0 10M6.5 1.5c3 2.6 3 7.4 0 10" },
  detach: { line: "M7 2.5H2q-.5 0-.5.5v8q0 .5.5.5h8q.5 0 .5-.5V6.5M5.5 7.5l5-5", fill: "M7.5 1H12v4.5z" },
  close: { line: "M3.2 3.2l6.6 6.6M9.8 3.2L3.2 9.8" }
} satisfies Record<string, IconDrawing>;

export const FIELD_ICONS = {
  // sidebearings of straight, round and diagonal letters
  spacingStraight: { line: "M1.5 2v13M15.5 2v13M5.5 4v9M11.5 4v9M6 8.5h5" },
  spacingRound: { line: "M1.5 2v13M15.5 2v13M12.5 8.5a4 4 0 1 1-8 0 4 4 0 0 1 8 0z" },
  spacingDiagonal: { line: "M1.5 2v13M15.5 2v13M4.7 13l3.8-9.4 3.8 9.4M6 10.5h5" },
  delta: { line: "M8.5 2v9M4 6.5h9M4 14.5h9" },
  floor: { line: "M2 14.5h13M8.5 2v7", fill: "M8.5 13L5 8.5h7z" },
  bias: { line: "M8.5 2v13", fill: "M2 8.5L6 5v7zM15 8.5L11 5v7z" },
  keyLeft: { line: "M3.5 2v13M7 6.5h7M7 10.5h7" },
  keyRight: { line: "M13.5 2v13M3 6.5h7M3 10.5h7" },
  keyWidth: { line: "M1.5 2v13M15.5 2v13M5 6.5h7M5 10.5h7" },
  advance: { line: "M1.5 2v13M15.5 2v13M3 8.5h7", fill: "M14 8.5L9.5 5v7z" },

  // the shape of the outline
  stemsVertical: { fill: "M3 3h3v11H3zM11 3h3v11h-3zM6 8h5v1H6z" },
  stemsHorizontal: { fill: "M3 3h1v11H3zM13 3h1v11h-1zM4 7h9v3H4z" },
  kerning: { line: "M10.4 .7L6.4 10.8", fill: `${V(0, 1, 7.4, 9, 1.7)}${A(9.6, 10, 7.4, 9, 1.7)}M2 14L6 11.5v5zM15 14L11 11.5v5zM6 13.5h5v1H6z` },
  // what was measured: the arrows show from where to where
  stemWidth: { line: "M6.5 11v5M10.5 11v5", fill: "M6 1h5v8H6zM5 13.5L2 11v5zM12 13.5L15 11v5z" },
  stemHeight: { line: "M11 6.5h5M11 10.5h5", fill: "M1 6h8v5H1zM13.5 5L11 2h5zM13.5 12L11 15h5z" },
  contours: { line: "M8.5 1.5a7 7 0 1 1 0 14 7 7 0 0 1 0-14zM8.5 5.5a3 3 0 1 1 0 6 3 3 0 0 1 0-6z" },
  nodes: { line: "M3 13.5q0-10 11-10", fill: `${node(2, 12)}${node(12, 2)}${node(5, 5)}` },
  scaleHorizontal: { line: "M5 13.5h7", fill: `${T(3, 1, 11, 9)}M2 13.5L6 11v5zM15 13.5L11 11v5z` },
  scaleVertical: { line: "M3.5 5v7", fill: `${T(7, 3, 9, 11)}M3.5 1L6 5H1zM3.5 16L6 12H1z` },
  shear: { fill: "M6.5 3h8.8q.8 0 .4.8l-4.3 9.6q-.3.6-1 .6H1.7q-.8 0-.4-.8L5.5 3.6q.3-.6 1-.6z" },
  rotate: { line: "M15 14.5H2.94L11.2 2.28M11.5 14a9 9 0 0 0-3.6-7" },
  shiftHorizontal: { line: "M2.5 2v13M5 8.5h6", fill: "M15 8.5L11 5v7z" },
  shiftVertical: { line: "M2 14.5h13M8.5 12V6", fill: "M8.5 2L12 6H5z" },
  boxWidth: { line: "M1.5 2v13M15.5 2v13M6 8.5h5", fill: "M3 8.5l4-3v6zM14 8.5l-4-3v6z" },
  boxHeight: { line: "M2 1.5h13M2 15.5h13M8.5 6v5", fill: "M8.5 3l3 4h-6zM8.5 14l3-4h-6z" },
  markHorizontal: { line: "M4.5 15v-2a4 4 0 0 1 8 0v2", fill: `${node(7, 3)}M1.5 4.5L5 2v5zM15.5 4.5L12 2v5z` },
  markVertical: { line: "M2.5 16v-3a4 4 0 0 1 8 0v3", fill: `${node(5, 3)}M12.5 1L15 4.5h-5zM12.5 8.5L15 5h-5z` },

  // masters and vertical metrics: the solid line is the one that the field sets
  weight: { line: "M0 3.5h7M3.5 4v10", fill: "M8 3h9v3h-3v8h-3V6H8z" },
  em: { line: "M0 1.5h17M0 15.5h17M4.5 14V3.5l4 8 4-8V14" },
  ascender: { line: "M0 1.5h17M5.5 2v14M11.5 12.5a3 3 0 1 1-6 0 3 3 0 0 1 6 0z", dash: "M0 15.5h17" },
  capHeight: { line: "M0 2.5h17", dash: "M0 14.5h17", fill: T(3, 3, 11, 12) },
  xHeight: { line: "M0 4.5h17M5 5l7 7.5M12 5l-7 7.5", dash: "M0 12.5h17" },
  descender: { line: "M0 14.5h17M5.5 2v12M11.5 5.5a3 3 0 1 1-6 0 3 3 0 0 1 6 0z", dash: "M0 8.5h17" },
  italicAngle: { line: "M.65 15L5.35 3.5 10.05 15M2.5 10.5h5.7M10.85 2l5.5 13" },
  fontSize: { fill: `M0 7${SMALL_T}${T(8, 2, 9, 13)}` },
  tracking: { line: "M4 13.5h9", fill: "M1.5 1h14q.5 0 .5.5v9q0 .5-.5.5h-14q-.5 0-.5-.5v-9q0-.5.5-.5zM2 2.5l2.7 7h1.4l2.7-7H7.4L5.4 7.8 3.4 2.5zM8.2 9.5h1.4l.6-1.6h2.7l.6 1.6H15l-2.7-7h-1.4zM10.7 6.7l.9-2.5.9 2.5zM1 13.5L5 11v5zM16 13.5L12 11v5z" },
} satisfies Record<string, IconDrawing>;

export type ToolIconName = keyof typeof TOOL_ICONS;
export type FieldIconName = keyof typeof FIELD_ICONS;
