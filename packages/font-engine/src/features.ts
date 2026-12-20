import type { FontProject, OpenTypeFeatureSpec } from "@ductus/shared";
import { isLeftClass, isRightClass } from "./kerning.js";

function sanitizeFeaIdent(raw: string): string {
  // Strip leading @ if present, replace invalid FEA identifier characters
  let name = raw.replace(/^@/, "");
  if (name.startsWith("public.kern1.")) {
    name = "MMK_L_" + name.slice("public.kern1.".length);
  } else if (name.startsWith("public.kern2.")) {
    name = "MMK_R_" + name.slice("public.kern2.".length);
  }
  name = name.replace(/[^A-Za-z0-9_.]/g, "_");
  if (!/^[A-Za-z_]/.test(name)) {
    name = "_" + name;
  }
  return name;
}

function feaClassName(raw: string): string {
  return "@" + sanitizeFeaIdent(raw);
}

function getFeatureSpec(project: FontProject, tag: string): OpenTypeFeatureSpec | undefined {
  return project.features.find((f) => f.tag === tag);
}

function isFeatureEnabled(project: FontProject, tag: string): boolean {
  const spec = getFeatureSpec(project, tag);
  return spec ? spec.enabled : true;
}

function isFeatureAuto(project: FontProject, tag: string): boolean {
  const spec = getFeatureSpec(project, tag);
  return spec ? spec.autoGenerate : true;
}

const STANDARD_LIGATURES: { name: string; components: string[] }[] = [
  { name: "f_f_i", components: ["f", "f", "i"] },
  { name: "f_f_l", components: ["f", "f", "l"] },
  { name: "f_f", components: ["f", "f"] },
  { name: "f_i", components: ["f", "i"] },
  { name: "fi", components: ["f", "i"] },
  { name: "f_l", components: ["f", "l"] },
  { name: "fl", components: ["f", "l"] }
];

const DISCRETIONARY_LIGATURES: { name: string; components: string[] }[] = [
  { name: "c_t", components: ["c", "t"] },
  { name: "s_t", components: ["s", "t"] },
  { name: "T_h", components: ["T", "h"] }
];

const DIGITS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];

/**
 * Generates complete, valid Adobe OpenType Feature File (FEA) source for a FontProject:
 * languagesystems, kerning classes, kern, mark/mkmk, locl (TRK/AZE), liga, dlig,
 * smcp, c2sc, ss01..ss20, frac, case, tnum, onum, sups, subs, ordn, zero,
 * plus any manual features (autoGenerate === false).
 */
