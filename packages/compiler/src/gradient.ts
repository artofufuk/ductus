/** Gradients of color fonts, wherever outlines are moved, mixed or compared. */
import type { Gradient, GlyphContour, Point2D } from "@ductus/shared";

/** The gradient after an affine change of the outline that it fills. */
export function moveGradient(gradient: Gradient, move: (x: number, y: number) => readonly [number, number]): Gradient {
  const at = ([x, y]: Point2D): Point2D => {
    const [toX, toY] = move(x, y);
    return [toX, toY];
  };
  return { ...gradient, start: at(gradient.start), end: at(gradient.end), side: at(gradient.side) };
}

/** `#rrggbb` or `#rrggbbaa` as red, green, blue and alpha; black for anything else. */
export function rgba(color: string): [number, number, number, number] {
  const hex = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(color);
  if (!hex) return [0, 0, 0, 255];
  const [r, g, b] = [0, 2, 4].map((at) => parseInt(hex[1].slice(at, at + 2), 16));
  return [r, g, b, hex[2] === undefined ? 255 : parseInt(hex[2], 16)];
}

/** The mean color, for programs that show no gradients. */
export function plainColor({ stops }: Gradient): string {
  const sorted = [...stops].sort((a, b) => a.offset - b.offset);
  if (sorted.length === 0) return "#000000";
  const sum = [0, 0, 0, 0];
  let total = 0;
  const add = (color: number[], weight: number) => {
    total += weight;
    color.forEach((value, i) => (sum[i] += value * weight));
  };
  add(rgba(sorted[0].color), Math.max(0, sorted[0].offset));
  for (let i = 1; i < sorted.length; i++) {
    const [a, b] = [rgba(sorted[i - 1].color), rgba(sorted[i].color)];
    add(a.map((value, k) => (value + b[k]) / 2), sorted[i].offset - sorted[i - 1].offset);
  }
  add(rgba(sorted[sorted.length - 1].color), Math.max(0, 1 - sorted[sorted.length - 1].offset));
  const mean = total > 0 ? sum.map((value) => value / total) : rgba(sorted[0].color);
  const byte = (value: number) => Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, "0");
  const [r, g, b, a] = mean.map(byte);
  return `#${r}${g}${b}${a === "ff" ? "" : a}`;
}

/** Contours of one paint are one layer. */
export function paintKey({ fill, gradient, blend }: Pick<GlyphContour, "fill" | "gradient" | "blend">): string {
  return `${blend ? `${blend} ` : ""}${gradient ? JSON.stringify(gradient) : (fill?.toLowerCase() ?? "")}`;
}
