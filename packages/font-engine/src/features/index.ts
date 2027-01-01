/** OpenType feature code from a project's glyph names, anchors, kerning and hand-written features. */
import type { FontProject, OpenTypeFeatureSpec } from "@ductus/shared";
import { kerningRules } from "./kerning.js";
import { markRules } from "./marks.js";
import { languageSystems } from "./systems.js";
import { conditionalForms, exportedGlyphs, hasConditionalForms, isLeftToGenerator } from "./variations.js";
import { dottedITarget, SUBSTITUTIONS } from "./substitutions.js";

export { conditionalEntries, isLeftToGenerator } from "./variations.js";

/** Lines and an empty one after them, or nothing when there are no lines. */
const section = (lines: string[]) => (lines.length > 0 ? [...lines, ""] : []);

/**
 * A feature block, or nothing without rules. A glyph may be substituted only
 * once per lookup (feaLib rejects the whole feature file otherwise): the
 * first single substitution is kept.
 */
function featureBlock(tag: string, rules: string[]): string[] {
  const substituted = new Set<string>();
  const kept = rules.filter((rule) => {
    if (/^(script|language) /.test(rule)) substituted.clear(); // starts a new lookup
    const glyph = /^sub (\S+) by \S+;$/.exec(rule)?.[1];
    if (glyph === undefined) return true;
    const isFirst = !substituted.has(glyph);
    substituted.add(glyph);
    return isFirst;
  });
  return kept.length > 0 ? section([`feature ${tag} {`, ...kept.map((rule) => `  ${rule}`), `} ${tag};`]) : [];
}

