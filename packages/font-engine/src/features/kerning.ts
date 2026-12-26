/** Kerning classes and kern rules from the project's kerning. */
import { kernsMarks, pairDirection } from "@ductus/compiler";
import type { FontProject } from "@ductus/shared";
import { isLeftClass, isRightClass } from "../kerning.js";
import { feaIdentifier } from "./names.js";

interface KerningRules {
  /** Glyph class definitions; written even when kern is not generated, for hand-written code to use. */
  classes: string[];
  kern: string[];
}

export function kerningRules(project: FontProject, exported: ReadonlySet<string>): KerningRules {
  const { kerning, kerningClasses } = project;
  const classes: string[] = [];
  /** The names in feature code of the classes of one side that have glyphs. */
  const define = (groups: Record<string, string[]>) => {
    const names = new Map<string, string>();
    for (const [group, members] of Object.entries(groups)) {
      const glyphs = members.filter((glyph) => exported.has(glyph));
      if (glyphs.length === 0) continue;
      names.set(group, `@${feaIdentifier(group)}`);
      classes.push(`${names.get(group)} = [${glyphs.join(" ")}];`);
    }
    return names;
  };
  const leftNames = define(kerningClasses.left);
  const rightNames = define(kerningClasses.right);

  // Pairs with a class on neither side, on the right, on the left and on both: exceptions come first.
  const rules: [string[], string[], string[], string[]] = [[], [], [], []];
  const isRightToLeft = pairDirection(project);
  for (const { left, right, value, exception } of kerning) {
    const amount = Math.round(value);
    const leftClass = isLeftClass(left);
    const rightClass = isRightClass(right);
    const first = leftClass ? leftNames.get(left) : exported.has(left) && left;
    const second = rightClass ? rightNames.get(right) : exported.has(right) && right;
    // Nothing between two letters is a rule only where their classes are kerned
    if ((amount === 0 && !exception) || !first || !second) continue;
    const enumerated = leftClass !== rightClass ? "enum " : "";
    rules[(leftClass ? 2 : 0) + (rightClass ? 1 : 0)].push(`${enumerated}pos ${first} ${second} ${isRightToLeft(left, right) ? `<${amount} 0 ${amount} 0>` : amount};`);
  }
  const kern = rules.flat();
  return { classes, kern: kern.length > 0 && !kernsMarks(project) ? ["lookupflag IgnoreMarks;", ...kern] : kern };
}
