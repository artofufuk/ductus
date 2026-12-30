/** OpenType feature code from a project's glyph names, anchors, kerning and hand-written features. */
import type { FontProject, OpenTypeFeatureSpec } from "@ductus/shared";
import { kerningRules } from "./kerning.js";
import { markRules } from "./marks.js";
import { languageSystems } from "./systems.js";
import { conditionalForms, parseConditionalForms, type ConditionalEntry } from "./variations.js";
import { dottedITarget, SUBSTITUTIONS } from "./substitutions.js";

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

/** Whether a project leaves a feature to its generator: no code of its own for it, and not switched off. */
export function isLeftToGenerator(project: FontProject, tag: string): boolean {
  const spec = project.features.find((feature) => feature.tag === tag);
  return !spec || (spec.enabled && spec.autoGenerate);
}

const hasConditionalForms = (project: FontProject) => isLeftToGenerator(project, "rvrn") && !/\bvariation\s+rvrn\b/.test(project.rawFeaHeader ?? "");

/** The forms that the generated features of a variable font put in at a place of its axes. */
export const conditionalEntries = (project: FontProject): ConditionalEntry[] =>
  hasConditionalForms(project) ? parseConditionalForms(exportedGlyphs(project), project.axes) : [];

const exportedGlyphs = ({ glyphs }: FontProject): ReadonlySet<string> => new Set(Object.keys(glyphs).filter((name) => glyphs[name].export !== false));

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

/**
 * Generates complete, valid Adobe OpenType Feature File (FEA) source for a FontProject:
 * languagesystems, kerning classes, kern, mark/mkmk, locl (TRK/AZE), liga, dlig,
 * smcp, c2sc, ss01..ss20, frac, case, tnum, onum, sups, subs, ordn, zero,
 * plus any manual features (autoGenerate === false).
 */
export function generateFeatures(project: FontProject): string {
  const exported = exportedGlyphs(project);
  const isGenerated = (tag: string) => isLeftToGenerator(project, tag);
  const generated = (tag: string, rules: string[]) => (isGenerated(tag) ? featureBlock(tag, rules) : []);

  const hasLocalForms = isGenerated("locl") && dottedITarget(exported) !== undefined;
  const kerning = kerningRules(project, exported);
  const written = [project.rawFeaHeader ?? "", ...project.features.filter(({ enabled, autoGenerate }) => enabled && !autoGenerate).map(({ code }) => `feature x {\n${code}`)].join("\n");
  const substitutions = SUBSTITUTIONS.flatMap(([tag, rules]) => generated(tag, rules(exported, project)));
  const marks = markRules(project, exported, `${substitutions.join("\n")}\n${written}`);
  const lines = [
    ...section(languageSystems(project, written, hasLocalForms ? ["latn TRK", "latn AZE"] : [])),
    ...section([project.rawFeaHeader?.trim() ?? ""].filter(Boolean)),
    ...section(kerning.classes),
    ...section(isGenerated("mark") || isGenerated("mkmk") ? marks.classes : []),
    ...substitutions,
    ...generated("curs", marks.curs),
    ...generated("mark", marks.mark),
    ...generated("mkmk", marks.mkmk),
    ...generated("kern", kerning.kern),
    ...generated("vkrn", kerning.vkrn),
    ...project.features.filter(({ enabled, autoGenerate }) => enabled && !autoGenerate).flatMap(manualFeature),
    ...(hasConditionalForms(project) ? conditionalForms(exported, project.axes) : []),
  ];
  return `${lines.join("\n").trimEnd()}\n`;
}
