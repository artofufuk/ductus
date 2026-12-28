/** mark and mkmk rules from the anchors of the glyphs. */
import type { FontProject } from "@ductus/shared";
import { feaIdentifier } from "./names.js";

interface MarkRules {
  /** markClass statements, which both features use. */
  classes: string[];
  mark: string[];
  mkmk: string[];
}

/** Anchors named `_top` attach a mark to the `top` anchor of a base, or of another mark. */
export function markRules({ glyphs }: FontProject, exported: ReadonlySet<string>): MarkRules {
  const classes = new Map<string, string[]>();
  /** The marks that a class of marks, and what it goes on, is about. */
  const seen = new Map<string, Set<string>>();
  const see = (anchorClass: string, name: string) => seen.set(anchorClass, (seen.get(anchorClass) ?? new Set()).add(name));
  const attachments: { kind: "mark" | "mkmk"; anchorClass: string; rule: string }[] = [];
  for (const name of exported) {
    const { anchors } = glyphs[name];
    const isMark = anchors.some((anchor) => anchor.name.startsWith("_"));
    for (const anchor of anchors) {
      const attaches = anchor.name.startsWith("_");
      const anchorClass = `@MC_${feaIdentifier(attaches ? anchor.name.slice(1) : anchor.name)}`;
      const position = `<anchor ${Math.round(anchor.x)} ${Math.round(anchor.y)}>`;
      if (isMark) see(anchorClass, name);
      if (attaches) {
        classes.set(anchorClass, [...(classes.get(anchorClass) ?? []), `markClass ${name} ${position} ${anchorClass};`]);
      } else {
        attachments.push({
          kind: isMark ? "mkmk" : "mark",
          anchorClass,
          rule: `pos ${isMark ? "mark" : "base"} ${name} ${position} mark ${anchorClass};`,
        });
      }
    }
  }
  const usable = attachments.filter(({ anchorClass }) => classes.has(anchorClass));
  const mark = usable.filter(({ kind }) => kind === "mark").map(({ rule }) => rule);
  // A lookup for each class, which sees no other marks: a dot below does not keep an accent from the one that it goes on
  const onMarks = usable.filter(({ kind }) => kind === "mkmk");
  const mkmk = [...new Set(onMarks.map(({ anchorClass }) => anchorClass))].sort().flatMap((anchorClass) => {
    const name = anchorClass.replace("@MC_", "mkmk_");
    return [
      `lookup ${name} {`,
      `  lookupflag UseMarkFilteringSet [${[...seen.get(anchorClass)!].join(" ")}];`,
      ...onMarks.filter((attachment) => attachment.anchorClass === anchorClass).map(({ rule }) => `  ${rule}`),
      `} ${name};`,
    ];
  });
  return { classes: [...classes.values()].flat(), mark, mkmk };
}
