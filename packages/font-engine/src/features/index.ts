/** OpenType feature code from a project's glyph names, anchors, kerning and hand-written features. */
import type { FontProject, OpenTypeFeatureSpec } from "@ductus/shared";
import { kerningRules } from "./kerning.js";
import { markRules } from "./marks.js";
import { languageSystems } from "./systems.js";
import { conditionalForms, exportedGlyphs, hasConditionalForms, isLeftToGenerator } from "./variations.js";
import { PROPORTIONAL_TAGS, proportionalRules } from "./proportional.js";
import { dottedITarget, preservedDotSystems, SUBSTITUTIONS } from "./substitutions.js";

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

/** Hand-written features in the order of the project, up to the last one of `tag` and from there on. */
function splitAfter(features: OpenTypeFeatureSpec[], tag: string): [OpenTypeFeatureSpec[], OpenTypeFeatureSpec[]] {
  const at = features.map((own) => own.tag).lastIndexOf(tag) + 1;
  return [features.slice(0, at), features.slice(at)];
}

/** Of the classes that are made from kerning and anchors, those that hand-written code names. */
function classesNamedIn(code: string, classes: () => string[]): string[] {
  const names = new Set(code.match(/@[\w.-]+/g));
  return names.size === 0 ? [] : classes().filter((line) => names.has(/^(?:markClass .*?(?=@[^@]*$))?(@[\w.-]+)/.exec(line)?.[1] ?? ""));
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
  const localSystems = [...(hasLocalForms ? ["latn TRK", "latn AZE"] : []), ...(isGenerated("ccmp") ? preservedDotSystems(exported, project) : [])];
  const proportional = PROPORTIONAL_TAGS.some(isGenerated) ? proportionalRules(project, exported) : null;
  const written = [project.rawFeaHeader ?? "", ...project.features.filter(({ enabled, autoGenerate }) => enabled && !autoGenerate).map(({ code }) => `feature x {\n${code}`)].join("\n");
  const manual = project.features.filter(({ enabled, autoGenerate, code }) => enabled && !autoGenerate && code.trim() !== "");
  // Code is in the order in which it was written. What takes letters apart comes before the generated joining forms,
  // and what depends on the neighbors before the generated ligatures
  const [withCcmp, afterCcmp] = splitAfter(manual, "ccmp");
  const [withCalt, others] = splitAfter(afterCcmp, "calt");
  const beforeCalt = SUBSTITUTIONS.filter(([tag]) => tag !== "liga" && tag !== "dlig" && !/^ss\d\d$/.test(tag));
  const afterCalt = SUBSTITUTIONS.filter(([tag]) => tag === "liga" || tag === "dlig" || /^ss\d\d$/.test(tag));
  const earlySubsts = beforeCalt.flatMap(([tag, rules]) => generated(tag, rules(exported, project)));
  const lateSubsts = afterCalt.flatMap(([tag, rules]) => generated(tag, rules(exported, project)));
  const allSubsts = [...withCcmp.flatMap(manualFeature), ...earlySubsts, ...withCalt.flatMap(manualFeature), ...lateSubsts];
  const marksOf = () => markRules(project, exported, `${allSubsts.join("\n")}\n${written}`);
  const kerning = omitPos ? { classes: classesNamedIn(written, () => kerningRules(project, exported).classes), kern: [], vkrn: [] } : kerningRules(project, exported);
  const marks = omitPos ? { classes: classesNamedIn(written, () => marksOf().classes), mark: [], mkmk: [], curs: [] } : marksOf();
  const lines = [
    ...section(languageSystems(project, written, localSystems)),
    ...section([project.rawFeaHeader?.trim() ?? ""].filter(Boolean)),
    ...section(kerning.classes),
    ...section(isGenerated("mark") || isGenerated("mkmk") ? marks.classes : []),
    ...allSubsts,
    ...generated("curs", marks.curs),
    ...generated("mark", marks.mark),
    ...generated("mkmk", marks.mkmk),
    ...generated("kern", kerning.kern),
    ...generated("vkrn", kerning.vkrn),
    ...PROPORTIONAL_TAGS.flatMap((tag) => generated(tag, proportional?.[tag] ?? [])),
    ...others.flatMap(manualFeature),
    ...(hasConditionalForms(project) ? conditionalForms(exported, project.axes) : []),
  ];
  return `${lines.join("\n").trimEnd()}\n`;
}
