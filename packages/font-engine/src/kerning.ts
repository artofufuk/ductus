import type { FontProject, KerningPair } from "@ductus/shared";

export function isLeftClass(name: string): boolean {
  return name.startsWith("@MMK_L_") || name.startsWith("public.kern1.");
}

export function isRightClass(name: string): boolean {
  return name.startsWith("@MMK_R_") || name.startsWith("public.kern2.");
}

export function classOfGlyph(
  project: FontProject,
  side: "left" | "right",
  glyphName: string
): string | null {
  const classes = project.kerningClasses[side];
  for (const [className, members] of Object.entries(classes)) {
    if (members.includes(glyphName)) {
      return className;
    }
  }
  return null;
}

export type KerningSource =
  | "glyph-glyph"
  | "glyph-class"
  | "class-glyph"
  | "class-class"
  | "none";

export function getKerningValue(
  project: FontProject,
  left: string,
  right: string
): { value: number; source: KerningSource } {
  const leftClass = isLeftClass(left) ? left : classOfGlyph(project, "left", left);
  const rightClass = isRightClass(right) ? right : classOfGlyph(project, "right", right);

  const pairMap = new Map<string, number>();
  for (const p of project.kerning) {
    pairMap.set(`${p.left}\0${p.right}`, p.value);
  }

  // 1. glyph-glyph
  if (!isLeftClass(left) && !isRightClass(right)) {
    const gg = pairMap.get(`${left}\0${right}`);
    if (gg !== undefined) return { value: gg, source: "glyph-glyph" };
  }

  // 2. glyph-class
  if (!isLeftClass(left) && rightClass) {
    const gc = pairMap.get(`${left}\0${rightClass}`);
    if (gc !== undefined) return { value: gc, source: "glyph-class" };
  }

  // 3. class-glyph
  if (leftClass && !isRightClass(right)) {
    const cg = pairMap.get(`${leftClass}\0${right}`);
    if (cg !== undefined) return { value: cg, source: "class-glyph" };
  }

  // 4. class-class
  if (leftClass && rightClass) {
    const cc = pairMap.get(`${leftClass}\0${rightClass}`);
    if (cc !== undefined) return { value: cc, source: "class-class" };
  }

  return { value: 0, source: "none" };
}

export function setKerningPair(
  project: FontProject,
  left: string,
  right: string,
  value: number
): FontProject {
  const filtered = project.kerning.filter((p) => !(p.left === left && p.right === right));
  if (value === 0) {
    return {
      ...project,
      kerning: filtered
    };
  }
  const nextPair: KerningPair = {
    left,
    right,
    value,
    exception: !isLeftClass(left) || !isRightClass(right)
  };
  return {
    ...project,
    kerning: [...filtered, nextPair]
  };
}

/**
 * Expands class-based and glyph-based kerning into flat glyph-level pairs.
 * Resolution priority: glyph-glyph > glyph-class > class-glyph > class-class.
 * Returns non-zero pairs only.
 */
export function flattenKerning(
  project: FontProject
): { left: string; right: string; value: number }[] {
  const resolved = new Map<string, { left: string; right: string; value: number; prio: number }>();

  const expandLeft = (side: string): string[] => {
    if (isLeftClass(side)) {
      return project.kerningClasses.left[side] ?? [];
    }
    return [side];
  };

  const expandRight = (side: string): string[] => {
    if (isRightClass(side)) {
      return project.kerningClasses.right[side] ?? [];
    }
    return [side];
  };

  for (const pair of project.kerning) {
    const lIsClass = isLeftClass(pair.left);
    const rIsClass = isRightClass(pair.right);
    const prio =
      !lIsClass && !rIsClass ? 4 : !lIsClass && rIsClass ? 3 : lIsClass && !rIsClass ? 2 : 1;

    const leftGlyphs = expandLeft(pair.left);
    const rightGlyphs = expandRight(pair.right);

    for (const lg of leftGlyphs) {
      for (const rg of rightGlyphs) {
        const key = `${lg}\0${rg}`;
        const existing = resolved.get(key);
        if (!existing || prio >= existing.prio) {
          resolved.set(key, { left: lg, right: rg, value: pair.value, prio });
        }
      }
    }
  }

  const out: { left: string; right: string; value: number }[] = [];
  for (const entry of resolved.values()) {
    if (entry.value !== 0) {
      out.push({ left: entry.left, right: entry.right, value: entry.value });
    }
  }
  return out;
}

export function setGlyphClass(
  project: FontProject,
  side: "left" | "right",
  className: string,
  glyphNames: string[]
): FontProject {
  const uniqueMembers = Array.from(new Set(glyphNames));
  const memberSet = new Set(uniqueMembers);
  const nextSideClasses: Record<string, string[]> = {};

  for (const [existingName, existingMembers] of Object.entries(project.kerningClasses[side])) {
    if (existingName === className) continue;
    const pruned = existingMembers.filter((g) => !memberSet.has(g));
    if (pruned.length > 0) {
      nextSideClasses[existingName] = pruned;
    }
  }

  if (uniqueMembers.length > 0) {
    nextSideClasses[className] = uniqueMembers;
  }

  return {
    ...project,
    kerningClasses: {
      ...project.kerningClasses,
      [side]: nextSideClasses
    }
  };
}
