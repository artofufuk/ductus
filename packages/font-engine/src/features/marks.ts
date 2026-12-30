/** mark and mkmk rules from the anchors of the glyphs. */
import type { FontProject } from "@ductus/shared";
import { feaIdentifier } from "./names.js";

interface MarkRules {
  /** markClass statements, which both features use. */
  classes: string[];
  mark: string[];
  mkmk: string[];
  curs: string[];
}

const RTL_GLYPH_RE = /\p{Script=Arabic}|\p{Script=Syriac}|\p{Script=Hebrew}|\p{Script=Nko}|\p{Script=Adlam}|\p{Script=Hanifi_Rohingya}|\p{Script=Thaana}/u;
const LIGATURE_ANCHOR = /^([^_].*)_(\d+)$/;

function ligatureComponentCount(name: string, maxAnchorIndex: number): number {
  const stem = name.split(/[.-]/)[0] ?? name;
  const parts = stem.startsWith("_") ? 1 : stem.split("_").filter(Boolean).length;
  return Math.max(parts, maxAnchorIndex);
}

/** Anchors named `_top` attach a mark to the `top` anchor of a base, ligature component (`top_1`), or another mark. */
export function markRules({ glyphs }: FontProject, exported: ReadonlySet<string>): MarkRules {
  const classes = new Map<string, string[]>();
  /** The marks that a class of marks, and what it goes on, is about. */
  const seen = new Map<string, Set<string>>();
  const see = (anchorClass: string, name: string) => seen.set(anchorClass, (seen.get(anchorClass) ?? new Set()).add(name));
  const attachments: { kind: "mark" | "mkmk"; anchorClass: string; rule: string }[] = [];
  const ligatures: { name: string; count: number; components: Map<number, { anchorClass: string; position: string }[]> }[] = [];
  const cursive: string[] = [];
  let cursiveRtl = false;
  for (const name of exported) {
    const { anchors, unicode } = glyphs[name];
    const isMark = anchors.some((anchor) => anchor.name.startsWith("_"));
    const ligComponents = new Map<number, { anchorClass: string; position: string }[]>();
    let maxLigIdx = 0;
    const entry = anchors.find((a) => a.name === "entry");
    const exit = anchors.find((a) => a.name === "exit");
    if (!isMark && (entry || exit)) {
      const fmt = (a: typeof entry) => (a ? `<anchor ${Math.round(a.x)} ${Math.round(a.y)}>` : "<anchor NULL>");
      cursive.push(`pos cursive ${name} ${fmt(entry)} ${fmt(exit)};`);
      if (/-(?:ar|syr|syrc|he|heb|nko|adlm|rohg)(?:\.|$)/i.test(name) || /^uni(?:06|07[0-7]|05[9A-Fa-f])/i.test(name) || (typeof unicode === "number" && RTL_GLYPH_RE.test(String.fromCodePoint(unicode)))) {
        cursiveRtl = true;
      }
    }
    for (const anchor of anchors) {
      if (!isMark && (anchor.name === "entry" || anchor.name === "exit")) continue;
      const attaches = anchor.name.startsWith("_");
      const position = `<anchor ${Math.round(anchor.x)} ${Math.round(anchor.y)}>`;
      if (attaches) {
        const anchorClass = `@MC_${feaIdentifier(anchor.name.slice(1))}`;
        see(anchorClass, name);
        classes.set(anchorClass, [...(classes.get(anchorClass) ?? []), `markClass ${name} ${position} ${anchorClass};`]);
        continue;
      }
      const ligMatch = !isMark ? LIGATURE_ANCHOR.exec(anchor.name) : null;
      if (ligMatch && Number(ligMatch[2]) >= 1) {
        const component = Number(ligMatch[2]);
        const anchorClass = `@MC_${feaIdentifier(ligMatch[1])}`;
        maxLigIdx = Math.max(maxLigIdx, component);
        const list = ligComponents.get(component) ?? [];
        list.push({ anchorClass, position });
        ligComponents.set(component, list);
        continue;
      }
      const anchorClass = `@MC_${feaIdentifier(anchor.name)}`;
      if (isMark) see(anchorClass, name);
      attachments.push({
        kind: isMark ? "mkmk" : "mark",
        anchorClass,
        rule: `pos ${isMark ? "mark" : "base"} ${name} ${position} mark ${anchorClass};`,
      });
    }
    if (ligComponents.size > 0) {
      ligatures.push({ name, count: ligatureComponentCount(name, maxLigIdx), components: ligComponents });
    }
  }
  const usable = attachments.filter(({ anchorClass }) => classes.has(anchorClass));
  const mark = usable.filter(({ kind }) => kind === "mark").map(({ rule }) => rule);
  for (const { name, count, components } of ligatures) {
    const rendered = Array.from({ length: count }, (_, i) => {
      const entries = (components.get(i + 1) ?? []).filter(({ anchorClass }) => classes.has(anchorClass));
      return entries.length > 0 ? entries.map(({ anchorClass, position }) => `${position} mark ${anchorClass}`).join(" ") : "<anchor NULL>";
    });
    if (rendered.some((part) => part !== "<anchor NULL>")) {
      mark.push(`pos ligature ${name} ${rendered.join(" ligComponent ")};`);
    }
  }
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
  const curs = cursive.length > 0 ? [cursiveRtl ? "lookupflag RightToLeft IgnoreMarks;" : "lookupflag IgnoreMarks;", ...cursive] : [];
  return { classes: [...classes.values()].flat(), mark, mkmk, curs };
}
