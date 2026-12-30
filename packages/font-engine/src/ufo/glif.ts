/** GLIF 2 glyph files. */
import type { GlyphAnchor, GlyphComponent, GlyphContour, GlyphData, GlyphNode } from "@ductus/shared";
import { codepointForGlyphName } from "../glyph-names.js";
import { formatNumber, parseNumber, parseXml, xmlAttributes, xmlEscape, type XmlNode } from "./xml.js";

type GlifSource = Pick<GlyphData, "name" | "unicode" | "unicodes" | "advanceWidth" | "contours" | "anchors" | "components" | "note" | "advanceHeight" | "verticalOrigin" | "label">;

const LABEL_RGB: readonly [id: number, r: number, g: number, b: number][] = [
  [1, 214 / 255, 137 / 255, 58 / 255],
  [2, 201 / 255, 177 / 255, 60 / 255],
  [3, 92 / 255, 158 / 255, 99 / 255],
  [4, 75 / 255, 134 / 255, 192 / 255],
  [5, 139 / 255, 111 / 255, 190 / 255],
  [6, 140 / 255, 140 / 255, 140 / 255],
];

const formatChannel = (v: number) => String(Math.round(v * 1000) / 1000);

function labelToMarkColor(label: number | undefined): string | undefined {
  const entry = LABEL_RGB.find(([id]) => id === label);
  return entry ? `${formatChannel(entry[1])},${formatChannel(entry[2])},${formatChannel(entry[3])},1` : undefined;
}

function markColorToLabel(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const parts = value.split(",").map((part) => parseFloat(part.trim()));
  if (parts.length < 3 || !parts.slice(0, 3).every(Number.isFinite)) return undefined;
  const [r, g, b] = parts;
  let bestId: number | undefined;
  let bestDist = Infinity;
  for (const [id, lr, lg, lb] of LABEL_RGB) {
    const dist = Math.hypot(r - lr, g - lg, b - lb);
    if (dist < bestDist) {
      bestDist = dist;
      bestId = id;
    }
  }
  return bestDist <= 0.35 ? bestId : undefined;
}

