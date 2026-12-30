/** Kerning classes and kern rules from the project's kerning. */
import { kerningParts, pairDirection, type KerningPart } from "@ductus/compiler";
import type { FontProject } from "@ductus/shared";
import { isLeftClass, isRightClass } from "../kerning.js";
import { feaIdentifier } from "./names.js";

interface KerningRules {
  /** Glyph class definitions; written even when kern is not generated, for hand-written code to use. */
  classes: string[];
  kern: string[];
  vkrn: string[];
}

export function kerningRules(project: FontProject, exported: ReadonlySet<string>): KerningRules {
  const own = project.kerningClasses;
  const parts = kerningParts(project);
  const classes: string[] = [];
  /** The names in feature code of the classes of one side that have glyphs. */
  const define = (side: "left" | "right") => {
    const names = new Map<string, string>();
    const groups: [string, string[]][] = Object.entries(own[side]);
    // Those of marks alone, or of letters alone, which only some parts have
    const known = new Set(groups.map(([group]) => group));
    for (const { kerningClasses } of parts) {
      for (const [group, members] of Object.entries(kerningClasses[side])) {
        if (!known.has(group)) groups.push([group, members]);
        known.add(group);
      }
    }
    for (const [group, members] of groups) {
      const glyphs = members.filter((glyph) => exported.has(glyph));
      if (glyphs.length === 0) continue;
      names.set(group, `@${feaIdentifier(group)}`);
      classes.push(`${names.get(group)} = [${glyphs.join(" ")}];`);
    }
    return names;
  };
  const leftNames = define("left");
  const rightNames = define("right");

  const isRightToLeft = pairDirection(project);
  const rulesOf = ({ kerning, ignoresMarks, originOf }: KerningPart): string[] => {
    // Pairs with a class on neither side, on the right, on the left and on both: exceptions come first.
    const rules: [string[], string[], string[], string[]] = [[], [], [], []];
    for (const { left, right, value, exception } of kerning) {
      const amount = Math.round(value);
      const leftClass = isLeftClass(left);
      const rightClass = isRightClass(right);
      const first = leftClass ? leftNames.get(left) : exported.has(left) && left;
      const second = rightClass ? rightNames.get(right) : exported.has(right) && right;
      // Nothing between two letters is a rule only where their classes are kerned
      if ((amount === 0 && !exception) || !first || !second) continue;
      const enumerated = leftClass !== rightClass ? "enum " : "";
      rules[(leftClass ? 2 : 0) + (rightClass ? 1 : 0)].push(`${enumerated}pos ${first} ${second} ${isRightToLeft(originOf(left), originOf(right)) ? `<${amount} 0 ${amount} 0>` : amount};`);
    }
    const all = rules.flat();
    return all.length > 0 && ignoresMarks ? ["lookupflag IgnoreMarks;", ...all] : all;
  };
  const vertical = { left: new Map<string, string>(), right: new Map<string, string>() };
  for (const side of ["left", "right"] as const) {
    for (const [group, members] of Object.entries(project.verticalKerningClasses?.[side] ?? {})) {
      const glyphs = members.filter((glyph) => exported.has(glyph));
      if (glyphs.length === 0) continue;
      vertical[side].set(group, `@V_${feaIdentifier(group)}`);
      classes.push(`${vertical[side].get(group)} = [${glyphs.join(" ")}];`);
    }
  }
  const vkrn = (project.verticalKerning ?? [])
    .flatMap(({ left, right, value, exception }): [order: number, rule: string][] => {
      const amount = Math.round(value);
      const [leftClass, rightClass] = [vertical.left.get(left), vertical.right.get(right)];
      const first = leftClass ?? (exported.has(left) && left);
      const second = rightClass ?? (exported.has(right) && right);
      if ((amount === 0 && !exception) || !first || !second) return [];
      return [[(leftClass ? 2 : 0) + (rightClass ? 1 : 0), `${!leftClass !== !rightClass ? "enum " : ""}pos ${first} ${second} <0 0 0 ${amount}>;`]];
    })
    .sort(([a], [b]) => a - b)
    .map(([, rule]) => rule);
  const [first = [], second = []] = parts.map(rulesOf).filter((rules) => rules.length > 0);
  if (second.length === 0) return { classes, kern: first, vkrn };
  // Kerning with marks is a lookup of its own, in which they are not skipped
  const lookup = (name: string, rules: string[]) => [`lookup ${name} {`, ...rules.map((rule) => `  ${rule}`), `} ${name};`];
  return { classes, kern: [...lookup("kern_letters", first), ...lookup("kern_marks", second)], vkrn };
}