/** Hand-written code, in a feature block unless it is one. */
function manualFeature({ tag, code }: OpenTypeFeatureSpec): string[] {
  const source = code.trim();
  if (source === "") return [];
  if (/^\s*feature\s+\w+\s*\{/.test(source)) return section([source]);
  return section([`feature ${tag} {`, ...source.split(/\r?\n/).map((line) => `  ${line}`), `} ${tag};`]);
}

/** The kerning alone, with the classes that it names. Empty without any. */
export function kerningCode(project: FontProject): string {
  const { classes, kern } = kerningRules(project, exportedGlyphs(project));
  return kern.length > 0 ? `${[...section(classes), ...featureBlock("kern", kern)].join("\n").trimEnd()}\n` : "";
}

export interface FeatureSource {
  tag: string;
  /** The rules, without the feature block around them. */
  code: string;
  enabled: boolean;
}

/**
 * The substitutions of a project one feature at a time, for formats that keep
 * them apart: generated ones first, then hand-written ones. Kerning and marks
 * are not among them, since such formats have those as data.
 */
export function featureSources(project: FontProject): { header: string; features: FeatureSource[] } {
  const exported = exportedGlyphs(project);
  const generated = SUBSTITUTIONS.flatMap(([tag, rules]): FeatureSource[] => {
    const spec = project.features.find((feature) => feature.tag === tag);
    if (spec && !(spec.enabled && spec.autoGenerate)) return [];
    const code = featureBlock(tag, rules(exported, project)).slice(1, -2).map((line) => line.trim()).join("\n");
    return code === "" ? [] : [{ tag, code, enabled: true }];
  });
  const written = project.features.filter(({ autoGenerate, code }) => !autoGenerate && code.trim() !== "");
  return { header: project.rawFeaHeader?.trim() ?? "", features: [...generated, ...written.map(({ tag, code, enabled }) => ({ tag, code: code.trim(), enabled }))] };
}

export interface GenerateFeaturesOptions {
  /** Omit auto-generated kern/vkrn/mark/mkmk/curs blocks when the caller builds them directly from project data. */
  omitGeneratedPositioning?: boolean;
}

const POSITIONING_TAGS = ["kern", "vkrn", "mark", "mkmk"] as const;

/** Shared positioning compile flags used by Node, export, live font, and proof compilation. */
export function positioningCompileOptions(project: FontProject, includePositioning = true) {
  const fromData = (tag: string) => includePositioning && isLeftToGenerator(project, tag);
  const source = includePositioning
    ? project
    : {
        ...project,
        features: [
          ...project.features.filter(({ tag }) => !(POSITIONING_TAGS as readonly string[]).includes(tag)),
          ...POSITIONING_TAGS.map((tag) => ({ tag, title: tag, code: "", enabled: false, autoGenerate: true })),
        ],
      };
  return {
    features: generateFeatures(source, { omitGeneratedPositioning: true }),
    includeKerning: fromData("kern"),
    includeVerticalKerning: fromData("vkrn"),
    includeMarks: fromData("mark"),
    includeMarkToMark: fromData("mkmk"),
    // Cursive joins letters, so keep it enabled even when kerning/marks are switched off.
    includeCursive: isLeftToGenerator(project, "curs"),
  };
}

/** True when a positioning feature has enabled manual code replacing generated data. */
export function hasManualPositioning(project: FontProject, tag: "kern" | "vkrn" | "mark" | "mkmk" | "curs"): boolean {
  return project.features.some((f) => f.tag === tag && f.enabled && !f.autoGenerate && f.code.trim() !== "");
}

function proportionalRules(project: FontProject, exported: ReadonlySet<string>): { palt: string[]; vpal: string[]; halt: string[]; vhal: string[] } {
  const upm = Math.round(project.metrics.unitsPerEm || 1000);
  const half = Math.round(upm / 2);
  const palt: string[] = [];
  const vpal: string[] = [];
  const halt: string[] = [];
  const vhal: string[] = [];
  const isKana = (cp: number) => (cp >= 0x3040 && cp <= 0x30ff) || (cp >= 0x31f0 && cp <= 0x31ff);
  const isFullPunct = (cp: number) => (cp >= 0x3001 && cp <= 0x301f) || (cp >= 0xff01 && cp <= 0xff60);
  const isOpen = (cp: number) => [0x3008, 0x300a, 0x300c, 0x300e, 0x3010, 0x3014, 0xff08, 0xff3b, 0xff5b].includes(cp);
  for (const name of exported) {
    const g = project.glyphs[name];
    const cp = g?.unicode;
    if (typeof cp !== "number") continue;
    if (isFullPunct(cp) && Math.abs(g.advanceWidth - upm) <= upm * 0.05) {
      halt.push(isOpen(cp) ? `pos ${name} <-${half} 0 -${half} 0>;` : `pos ${name} <0 0 -${half} 0>;`);
      if (project.verticalText && Math.abs((g.advanceHeight ?? upm) - upm) <= upm * 0.05) {
        vhal.push(isOpen(cp) ? `pos ${name} <0 ${half} 0 -${half}>;` : `pos ${name} <0 0 0 -${half}>;`);
      }
    } else if (isKana(cp) && g.contours.length > 0 && Math.abs(g.advanceWidth - upm) <= upm * 0.05) {
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (const c of g.contours) for (const n of c.nodes) {
        if (n.x < minX) minX = n.x;
        if (n.x > maxX) maxX = n.x;
        if (n.y < minY) minY = n.y;
        if (n.y > maxY) maxY = n.y;
      }
      const pad = Math.round(upm * 0.04);
      const lTrim = Math.max(0, Math.round(minX) - pad);
      const rTrim = Math.max(0, Math.round(g.advanceWidth - maxX) - pad);
      if (lTrim + rTrim > 0) palt.push(`pos ${name} <-${lTrim} 0 -${lTrim + rTrim} 0>;`);
      if (project.verticalText) {
        const height = g.advanceHeight ?? upm;
        const origin = g.verticalOrigin ?? Math.round((project.metrics.ascender + project.metrics.descender + height) / 2);
        const tTrim = Math.max(0, Math.round(origin - maxY) - pad);
        const bTrim = Math.max(0, Math.round(height - (origin - minY)) - pad);
        if (tTrim + bTrim > 0) vpal.push(`pos ${name} <0 ${tTrim} 0 -${tTrim + bTrim}>;`);
      }
    }
  }
  return { palt, vpal, halt, vhal };
}

/**
 * Generates complete, valid Adobe OpenType Feature File (FEA) source for a FontProject:
 * languagesystems, kerning classes, kern, mark/mkmk, locl (TRK/AZE), liga, dlig,
 * smcp, c2sc, ss01..ss20, frac, case, tnum, onum, sups, subs, ordn, zero,
 * plus any manual features (autoGenerate === false).
 */
export function generateFeatures(project: FontProject, options: GenerateFeaturesOptions = {}): string {
  const exported = exportedGlyphs(project);
  const isGenerated = (tag: string) => isLeftToGenerator(project, tag);
  const generated = (tag: string, rules: string[]) => (isGenerated(tag) ? featureBlock(tag, rules) : []);
  const omitPos = Boolean(options.omitGeneratedPositioning);

  const hasLocalForms = isGenerated("locl") && dottedITarget(exported) !== undefined;
  const kerning = omitPos ? { classes: [], kern: [], vkrn: [] } : kerningRules(project, exported);
  const prop = omitPos ? { palt: [], vpal: [], halt: [], vhal: [] } : proportionalRules(project, exported);
  const written = [project.rawFeaHeader ?? "", ...project.features.filter(({ enabled, autoGenerate }) => enabled && !autoGenerate).map(({ code }) => `feature x {\n${code}`)].join("\n");
  const manual = project.features.filter(({ enabled, autoGenerate, code }) => enabled && !autoGenerate && code.trim() !== "");
  const manualCcmp = manual.filter(({ tag }) => tag === "ccmp").flatMap(manualFeature);
  const manualCalt = manual.filter(({ tag }) => tag === "calt").flatMap(manualFeature);
  const manualOther = manual.filter(({ tag }) => tag !== "ccmp" && tag !== "calt").flatMap(manualFeature);
  const beforeCalt = SUBSTITUTIONS.filter(([tag]) => tag !== "liga" && tag !== "dlig" && !/^ss\d\d$/.test(tag));
  const afterCalt = SUBSTITUTIONS.filter(([tag]) => tag === "liga" || tag === "dlig" || /^ss\d\d$/.test(tag));
  const earlySubsts = beforeCalt.flatMap(([tag, rules]) => generated(tag, rules(exported, project)));
  const lateSubsts = afterCalt.flatMap(([tag, rules]) => generated(tag, rules(exported, project)));
  const allSubsts = [...manualCcmp, ...earlySubsts, ...manualCalt, ...lateSubsts];
  const marks = omitPos ? { classes: [], mark: [], mkmk: [], curs: [] } : markRules(project, exported, `${allSubsts.join("\n")}\n${written}`);
  const lines = [
    ...section(languageSystems(project, written, hasLocalForms ? ["latn TRK", "latn AZE"] : [])),
    ...section([project.rawFeaHeader?.trim() ?? ""].filter(Boolean)),
    ...section(kerning.classes),
    ...section(isGenerated("mark") || isGenerated("mkmk") ? marks.classes : []),
    ...allSubsts,
    ...generated("curs", marks.curs),
    ...generated("mark", marks.mark),
    ...generated("mkmk", marks.mkmk),
    ...generated("kern", kerning.kern),
    ...generated("vkrn", kerning.vkrn),
    ...generated("palt", prop.palt),
    ...generated("vpal", prop.vpal),
    ...generated("halt", prop.halt),
    ...generated("vhal", prop.vhal),
    ...manualOther,
    ...(hasConditionalForms(project) ? conditionalForms(exported, project.axes) : []),
  ];
  return `${lines.join("\n").trimEnd()}\n`;
}