export function generateFeatures(project: FontProject): string {
  const exportedGlyphs = new Set<string>();
  for (const [name, g] of Object.entries(project.glyphs)) {
    if (g.export !== false) {
      exportedGlyphs.add(name);
    }
  }

  const lines: string[] = [];

  // Check if Turkish/Azeri locl will be emitted
  const trkDotTarget = exportedGlyphs.has("i.loclTRK")
    ? "i.loclTRK"
    : exportedGlyphs.has("idotaccent")
      ? "idotaccent"
      : null;
  const emitLocl =
    isFeatureEnabled(project, "locl") &&
    isFeatureAuto(project, "locl") &&
    exportedGlyphs.has("i") &&
    trkDotTarget !== null;

  // 1. Language systems
  lines.push("languagesystem DFLT dflt;");
  lines.push("languagesystem latn dflt;");
  if (emitLocl) {
    lines.push("languagesystem latn TRK;");
    lines.push("languagesystem latn AZE;");
  }
  lines.push("");

  // Optional raw FEA header
  if (project.rawFeaHeader && project.rawFeaHeader.trim()) {
    lines.push(project.rawFeaHeader.trim());
    lines.push("");
  }

  // 2. Kerning classes
  const validLeftClasses = new Map<string, string>(); // raw name -> @FeaName
  const validRightClasses = new Map<string, string>();

  for (const [rawName, members] of Object.entries(project.kerningClasses.left)) {
    const filtered = members.filter((g) => exportedGlyphs.has(g));
    if (filtered.length === 0) continue;
    const feaName = feaClassName(rawName);
    validLeftClasses.set(rawName, feaName);
    lines.push(`${feaName} = [${filtered.join(" ")}];`);
  }

  for (const [rawName, members] of Object.entries(project.kerningClasses.right)) {
    const filtered = members.filter((g) => exportedGlyphs.has(g));
    if (filtered.length === 0) continue;
    const feaName = feaClassName(rawName);
    validRightClasses.set(rawName, feaName);
    lines.push(`${feaName} = [${filtered.join(" ")}];`);
  }

  if (validLeftClasses.size > 0 || validRightClasses.size > 0) {
    lines.push("");
  }

  // 3. Mark classes & mark/mkmk preparation
  const markClassEntries = new Map<string, { glyph: string; x: number; y: number }[]>();
  const baseAttachments = new Map<string, { anchor: string; x: number; y: number }[]>();
  const markToMarkAttachments = new Map<string, { anchor: string; x: number; y: number }[]>();

  for (const gName of exportedGlyphs) {
    const g = project.glyphs[gName];
    if (!g || g.anchors.length === 0) continue;
    const hasUnderscore = g.anchors.some((a) => a.name.startsWith("_"));

    for (const anchor of g.anchors) {
      if (anchor.name.startsWith("_")) {
        const cleanName = sanitizeFeaIdent(anchor.name.slice(1));
        const list = markClassEntries.get(cleanName) ?? [];
        list.push({ glyph: gName, x: Math.round(anchor.x), y: Math.round(anchor.y) });
        markClassEntries.set(cleanName, list);
      } else {
        const cleanName = sanitizeFeaIdent(anchor.name);
        if (hasUnderscore) {
          const list = markToMarkAttachments.get(gName) ?? [];
          list.push({ anchor: cleanName, x: Math.round(anchor.x), y: Math.round(anchor.y) });
          markToMarkAttachments.set(gName, list);
        } else {
          const list = baseAttachments.get(gName) ?? [];
          list.push({ anchor: cleanName, x: Math.round(anchor.x), y: Math.round(anchor.y) });
          baseAttachments.set(gName, list);
        }
      }
    }
  }

  const definedMarkClasses = new Set<string>();
  if (
    (isFeatureEnabled(project, "mark") && isFeatureAuto(project, "mark")) ||
    (isFeatureEnabled(project, "mkmk") && isFeatureAuto(project, "mkmk"))
  ) {
    for (const [anchorName, entries] of markClassEntries.entries()) {
      definedMarkClasses.add(anchorName);
      for (const e of entries) {
        lines.push(`markClass ${e.glyph} <anchor ${e.x} ${e.y}> @MC_${anchorName};`);
      }
    }
    if (definedMarkClasses.size > 0) {
      lines.push("");
    }
  }

  // Helper to emit a feature block
  const emitBlock = (tag: string, bodyLines: string[]) => {
    // A glyph may be substituted only once per lookup (feaLib rejects the
    // whole feature file otherwise): keep the first single substitution.
    let substituted = new Set<string>();
    const body = bodyLines.filter((bl) => {
      if (/^(script|language) /.test(bl)) {
        substituted = new Set<string>(); // a new script or language starts a new lookup
        return true;
      }
      const m = /^sub (\S+) by \S+;$/.exec(bl);
      if (!m) return true;
      if (substituted.has(m[1])) return false;
      substituted.add(m[1]);
      return true;
    });
    if (body.length === 0) return;
    lines.push(`feature ${tag} {`);
    for (const bl of body) {
      lines.push(`  ${bl}`);
    }
    lines.push(`} ${tag};`);
    lines.push("");
  };

  // 4. locl (TRK / AZE)
  if (emitLocl && trkDotTarget) {
    emitBlock("locl", [
      "script latn;",
      "language TRK;",
      `sub i by ${trkDotTarget};`,
      "language AZE;",
      `sub i by ${trkDotTarget};`
    ]);
  }

  // 5. frac
  if (isFeatureEnabled(project, "frac") && isFeatureAuto(project, "frac")) {
    const body: string[] = [];
    if (exportedGlyphs.has("one") && exportedGlyphs.has("slash") && exportedGlyphs.has("two") && exportedGlyphs.has("onehalf")) {
      body.push("sub one slash two by onehalf;");
    }
    if (exportedGlyphs.has("one") && exportedGlyphs.has("slash") && exportedGlyphs.has("four") && exportedGlyphs.has("onequarter")) {
      body.push("sub one slash four by onequarter;");
    }
    if (exportedGlyphs.has("three") && exportedGlyphs.has("slash") && exportedGlyphs.has("four") && exportedGlyphs.has("threequarters")) {
      body.push("sub three slash four by threequarters;");
    }
    emitBlock("frac", body);
  }

  // 6. sups
  if (isFeatureEnabled(project, "sups") && isFeatureAuto(project, "sups")) {
    const body: string[] = [];
    const supsMap: [string, string][] = [
      ["one", "onesuperior"],
      ["two", "twosuperior"],
      ["three", "threesuperior"]
    ];
    const used = new Set<string>();
    for (const g of exportedGlyphs) {
      if (g.endsWith(".sups")) {
        const base = g.slice(0, -5);
        if (exportedGlyphs.has(base)) {
          body.push(`sub ${base} by ${g};`);
          used.add(base);
        }
      }
    }
    for (const [base, sup] of supsMap) {
      if (!used.has(base) && exportedGlyphs.has(base) && exportedGlyphs.has(sup)) {
        body.push(`sub ${base} by ${sup};`);
      }
    }
    emitBlock("sups", body);
  }

  // 7. subs
  if (isFeatureEnabled(project, "subs") && isFeatureAuto(project, "subs")) {
    const body: string[] = [];
    for (const g of exportedGlyphs) {
      if (g.endsWith(".subs") || g.endsWith(".sinf")) {
        const base = g.replace(/\.(subs|sinf)$/, "");
        if (exportedGlyphs.has(base)) {
          body.push(`sub ${base} by ${g};`);
        }
      }
    }
    emitBlock("subs", body);
  }

  // 8. ordn
  if (isFeatureEnabled(project, "ordn") && isFeatureAuto(project, "ordn")) {
    const body: string[] = [];
    if (exportedGlyphs.has("a") && exportedGlyphs.has("ordfeminine")) {
      body.push("sub a by ordfeminine;");
    }
    if (exportedGlyphs.has("o") && exportedGlyphs.has("ordmasculine")) {
      body.push("sub o by ordmasculine;");
    }
    emitBlock("ordn", body);
  }

  // 9. smcp
  if (isFeatureEnabled(project, "smcp") && isFeatureAuto(project, "smcp")) {
    const body: string[] = [];
    for (const g of exportedGlyphs) {
      if (g.endsWith(".smcp") || g.endsWith(".sc")) {
        const base = g.replace(/\.(smcp|sc)$/, "");
        if (exportedGlyphs.has(base) && /^[a-z]/.test(base)) {
          body.push(`sub ${base} by ${g};`);
        }
      }
    }
    emitBlock("smcp", body);
  }

  // 10. c2sc: an explicit `X.c2sc` glyph wins over the lowercase small cap
  if (isFeatureEnabled(project, "c2sc") && isFeatureAuto(project, "c2sc")) {
    const targets = new Map<string, string>();
    for (const g of exportedGlyphs) {
      if (g.endsWith(".c2sc")) {
        const base = g.slice(0, -5);
        if (exportedGlyphs.has(base)) targets.set(base, g);
      }
    }
    for (const g of exportedGlyphs) {
      if (!/^[A-Z]$/.test(g) || targets.has(g)) continue;
      const lower = g.toLowerCase();
      const sc = exportedGlyphs.has(`${lower}.smcp`)
        ? `${lower}.smcp`
        : exportedGlyphs.has(`${lower}.sc`)
          ? `${lower}.sc`
          : null;
      if (sc) targets.set(g, sc);
    }
    emitBlock(
      "c2sc",
      [...targets.entries()].map(([base, target]) => `sub ${base} by ${target};`)
    );
  }

  // 11. case
  if (isFeatureEnabled(project, "case") && isFeatureAuto(project, "case")) {
    const body: string[] = [];
    for (const g of exportedGlyphs) {
      if (g.endsWith(".case")) {
        const base = g.slice(0, -5);
        if (exportedGlyphs.has(base)) {
          body.push(`sub ${base} by ${g};`);
        }
      }
    }
    emitBlock("case", body);
  }

  // 12. tnum
  if (isFeatureEnabled(project, "tnum") && isFeatureAuto(project, "tnum")) {
    const body: string[] = [];
    for (const d of DIGITS) {
      if (!exportedGlyphs.has(d)) continue;
      if (exportedGlyphs.has(`${d}.tnum`)) body.push(`sub ${d} by ${d}.tnum;`);
      else if (exportedGlyphs.has(`${d}.tf`)) body.push(`sub ${d} by ${d}.tf;`);
    }
    emitBlock("tnum", body);
  }

  // 13. onum
  if (isFeatureEnabled(project, "onum") && isFeatureAuto(project, "onum")) {
    const body: string[] = [];
    for (const d of DIGITS) {
      if (!exportedGlyphs.has(d)) continue;
      if (exportedGlyphs.has(`${d}.onum`)) body.push(`sub ${d} by ${d}.onum;`);
      else if (exportedGlyphs.has(`${d}.osf`)) body.push(`sub ${d} by ${d}.osf;`);
    }
    emitBlock("onum", body);
  }

  // 14. zero
  if (isFeatureEnabled(project, "zero") && isFeatureAuto(project, "zero")) {
    const body: string[] = [];
    if (exportedGlyphs.has("zero")) {
      if (exportedGlyphs.has("zero.zero")) body.push("sub zero by zero.zero;");
      else if (exportedGlyphs.has("zero.slash")) body.push("sub zero by zero.slash;");
    }
    emitBlock("zero", body);
  }

  // 15. liga
  if (isFeatureEnabled(project, "liga") && isFeatureAuto(project, "liga")) {
    const body: string[] = [];
    const seen = new Set<string>();
    for (const lig of STANDARD_LIGATURES) {
      const seqKey = lig.components.join(" ");
      if (seen.has(seqKey)) continue;
      if (exportedGlyphs.has(lig.name) && lig.components.every((c) => exportedGlyphs.has(c))) {
        body.push(`sub ${seqKey} by ${lig.name};`);
        seen.add(seqKey);
      }
    }
    emitBlock("liga", body);
  }

  // 16. dlig
  if (isFeatureEnabled(project, "dlig") && isFeatureAuto(project, "dlig")) {
    const body: string[] = [];
    const seen = new Set<string>();
    for (const lig of DISCRETIONARY_LIGATURES) {
      const seqKey = lig.components.join(" ");
      if (exportedGlyphs.has(lig.name) && lig.components.every((c) => exportedGlyphs.has(c))) {
        body.push(`sub ${seqKey} by ${lig.name};`);
        seen.add(seqKey);
      }
    }
    for (const g of exportedGlyphs) {
      if (g.endsWith(".dlig")) {
        const stem = g.slice(0, -5);
        const parts = stem.split("_");
        const seqKey = parts.join(" ");
        if (parts.length >= 2 && !seen.has(seqKey) && parts.every((c) => exportedGlyphs.has(c))) {
          body.push(`sub ${seqKey} by ${g};`);
          seen.add(seqKey);
        }
      }
    }
    emitBlock("dlig", body);
  }

  // 17. ss01 .. ss20
  for (let i = 1; i <= 20; i++) {
    const tag = `ss${String(i).padStart(2, "0")}`;
    if (!isFeatureEnabled(project, tag) || !isFeatureAuto(project, tag)) continue;
    const suffix = `.${tag}`;
    const body: string[] = [];
    for (const g of exportedGlyphs) {
      if (g.endsWith(suffix)) {
        const base = g.slice(0, -suffix.length);
        if (exportedGlyphs.has(base)) {
          body.push(`sub ${base} by ${g};`);
        }
      }
    }
    emitBlock(tag, body);
  }

  // 18. mark
  if (isFeatureEnabled(project, "mark") && isFeatureAuto(project, "mark")) {
    const body: string[] = [];
    for (const [baseGlyph, anchors] of baseAttachments.entries()) {
      const validAnchors = anchors.filter((a) => definedMarkClasses.has(a.anchor));
      if (validAnchors.length === 0) continue;
      for (const a of validAnchors) {
        body.push(`pos base ${baseGlyph} <anchor ${a.x} ${a.y}> mark @MC_${a.anchor};`);
      }
    }
    emitBlock("mark", body);
  }

  // 19. mkmk
  if (isFeatureEnabled(project, "mkmk") && isFeatureAuto(project, "mkmk")) {
    const body: string[] = [];
    for (const [markGlyph, anchors] of markToMarkAttachments.entries()) {
      const validAnchors = anchors.filter((a) => definedMarkClasses.has(a.anchor));
      if (validAnchors.length === 0) continue;
      for (const a of validAnchors) {
        body.push(`pos mark ${markGlyph} <anchor ${a.x} ${a.y}> mark @MC_${a.anchor};`);
      }
    }
    emitBlock("mkmk", body);
  }

  // 20. kern
  if (isFeatureEnabled(project, "kern") && isFeatureAuto(project, "kern")) {
    const ggRules: string[] = [];
    const gcRules: string[] = [];
    const cgRules: string[] = [];
    const ccRules: string[] = [];

    for (const pair of project.kerning) {
      const val = Math.round(pair.value);
      if (val === 0) continue;
      const lIsClass = isLeftClass(pair.left);
      const rIsClass = isRightClass(pair.right);

      const leftToken = lIsClass
        ? validLeftClasses.get(pair.left)
        : exportedGlyphs.has(pair.left)
          ? pair.left
          : undefined;
      const rightToken = rIsClass
        ? validRightClasses.get(pair.right)
        : exportedGlyphs.has(pair.right)
          ? pair.right
          : undefined;

      if (!leftToken || !rightToken) continue;

      if (!lIsClass && !rIsClass) {
        ggRules.push(`pos ${leftToken} ${rightToken} ${val};`);
      } else if (!lIsClass && rIsClass) {
        gcRules.push(`enum pos ${leftToken} ${rightToken} ${val};`);
      } else if (lIsClass && !rIsClass) {
        cgRules.push(`enum pos ${leftToken} ${rightToken} ${val};`);
      } else {
        ccRules.push(`pos ${leftToken} ${rightToken} ${val};`);
      }
    }

    const body = [...ggRules, ...gcRules, ...cgRules, ...ccRules];
    emitBlock("kern", body);
  }

  // 21. Manual features (enabled === true && autoGenerate === false)
  for (const spec of project.features) {
    if (!spec.enabled || spec.autoGenerate) continue;
    const code = spec.code.trim();
    if (!code) continue;
    if (/^\s*feature\s+\w+\s*\{/.test(code)) {
      lines.push(code);
      lines.push("");
    } else {
      lines.push(`feature ${spec.tag} {`);
      for (const line of code.split(/\r?\n/)) {
        lines.push(`  ${line}`);
      }
      lines.push(`} ${spec.tag};`);
      lines.push("");
    }
  }

  return lines.join("\n").trimEnd() + "\n";
}
