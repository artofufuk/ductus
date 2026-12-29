/** Reads compiled glyf records back as the points that gvar moves. */
import type { GlyphData } from "@ductus/shared";
import type { VerticalPlace } from "../tables/vertical.js";
import type { TrueTypeOutlines } from "../glyphs/glyf.js";
import { Cursor, readSimplePoints, viewOf } from "../glyphs/records.js";

export interface GlyphPoints {
  /** x0, y0, x1, y1, ... with the four phantom points last. */
  coords: number[];
  /** Last point of each contour (each component of a composite counts as one). */
  endPts: number[];
  /** Everything that must match between masters: contour ends, on-curve flags, components. */
  structure: string;
}

/** Points at the end of every gvar glyph: the horizontal and vertical origins and advances. */
export const PHANTOM_POINTS = 4;

/** The advance width, as the distance between the first two phantom points. */
export function advanceOf({ coords }: GlyphPoints): number {
  const origin = coords.length - PHANTOM_POINTS * 2;
  return coords[origin + 2] - coords[origin];
}

const COMPONENT_MORE = 0x0020;
/** F2Dot14 values of a component's transform, by its flag. */
const TRANSFORM_VALUES = [
  [0x0008, 1],
  [0x0040, 2],
  [0x0080, 4],
] as const;

function readSimple(cursor: Cursor, contourCount: number): GlyphPoints {
  const { xs, ys, onCurve, endPts } = readSimplePoints(cursor, contourCount);
  return {
    coords: xs.flatMap((x, i) => [x, ys[i]]),
    endPts,
    structure: `simple ${endPts.join(",")} ${onCurve.map(Number).join("")}`,
  };
}

/** Components as the static compiler writes them, with 16-bit offsets. Each offset is a point to gvar. */
function readComposite(cursor: Cursor): GlyphPoints {
  const coords: number[] = [];
  const components: string[] = [];
  for (let more = true; more; ) {
    const flags = cursor.uint16();
    const base = cursor.uint16();
    coords.push(cursor.int16(), cursor.int16());
    const [, count] = TRANSFORM_VALUES.find(([flag]) => flags & flag) ?? [0, 0];
    components.push([base, ...Array.from({ length: count }, () => cursor.int16())].join(","));
    more = (flags & COMPONENT_MORE) !== 0;
  }
  return { coords, endPts: components.map((_, i) => i), structure: `composite ${components.join(";")}` };
}

/** The points of every glyph, in glyph ID order. */
export function readGlyphPoints({ glyphs, glyf, loca, hmtx, numberOfHMetrics }: TrueTypeOutlines, placeOf?: (glyph: GlyphData) => VerticalPlace): GlyphPoints[] {
  const [glyfView, locaView, hmtxView] = [glyf, loca, hmtx].map(viewOf);
  return glyphs.map(({ gid, glyph }) => {
    const start = locaView.getUint32(gid * 4);
    const end = locaView.getUint32(gid * 4 + 4);
    let points: GlyphPoints = { coords: [], endPts: [], structure: "empty" };
    let xMin = 0;
    if (end > start) {
      const contourCount = glyfView.getInt16(start);
      xMin = glyfView.getInt16(start + 2);
      const cursor = new Cursor(glyfView, start + 10);
      points = contourCount >= 0 ? readSimple(cursor, contourCount) : readComposite(cursor);
    }
    const advance = hmtxView.getUint16(Math.min(gid, numberOfHMetrics - 1) * 4);
    const lsb =
      gid < numberOfHMetrics
        ? hmtxView.getInt16(gid * 4 + 2)
        : hmtxView.getInt16(numberOfHMetrics * 4 + (gid - numberOfHMetrics) * 2);
    const origin = xMin - lsb;
    points.coords.push(origin, 0, origin + advance, 0);
    const vertical = placeOf?.(glyph);
    points.coords.push(0, vertical ? vertical.origin : 0, 0, vertical ? vertical.origin - vertical.height : 0);
    return points;
  });
}
