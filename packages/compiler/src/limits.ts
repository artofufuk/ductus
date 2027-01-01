/** Values of a project that a font cannot store, put within their limits and reported. */
import type { FontMaster, FontProject, FontVerticalMetrics, GlyphAnchor, GlyphComponent, GlyphData, GlyphLayer } from "@ductus/shared";

type Range = readonly [min: number, max: number];

const INT16: Range = [-0x8000, 0x7fff];
const UINT16: Range = [0, 0xffff];

const METRIC_RANGES: Record<Exclude<keyof FontVerticalMetrics, "lines">, Range> = {
  unitsPerEm: [16, 16384],
  ascender: INT16,
  descender: INT16,
  capHeight: INT16,
  xHeight: INT16,
  baseline: INT16,
  italicAngle: [-90, 90],
  lineGap: INT16,
  underlinePosition: INT16,
  underlineThickness: INT16,
  strikeoutSize: INT16,
  strikeoutPosition: INT16,
  subscriptXSize: INT16,
  subscriptYSize: INT16,
  subscriptXOffset: INT16,
  subscriptYOffset: INT16,
  superscriptXSize: INT16,
  superscriptYSize: INT16,
  superscriptXOffset: INT16,
  superscriptYOffset: INT16,
};

const TRANSFORM_FIELDS = ["xScale", "yScale", "xyScale", "yxScale", "xOffset", "yOffset"] as const;

/** Missing values are left to the defaults of the tables that use them. */
const isWithin = (value: number | undefined, [min, max]: Range) => value === undefined || (value >= min && value <= max);

class LimitCheck {
  constructor(private readonly warnings: string[]) {}

  /** `value`, or the nearest one that fits; NaN has none, and becomes `fallback`. */
  private fit(value: number, range: Range, what: string, fallback = 0): number {
    if (isWithin(value, range)) return value;
    const used = Number.isNaN(value) ? fallback : Math.max(range[0], Math.min(range[1], value));
    this.warnings.push(`${what} is ${value}; the font can store ${range[0]} to ${range[1]} and uses ${used}`);
    return used;
  }

  /** What `fix` makes of `value`, or `value` itself when that reports nothing. */
  private unlessFine<T>(value: T, fix: () => T): T {
    const before = this.warnings.length;
    const fixed = fix();
    return this.warnings.length === before ? value : fixed;
  }

  metrics(metrics: FontVerticalMetrics, where: string): FontVerticalMetrics {
    return this.unlessFine(metrics, () => {
      const fitted: FontVerticalMetrics = { ...metrics };
      for (const [name, range] of Object.entries(METRIC_RANGES) as [Exclude<keyof FontVerticalMetrics, "lines">, Range][]) {
        const value = metrics[name];
        const missing = (name === "unitsPerEm" && !value) || value === undefined;
        if (!missing) fitted[name] = this.fit(value, range, `${where}${name}`);
      }
      if (metrics.lines) {
        const lines = { ...metrics.lines };
        if (lines.hhea) {
          lines.hhea = {
            ascender: this.fit(lines.hhea.ascender, INT16, `${where}hhea.ascender`),
            descender: this.fit(lines.hhea.descender, INT16, `${where}hhea.descender`),
            lineGap: this.fit(lines.hhea.lineGap, INT16, `${where}hhea.lineGap`),
          };
        }
        if (lines.typo) {
          lines.typo = {
            ascender: this.fit(lines.typo.ascender, INT16, `${where}typo.ascender`),
            descender: this.fit(lines.typo.descender, INT16, `${where}typo.descender`),
            lineGap: this.fit(lines.typo.lineGap, INT16, `${where}typo.lineGap`),
          };
        }
        if (lines.win) {
          lines.win = {
            ...lines.win,
            ascent: this.fit(lines.win.ascent, UINT16, `${where}win.ascent`),
            descent: this.fit(lines.win.descent, UINT16, `${where}win.descent`),
          };
        }
        fitted.lines = lines;
      }
      return fitted;
    });
  }

