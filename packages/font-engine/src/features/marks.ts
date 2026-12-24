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
  const attachments: { kind: "mark" | "mkmk"; anchorClass: string; rule: string }[] = [];
  for (const name of exported) {
    const { anchors } = glyphs[name];
    const isMark = anchors.some((anchor) => anchor.name.startsWith("_"));
    for (const anchor of anchors) {
      const attaches = anchor.name.startsWith("_");
      const anchorClass = `@MC_${feaIdentifier(attaches ? anchor.name.slice(1) : anchor.name)}`;
      const position = `<anchor ${Math.round(anchor.x)} ${Math.round(anchor.y)}>`;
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
  const rulesOf = (kind: "mark" | "mkmk") =>
    attachments.filter((attachment) => attachment.kind === kind && classes.has(attachment.anchorClass)).map(({ rule }) => rule);
  return { classes: [...classes.values()].flat(), mark: rulesOf("mark"), mkmk: rulesOf("mkmk") };
}
