/** Which glyphs are set from right to left, where kerning has to move the letter as well as shorten its advance. */
import type { FontProject } from "@ductus/shared";

/** Hebrew, Arabic, Syriac, Thaana, N'Ko and their neighbors; the presentation forms; and the scripts of planes 1 that run this way. */
const isRightToLeft = (cp: number) =>
  (cp >= 0x590 && cp <= 0x8ff) || (cp >= 0xfb1d && cp <= 0xfdff) || (cp >= 0xfe70 && cp <= 0xfefc) || (cp >= 0x10800 && cp <= 0x10fff) || (cp >= 0x1e800 && cp <= 0x1efff);

/** Forms of forms, such as the small capital of a ligature: more steps than that nobody takes. */
const MAX_STEPS = 6;

/** The last answer for the glyphs of a font, with the rules that it was found from. */
const known = new WeakMap<FontProject["glyphs"], { rawFeaHeader: unknown; features: unknown; found: ReadonlySet<string> }>();

/** Letters by their character; forms without one by their name (beh-ar.init) or by the letter that is replaced by them. */
export function rightToLeftGlyphs({ glyphs, rawFeaHeader, features }: Pick<FontProject, "glyphs" | "rawFeaHeader" | "features">): ReadonlySet<string> {
  const earlier = known.get(glyphs);
  if (earlier && earlier.rawFeaHeader === rawFeaHeader && earlier.features === features) return earlier.found;
  const found = new Set<string>();
  const hasCharacter = new Set<string>();
  for (const { name, unicode, unicodes } of Object.values(glyphs)) {
    const own = [unicode, ...(unicodes ?? [])].filter((cp): cp is number => typeof cp === "number");
    if (own.length > 0) hasCharacter.add(name);
    if (own.some(isRightToLeft)) found.add(name);
  }
  known.set(glyphs, { rawFeaHeader, features, found });
  if (found.size === 0) return found;
  for (const name of Object.keys(glyphs)) {
    if (hasCharacter.has(name)) continue;
    const suffix = name.indexOf(".", 1);
    const base = suffix > 0 ? name.slice(0, suffix) : name;
    if (found.has(base) || base.split("_").some((part) => found.has(part))) found.add(name);
  }
  const code = [rawFeaHeader ?? "", ...(features ?? []).map((feature) => feature.code)].join("\n");
  const rules = [...code.matchAll(/\bsub\s+([^;'\[\]@]+?)\s+by\s+([^;\[\]@]+);/g)].map(([, from, to]) => [from.trim().split(/\s+/), to.trim().split(/\s+/)]);
  for (let step = 0, size = -1; step < MAX_STEPS && size !== found.size; step++) {
    size = found.size;
    for (const [from, to] of rules) {
      if (from.some((name) => found.has(name))) for (const name of to) if (glyphs[name] && !hasCharacter.has(name)) found.add(name);
    }
  }
  return found;
}

/** Whether a pair is set from right to left; `left` and `right` are glyphs or kerning classes, in reading order. */
export function pairDirection(project: FontProject): (left: string, right: string) => boolean {
  const glyphs = rightToLeftGlyphs(project);
  if (glyphs.size === 0) return () => false;
  const classes = new Map<string, boolean>();
  const isOne = (side: string, members: string[] | undefined) => {
    if (!members) return glyphs.has(side);
    let answer = classes.get(side);
    if (answer === undefined) classes.set(side, (answer = members.some((name) => glyphs.has(name))));
    return answer;
  };
  return (left, right) => isOne(left, project.kerningClasses?.left[left]) || isOne(right, project.kerningClasses?.right[right]);
}