  layer<T extends GlyphLayer>(layer: T, where: string): T {
    return this.unlessFine(layer, () => ({
      ...layer,
      advanceWidth: this.fit(layer.advanceWidth, UINT16, `${where}: advance width`),
      anchors: layer.anchors.flatMap((anchor) => this.anchor(anchor, where)),
      ...(layer.components && { components: layer.components.map((component) => this.component(component, where)) }),
    }));
  }

  private anchor(anchor: GlyphAnchor, where: string): GlyphAnchor[] {
    if (!Number.isFinite(anchor.x) || !Number.isFinite(anchor.y)) {
      this.warnings.push(`${where}: anchor '${anchor.name}' has no position (${anchor.x}, ${anchor.y}) and is left out`);
      return [];
    }
    const at = `${where}: anchor '${anchor.name}'`;
    return [{ ...anchor, x: this.fit(anchor.x, INT16, `${at} x`), y: this.fit(anchor.y, INT16, `${at} y`) }];
  }

  /** Offsets and scales that are too large for a component are drawn out later; here they only have to be numbers. */
  private component(component: GlyphComponent, where: string): GlyphComponent {
    const invalid = TRANSFORM_FIELDS.filter((field) => component[field] !== undefined && !Number.isFinite(component[field]));
    if (invalid.length === 0) return component;
    this.warnings.push(`${where}: component '${component.baseGlyph}' has no valid ${invalid.join(", ")} and is placed without`);
    const { baseGlyph, xOffset, yOffset, ...transform } = component;
    const valid = Object.fromEntries(Object.entries(transform).filter(([field]) => !(invalid as string[]).includes(field)));
    const offset = (value: number) => (Number.isFinite(value) ? value : 0);
    return { ...valid, baseGlyph, xOffset: offset(xOffset), yOffset: offset(yOffset) };
  }

  glyph(glyph: GlyphData, masters: FontMaster[]): GlyphData {
    return this.unlessFine(glyph, () => {
      const layers = Object.entries(glyph.layers ?? {}).map(([id, layer]) => {
        const master = masters.find((candidate) => candidate.id === id);
        return [id, master ? this.layer(layer, `Glyph '${glyph.name}' in master '${master.name || id}'`) : layer] as const;
      });
      return { ...this.layer(glyph, `Glyph '${glyph.name}'`), ...(glyph.layers && { layers: Object.fromEntries(layers) }) };
    });
  }

  /** Pairs can be many, so they share one message. */
  kerning(pairs: FontProject["kerning"]): FontProject["kerning"] {
    const outside = pairs.filter(({ value }) => !isWithin(value, INT16));
    if (outside.length === 0) return pairs;
    const [{ left, right, value }] = outside;
    this.warnings.push(
      `${outside.length} kerning pair(s) are outside ${INT16[0]} to ${INT16[1]} and were limited to it, or left out when they are no number (first: ${left} ${right} ${value})`
    );
    const limited = (pair: (typeof pairs)[number]) => ({ ...pair, value: Math.max(INT16[0], Math.min(INT16[1], pair.value)) });
    return pairs.filter((pair) => !Number.isNaN(pair.value)).map(limited);
  }
}

/** `project` with every value that is stored in a table within the limits of that table. */
export function withinLimits(project: FontProject, warnings: string[]): FontProject {
  const check = new LimitCheck(warnings);
  const masters = project.masters ?? [];
  const before = warnings.length;
  const glyphs: [string, GlyphData][] = [];
  for (const name of Object.keys(project.glyphs)) glyphs.push([name, check.glyph(project.glyphs[name], masters)]);
  const fitted = {
    metrics: check.metrics(project.metrics, "Font metric "),
    masters: masters.map((master) => {
      // The masters of a project with one of them hold the same metrics as the project.
      const metrics = master.metrics && masters.length > 1 ? check.metrics(master.metrics, `Master '${master.name || master.id}': metric `) : master.metrics;
      const kerning = master.kerning && check.kerning(master.kerning);
      return metrics === master.metrics && kerning === master.kerning ? master : { ...master, metrics, ...(kerning && { kerning }) };
    }),
    kerning: check.kerning(project.kerning ?? []),
  };
  return warnings.length === before ? project : { ...project, ...fitted, glyphs: Object.fromEntries(glyphs) };
}
