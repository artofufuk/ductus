/**
 * Full-width Japanese and Chinese letters set closer: `palt` and `vpal` by the
 * ink of kana, `halt` and `vhal` for the brackets, commas and stops that have
 * one half of their square empty. The ideographs around them keep their width.
 */
import type { FontProject } from "@ductus/shared";
import { glyphBounds } from "../metrics/sidebearings.js";

export interface ProportionalRules {
  palt: string[];
  vpal: string[];
  halt: string[];
  vhal: string[];
}

const isKana = (cp: number) => (cp >= 0x3041 && cp <= 0x30ff && !(cp >= 0x3097 && cp <= 0x309a) && cp !== 0x30fb) || (cp >= 0x31f0 && cp <= 0x31ff);
/** Brackets, commas, stops and middle dots. Other full-width characters, such as `！` or `Ａ`, need their whole square. */
const HALF_WIDTH = new Set([..."（）［］｛｝｟｠〈〉《》「」『』【】〔〕〖〗〘〙〚〛、。，．・：；"].map((ch) => ch.codePointAt(0)!));

/** What to cut off before and after the ink, so that half of `size` stays; null where the ink needs more. */
function halfAround(from: number, to: number, size: number): [before: number, after: number] | null {
  const half = Math.round(size / 2);
  const slack = size * 0.02;
  if (to <= half + slack) return [0, size - half];
  if (from >= half - slack) return [size - half, 0];
  const quarter = Math.round(size / 4);
  return from >= quarter - slack && to <= size - quarter + slack ? [quarter, size - half - quarter] : null;
}

export function proportionalRules(project: FontProject, exported: ReadonlySet<string>): ProportionalRules {
  const rules: ProportionalRules = { palt: [], vpal: [], halt: [], vhal: [] };
  const em = Math.round(project.metrics.unitsPerEm || 1000);
  const isFull = (size: number) => Math.abs(size - em) <= em * 0.05;
  const room = Math.round(em * 0.04);
  const across = (name: string, before: number, after: number) => `pos ${name} <${-before || 0} 0 ${-(before + after)} 0>;`;
  const down = (name: string, before: number, after: number) => `pos ${name} <0 ${before} 0 ${-(before + after)}>;`;

  for (const name of exported) {
    const cp = project.glyphs[name]?.unicode;
    if (typeof cp !== "number" || (!isKana(cp) && !HALF_WIDTH.has(cp))) continue;
    const glyph = project.glyphs[name];
    const ink = isFull(glyph.advanceWidth) ? glyphBounds(project, name) : null;
    if (ink) {
      const [left, right] = [Math.round(ink.xMin), Math.round(ink.xMax)];
      if (isKana(cp)) {
        const [before, after] = [Math.max(0, left - room), Math.max(0, Math.round(glyph.advanceWidth) - right - room)];
        if (before + after > 0) rules.palt.push(across(name, before, after));
      } else {
        const cut = halfAround(left, right, Math.round(glyph.advanceWidth));
        if (cut) rules.halt.push(across(name, ...cut));
      }
    }
    if (!project.verticalText) continue;
    // In a column another form stands for most of these
    const form = exported.has(`${name}.vert`) ? `${name}.vert` : name;
    const upright = project.glyphs[form];
    const height = Math.round(upright.advanceHeight ?? em);
    const box = isFull(height) ? glyphBounds(project, form) : null;
    if (!box) continue;
    const origin = upright.verticalOrigin ?? Math.round((project.metrics.ascender + project.metrics.descender + height) / 2);
    const [top, bottom] = [Math.round(origin - box.yMax), Math.round(origin - box.yMin)];
    if (isKana(cp)) {
      const [before, after] = [Math.max(0, top - room), Math.max(0, height - bottom - room)];
      if (before + after > 0) rules.vpal.push(down(form, before, after));
    } else {
      const cut = halfAround(top, bottom, height);
      if (cut) rules.vhal.push(down(form, ...cut));
    }
  }
  return rules;
}

export const PROPORTIONAL_TAGS = ["palt", "vpal", "halt", "vhal"] as const;
