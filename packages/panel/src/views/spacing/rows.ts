/** What the tables of the spacing panel list. */
import { codepointForGlyphName, contoursBounds, getKerningValue } from "@ductus/font-engine";
import type { FontProject, GlyphData, GlyphLayer, QADiagnostic } from "@ductus/shared";
import { hexOf } from "../../lib/codepoints";
import { diagnosticErrorCode } from "../../lib/diagnostic-codes";
import { defaultSidebearingsForGlyph } from "../../lib/glyph-metrics";
import { sideBoundsOf } from "../../lib/outlines";
import { activeDrawing } from "../../state/project-store";

export interface LetterRow {
  name: string;
  char: string;
  uHex: string;
  lsb: number;
  rsb: number;
  width: number;
  hasOutline: boolean;
  /** Kerning pairs that it is in. */
  pairs: number;
}

export interface PairRow {
  left: string;
  right: string;
  value: number;
  /** Set for this pair, and not by its classes or not at all. */
  isExplicit: boolean;
}

export interface FactRow {
  key: string;
  val: string;
  tone: string;
}

const MIN_LINES = 20;
/** Numbered lines without anything on them, for a short table to look like a page. */
export const emptyLinesAfter = (count: number): number => Math.max(0, MIN_LINES - Math.max(1, count));

const isLetter = (name: string) => name !== ".notdef" && name !== "space";
const codepointText = (unicode: number | null) => (unicode === null ? "----" : hexOf(unicode));

/** Each letter with its sidebearings, by name. */
export function letterRows(project: FontProject, kerning: FontProject["kerning"]): LetterRow[] {
  const pairCounts = new Map<string, number>();
  for (const { left, right } of kerning) {
    for (const name of new Set([left, right])) pairCounts.set(name, (pairCounts.get(name) ?? 0) + 1);
  }
  return Object.values(project.glyphs)
    .filter(({ name }) => isLetter(name))
    .map((glyph): LetterRow => {
      const { name, unicode, character } = glyph;
      const drawing = activeDrawing(project, glyph);
      const bounds = sideBoundsOf(project, drawing);
      const width = Math.round(drawing.advanceWidth);
      const usual = defaultSidebearingsForGlyph(character ?? name, unicode, project.metrics.unitsPerEm);
      return {
        name,
        char: character ?? (unicode !== null ? String.fromCodePoint(unicode) : name),
        uHex: codepointText(unicode),
        lsb: bounds ? Math.round(bounds.minX) : usual.lsb,
        rsb: bounds ? Math.round(width - bounds.maxX) : usual.rsb,
        width,
        hasOutline: Boolean(bounds),
        pairs: pairCounts.get(name) ?? 0
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

const includes = (query: string, ...texts: string[]) => texts.some((text) => text.toLowerCase().includes(query.toLowerCase()));

export const lettersWith = (rows: LetterRow[], query: string): LetterRow[] => (query ? rows.filter(({ name, char, uHex }) => includes(query, name, char, uHex)) : rows);

export const pairsWith = (rows: PairRow[], query: string): PairRow[] => (query ? rows.filter(({ left, right }) => includes(query, `${left} ${right}`)) : rows);

/** The pairs that a letter has kerning in, then those that it could have, with every other letter on either side. */
export function pairRows(glyphs: FontProject["glyphs"], view: Parameters<typeof getKerningValue>[0], name: string): PairRow[] {
  const rows = new Map<string, PairRow>();
  const add = (row: PairRow) => {
    const key = `${row.left}/${row.right}`;
    if (!rows.has(key)) rows.set(key, row);
  };
  for (const { left, right, value } of view.kerning) if (left === name || right === name) add({ left, right, value, isExplicit: true });
  for (const other of Object.keys(glyphs)) {
    if (!isLetter(other)) continue;
    for (const [left, right] of [[name, other], [other, name]]) add({ left, right, value: getKerningValue(view, left, right).value, isExplicit: false });
  }
  return [...rows.values()];
}

/** What there is to say about the drawing of one letter. */
export function factRows(name: string, glyph: GlyphData | undefined, layer: GlyphLayer | null, issues: readonly QADiagnostic[]): FactRow[] {
  const contours = layer?.contours ?? [];
  const box = contours.length > 0 ? contoursBounds(contours) : null;
  const range = (from: number, to: number) => `${Math.round(from)}..${Math.round(to)}`;
  const keys = [["L", glyph?.leftMetricsKey], ["R", glyph?.rightMetricsKey], ["W", glyph?.widthMetricsKey]].flatMap(([side, key]) => (key ? [`${side}${key}`] : []));
  const anchors = (layer?.anchors ?? []).map((anchor) => anchor.name);
  const [issue] = issues;
  const [bright, clear, plain, dim] = ["var(--ink-ff)", "var(--ink-d8)", "var(--ink-bd)", "var(--ink-9e)"];
  return [
    { key: "glyph", val: name || "—", tone: bright },
    { key: "unicode", val: codepointText(glyph?.unicode ?? (name ? codepointForGlyphName(name) : null)), tone: clear },
    { key: "bbox.x", val: box ? range(box.xMin, box.xMax) : "—", tone: plain },
    { key: "bbox.y", val: box ? range(box.yMin, box.yMax) : "—", tone: plain },
    { key: "size", val: box ? `${Math.round(box.xMax - box.xMin)}×${Math.round(box.yMax - box.yMin)}` : "0×0", tone: plain },
    { key: "topology", val: `${contours.length}c · ${contours.reduce((sum, { nodes }) => sum + nodes.length, 0)}n`, tone: plain },
    { key: "keys", val: keys.join(" ") || "none", tone: plain },
    { key: "anchors", val: anchors.join(",") || "0", tone: plain },
    {
      key: "preflight",
      val: issue ? `${diagnosticErrorCode(issue.code, issue.severity)} (${issues.length})` : "OK",
      tone: issue ? { error: bright, warning: "var(--ai-warning-text)", info: clear }[issue.severity] : dim
    }
  ];
}

/** Both tables as text, for a spreadsheet. */
export const reportOf = (letters: readonly LetterRow[], name: string, pairs: readonly PairRow[]): string =>
  [
    "# Glyphs Metrics",
    ...letters.map((row) => `${row.name}\t${row.uHex}\tLSB:${row.lsb}\tRSB:${row.rsb}\tW:${row.width}`),
    "",
    `# Kerning (${name})`,
    ...pairs.filter(({ value, isExplicit }) => value !== 0 || isExplicit).map(({ left, right, value }) => `${left}/${right}\t${value}`)
  ].join("\n");
