/** Changes to the features of a project: on and off, rule by rule, or as the text of a feature file. */
import type { FontProject, OpenTypeFeatureSpec } from "@ductus/shared";
import { featureSources, generateFeatures } from "./index.js";
import { parseFeatureCode } from "./parse.js";

function withFeature(project: FontProject, spec: OpenTypeFeatureSpec): FontProject {
  const known = project.features.some(({ tag }) => tag === spec.tag);
  const features = known ? project.features.map((own) => (own.tag === spec.tag ? spec : own)) : [...project.features, spec];
  return { ...project, features };
}

const specOf = (project: FontProject, tag: string): OpenTypeFeatureSpec =>
  project.features.find((own) => own.tag === tag) ?? { tag, title: tag, enabled: true, autoGenerate: true, code: "" };

/** Whether the font gets the feature. */
export function hasFeature(project: FontProject, tag: string, code = generateFeatures(project)): boolean {
  const spec = project.features.find((own) => own.tag === tag);
  // Feature code has the kerning of the default master only
  const isKernedElsewhere = tag === "kern" && spec?.enabled !== false && project.masters.some(({ kerning }) => kerning?.some(({ value }) => value !== 0));
  return isKernedElsewhere || new RegExp(`(^|\\n)feature ${tag} `).test(code) || (spec !== undefined && spec.enabled && !spec.autoGenerate);
}

/** Turns a feature on or off. One that nothing can be made for starts empty, to be written by hand. */
export function setFeatureEnabled(project: FontProject, tag: string, enabled: boolean): FontProject {
  const switched = withFeature(project, { ...specOf(project, tag), enabled });
  if (!enabled || hasFeature(switched, tag)) return switched;
  return withFeature(switched, { ...specOf(switched, tag), autoGenerate: false, code: `# Rules of ${tag}` });
}

const linesOf = (code: string) => code.split("\n").map((line) => line.trim()).filter(Boolean);

export function hasFeatureRule(project: FontProject, tag: string, rule: string): boolean {
  const { header, features } = featureSources(project);
  return features.some((own) => own.tag === tag && own.enabled && linesOf(own.code).includes(rule)) || header.includes(rule);
}

/** Adds one rule to a feature or takes it out. A generated feature is written by hand from then on, unless it has the rule by itself. */
export function setFeatureRule(project: FontProject, tag: string, rule: string, on: boolean): FontProject {
  if (hasFeatureRule(project, tag, rule) === on) return project;
  if (on) {
    const generated = withFeature(project, { ...specOf(project, tag), enabled: true });
    if (hasFeatureRule(generated, tag, rule)) return generated;
  }
  const escaped = rule.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const block = new RegExp(`feature ${tag}\\s*\\{\\s*${escaped}\\s*\\}\\s*${tag};\\n?`, "g");
  const header = (project.rawFeaHeader ?? "").replace(block, "").trim();
  const code = linesOf(featureSources(project).features.find((own) => own.tag === tag && own.enabled)?.code ?? "").filter((line) => line !== rule);
  const next = [...code, ...(on ? [rule] : [])];
  return withFeature({ ...project, rawFeaHeader: header || undefined }, {
    ...specOf(project, tag),
    enabled: next.length > 0,
    autoGenerate: false,
    code: next.join("\n"),
  });
}

/**
 * Takes over a feature file that began as generateFeatures(project). Features
 * that nobody touched stay generated; kerning and marks always come from the
 * data of the project.
 */
export function applyFeatureCode(project: FontProject, code: string): FontProject {
  const before = generateFeatures(project);
  if (code === before) return project;
  const [old, next] = [parseFeatureCode(before), parseFeatureCode(code)];
  const same = (a: string, b: string) => linesOf(a).join("\n") === linesOf(b).join("\n");
  const oldCode = new Map(old.features.map((own) => [own.tag, own.code]));
  const nextTags = new Set(next.features.map(({ tag }) => tag));
  const kept = project.features.filter(({ tag, enabled }) => !nextTags.has(tag) && (!enabled || !oldCode.has(tag)));
  const removed = [...oldCode.keys()].filter((tag) => !nextTags.has(tag)).map((tag) => ({ ...specOf(project, tag), enabled: false }));
  const written = next.features.map((own) => (same(oldCode.get(own.tag) ?? "", own.code) && oldCode.has(own.tag) ? specOf(project, own.tag) : own));
  // Classes of kerning and marks are written anew from the data
  const generated = new Set(linesOf(old.header));
  const hand = new Set(linesOf(project.rawFeaHeader ?? ""));
  const header = next.header
    .split("\n")
    .filter((line) => !generated.has(line.trim()) || hand.has(line.trim()))
    .join("\n")
    .trim();
  return { ...project, features: [...kept, ...removed, ...written], rawFeaHeader: header || undefined };
}