export function renderGlifXml(glyph: GlifSource): string {
  const codepoints = [glyph.unicode, ...(glyph.unicodes ?? [])].filter((cp) => cp !== null && cp !== undefined);
  const markColor = labelToMarkColor(glyph.label);
  const libEntries = [
    ...(glyph.verticalOrigin === undefined ? [] : [`<key>public.verticalOrigin</key><integer>${Math.round(glyph.verticalOrigin)}</integer>`]),
    ...(markColor ? [`<key>public.markColor</key><string>${markColor}</string>`] : []),
  ];
  const lines = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<glyph${xmlAttributes({ name: glyph.name, format: "2" })}>`,
    `  <advance${xmlAttributes({ width: formatNumber(glyph.advanceWidth), height: glyph.advanceHeight === undefined ? undefined : formatNumber(glyph.advanceHeight) })}/>`,
    ...[...new Set(codepoints)].map((cp) => `  <unicode hex="${cp.toString(16).toUpperCase().padStart(4, "0")}"/>`),
    ...glyph.anchors.map(({ x, y, name }) => `  <anchor${xmlAttributes({ x: formatNumber(x), y: formatNumber(y), name })}/>`),
    `  <outline>`,
    ...glyph.components.map((component) => `    <component${xmlAttributes(componentAttributes(component))}/>`),
    ...glyph.contours.filter(({ nodes }) => nodes.length > 0).flatMap(contourLines),
    `  </outline>`,
    ...(glyph.note ? [`  <note>${xmlEscape(glyph.note)}</note>`] : []),
    ...(libEntries.length === 0 ? [] : [`  <lib><dict>${libEntries.join("")}</dict></lib>`]),
    `</glyph>`,
  ];
  return `${lines.join("\n")}\n`;
}

/** The transform of a component, without the values that GLIF takes when they are missing. */
function componentAttributes(component: GlyphComponent): Record<string, string | undefined> {
  const unless = (standard: number, value: number = standard) => (value === standard ? undefined : formatNumber(value));
  return {
    base: component.baseGlyph,
    xScale: unless(1, component.xScale),
    xyScale: unless(0, component.xyScale),
    yxScale: unless(0, component.yxScale),
    yScale: unless(1, component.yScale),
    xOffset: unless(0, component.xOffset),
    yOffset: unless(0, component.yOffset),
  };
}

function contourLines({ closed, nodes }: GlyphContour): string[] {
  const segments = nodes.flatMap((node, i) => {
    if (i === 0 && !closed) return [pointLine(node.x, node.y, "move")];
    return segmentLines(nodes[(i - 1 + nodes.length) % nodes.length], node);
  });
  return [`    <contour>`, ...segments, `    </contour>`];
}

/** The off-curve points between two nodes, and the second node. */
function segmentLines(from: GlyphNode, to: GlyphNode): string[] {
  const end = (type: string) => pointLine(to.x, to.y, type, to.smooth);
  if (from.degree === 3) return [pointLine(from.outX, from.outY), pointLine(to.inX, to.inY), end("curve")];
  if (from.degree === 2) return [pointLine(from.outX, from.outY), end("qcurve")];
  return [end("line")];
}

function pointLine(x: number, y: number, type?: string, smooth = false): string {
  return `      <point${xmlAttributes({ x: formatNumber(x), y: formatNumber(y), type, smooth: smooth ? "yes" : undefined })}/>`;
}

/** Null when `xml` is not a glyph. `fallbackName` is for files that do not name theirs. */
export function parseGlifXml(xml: string, fallbackName: string, skipped?: Set<string>): GlyphData | null {
  const root = parseXml(xml);
  if (root?.tag !== "glyph") return null;
  const elements = (tag: string) => root.children.filter((child) => child.tag === tag);
  const drawn = (tag: string) => elements("outline").flatMap(({ children }) => children.filter((child) => child.tag === tag));

  if (skipped && elements("guideline").length > 0) skipped.add("Guidelines");
  const name = root.attrs.name || fallbackName;
  const codepoints = elements("unicode")
    .map(({ attrs }) => parseInt(attrs.hex ?? "", 16))
    .filter((cp) => cp >= 0 && cp <= 0x10ffff);
  const [unicode = codepointForGlyphName(name), ...unicodes] = codepoints;
  const height = elements("advance").pop()?.attrs.height;
  const [library] = elements("lib").flatMap(({ children }) => children.filter(({ tag }) => tag === "dict"));
  let verticalOrigin: number | undefined;
  let label: number | undefined;
  if (library) {
    for (let i = 0; i + 1 < library.children.length; i++) {
      if (library.children[i].tag !== "key") continue;
      const key = library.children[i].text.trim();
      const val = library.children[i + 1];
      i++;
      if (key === "public.verticalOrigin") verticalOrigin = parseNumber(val?.text);
      else if (key === "public.markColor") {
        label = markColorToLabel(val?.text);
        if (label === undefined) skipped?.add("Colors of glyphs that no label comes close to");
      }
      else skipped?.add("Data of other tools");
    }
  }
  const note = elements("note").pop()?.text.trim();
  return {
    name,
    unicode,
    ...(unicodes.length > 0 && { unicodes }),
    ...(unicode !== null && { character: String.fromCodePoint(unicode) }),
    status: "draft",
    advanceWidth: parseNumber(elements("advance").pop()?.attrs.width),
    ...(height !== undefined && { advanceHeight: parseNumber(height) }),
    ...(verticalOrigin !== undefined && { verticalOrigin }),
    ...(label !== undefined && { label }),
    contours: drawn("contour").flatMap((contour) => parseContour(contour) ?? []),
    anchors: elements("anchor").flatMap(({ attrs }): GlyphAnchor[] =>
      attrs.name ? [{ name: attrs.name, x: parseNumber(attrs.x), y: parseNumber(attrs.y) }] : []
    ),
    components: drawn("component").flatMap(({ attrs }) => (attrs.base ? [parseComponent(attrs.base, attrs)] : [])),
    ...(note && { note }),
  };
}

/** Matrix attributes of a component with the values they have when left out. */
const COMPONENT_MATRIX = { xScale: 1, yScale: 1, xyScale: 0, yxScale: 0 };

function parseComponent(baseGlyph: string, attrs: Record<string, string>): GlyphComponent {
  const component: GlyphComponent = { baseGlyph, xOffset: parseNumber(attrs.xOffset), yOffset: parseNumber(attrs.yOffset) };
  for (const [field, identity] of Object.entries(COMPONENT_MATRIX)) {
    const value = attrs[field];
    if (value !== undefined) component[field as keyof typeof COMPONENT_MATRIX] = parseNumber(value, identity);
  }
  return component;
}

interface GlifPoint {
  x: number;
  y: number;
  /** Undefined for an off-curve point. */
  type: string | undefined;
  smooth: boolean;
}

/** An on-curve point and the off-curve points between it and the one before. */
interface GlifSegment {
  point: GlifPoint;
  offCurves: GlifPoint[];
}

const onCurveBetween = (a: GlifPoint, b: GlifPoint): GlifPoint => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, type: "qcurve", smooth: true });

/**
 * The points with the on-curve ones that quadratic curves leave out: between
 * two off-curve points of a `qcurve` lies one halfway, and a closed contour
 * of off-curve points alone has one between its last and its first.
 */
function withImpliedPoints(points: GlifPoint[]): GlifPoint[] {
  const n = points.length;
  if (n === 0) return points;
  const isOff = ({ type }: GlifPoint) => type === undefined;
  const nextOnType: (string | undefined)[] = new Array(n);
  let lastOnType: string | undefined;
  for (let i = n - 1; i >= 0; i--) {
    if (!isOff(points[i])) {
      lastOnType = points[i].type;
      nextOnType[i] = lastOnType;
    }
  }
  if (lastOnType === undefined) {
    // All points are off-curve; insert an implied on-curve between last and first.
    const implied = onCurveBetween(points[n - 1], points[0]);
    const out: GlifPoint[] = [implied];
    for (let i = 0; i < n; i++) {
      out.push(points[i]);
      if (i + 1 < n) out.push(onCurveBetween(points[i], points[i + 1]));
    }
    return out;
  }
  let wrapType: string | undefined = lastOnType;
  for (let i = n - 1; i >= 0; i--) {
    if (!isOff(points[i])) wrapType = points[i].type;
    else nextOnType[i] = wrapType;
  }
  const out: GlifPoint[] = [];
  for (let i = 0; i < n; i++) {
    const point = points[i];
    out.push(point);
    const next = points[(i + 1) % n];
    if (isOff(point) && isOff(next) && nextOnType[i] === "qcurve") {
      out.push(onCurveBetween(point, next));
    }
  }
  return out;
}

function parseContour(element: XmlNode): GlyphContour | null {
  const points = withImpliedPoints(
    element.children
      .filter(({ tag }) => tag === "point")
      .map(({ attrs }): GlifPoint => {
        const type = attrs.type && attrs.type !== "offcurve" ? attrs.type : undefined;
        return { x: parseNumber(attrs.x), y: parseNumber(attrs.y), type, smooth: attrs.smooth === "yes" };
      })
  );
  const closed = points[0]?.type !== "move";
  const segments: GlifSegment[] = [];
  let offCurves: GlifPoint[] = [];
  for (const point of points) {
    if (point.type === undefined) {
      offCurves.push(point);
      continue;
    }
    segments.push({ point, offCurves });
    offCurves = [];
  }
  if (segments.length === 0) return null;
  // Off-curve points at the end of a closed contour belong to the segment into its first point.
  if (closed) segments[0].offCurves.unshift(...offCurves);

  const nodes = segments.map(({ point: { x, y, smooth } }): GlyphNode => ({
    x,
    y,
    inX: x,
    inY: y,
    outX: x,
    outY: y,
    degree: 1,
    ...(smooth && { smooth }),
  }));
  segments.forEach(({ point, offCurves: controls }, i) => {
    if (i === 0 && !closed) return;
    const from = nodes[(i - 1 + nodes.length) % nodes.length];
    const degree = point.type === "curve" && controls.length >= 2 ? 3 : point.type === "qcurve" && controls.length >= 1 ? 2 : 1;
    if (degree === 1) return;
    const first = controls[0];
    const last = controls[controls.length - 1];
    from.degree = degree;
    [from.outX, from.outY] = [first.x, first.y];
    [nodes[i].inX, nodes[i].inY] = [last.x, last.y];
  });
  return { closed, nodes };
}
