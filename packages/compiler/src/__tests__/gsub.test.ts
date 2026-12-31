import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildGsubFromFea, compileTTF } from "../index.js";
import { FEA, fontToolsSince, glyph, needsRecentFontTools, needsFontTools, project, rect, rng, sampleProject } from "./helpers.js";

describe("built-in GSUB compiler", () => {
  const ids = new Map(["f", "i", "fi", "f_f_i", "a", "b"].map((g, i) => [g, i + 1]));

  it("compiles single and ligature substitutions with feature, script and language records", () => {
    const res = buildGsubFromFea(
      "languagesystem DFLT dflt;\nfeature liga { sub f f i by f_f_i; sub f i by fi; } liga;\nfeature salt { sub a by b; } salt;",
      ids
    );
    assert.deepEqual(res.unsupported, []);
    assert.deepEqual(res.warnings, []);
    assert.equal(res.lookupCount, 2);
    assert.equal(res.maxContext, 3);
    assert.ok(res.gsub);
    const view = new DataView(res.gsub.buffer, res.gsub.byteOffset, res.gsub.byteLength);
    assert.equal(view.getUint16(0), 1); // majorVersion
  });

  it("reports what it cannot compile instead of guessing", () => {
    const res = buildGsubFromFea(
      [
        "languagesystem DFLT dflt;",
        "lookup L1 { sub a by b; } L1;",
        "feature calt { sub a' f by b; ignore sub f i'; sub a from [b f]; sub a by f i; lookupflag IgnoreMarks; pos a b 10; } calt;",
        "feature kern { pos a b -10; } kern;",
        "table hhea { } hhea;",
      ].join("\n"),
      ids
    );
    // The named lookup, the contextual and ignore rules, the alternates and the
    // multiple substitution compile; the table block and positioning (which
    // compileFeaLayout returns as GPOS lookups) are reported, quoted as written.
    assert.ok(res.gsub);
    assert.equal(res.lookupCount, 5);
    assert.deepEqual(res.unsupported, [
      "line 5: table hhea { ... }",
      "positioning rules outside kern, mark, mkmk and dist (compiled by compileFeaLayout)",
    ]);
  });

  it("skips rules with unknown glyphs and conflicting substitutions with warnings", () => {
    const res = buildGsubFromFea("feature salt { sub a by nothere; sub a by b; sub a by f; } salt;", ids);
    assert.equal(res.lookupCount, 1);
    assert.equal(res.warnings.length, 2);
    assert.match(res.warnings[0], /'nothere'/);
    assert.match(res.warnings[1], /twice/);
  });

  it("starts a lookup where a script is named again, and keeps the rules of a language that is", () => {
    const again = buildGsubFromFea("languagesystem DFLT dflt;\nfeature salt { sub a by b; script DFLT; sub f by i; script DFLT; sub f i by fi; } salt;", ids);
    assert.deepEqual([again.warnings, again.lookupCount], [[], 3]);
    const feature = (languages: string) => buildGsubFromFea(`languagesystem DFLT dflt;\nlanguagesystem cyrl SRB;\nfeature salt { sub a by b; script cyrl; sub f by i; ${languages} } salt;`, ids);
    const once = feature("language SRB;");
    assert.deepEqual(feature("language SRB; language SRB;"), once);
    assert.equal(once.lookupCount, 2);
  });

  it("matches fontTools feaLib on scripts, languages, features and lookups", needsFontTools, () => {
    const p = sampleProject();
    const { bytes, report } = compileTTF(p, { features: FEA });
    assert.deepEqual(report.unsupportedFeatures, []);
    assert.equal(report.substitutionLookups, 5);
    const dir = mkdtempSync(join(tmpdir(), "ductus-gsub-"));
    try {
      writeFileSync(join(dir, "font.ttf"), bytes);
      writeFileSync(join(dir, "features.fea"), FEA);
      const script = `
import sys, json
from fontTools.ttLib import TTFont
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.feaLib.builder import addOpenTypeFeaturesFromString

def semantics(font):
    t = font["GSUB"].table
    def lookup(i):
        L = t.LookupList.Lookup[i]
        out = []
        for st in L.SubTable:
            if L.LookupType == 1:
                out.append(["single", sorted(st.mapping.items())])
            else:
                out.append(["liga", sorted((k, sorted((tuple(l.Component), l.LigGlyph) for l in v)) for k, v in st.ligatures.items())])
        return json.dumps(out)
    res = {}
    for sr in t.ScriptList.ScriptRecord:
        langs = [("dflt", sr.Script.DefaultLangSys)] if sr.Script.DefaultLangSys else []
        langs += [(r.LangSysTag.strip(), r.LangSys) for r in sr.Script.LangSysRecord]
        for tag, ls in langs:
            feats = {}
            for fi in ls.FeatureIndex:
                fr = t.FeatureList.FeatureRecord[fi]
                feats.setdefault(fr.FeatureTag, []).extend(lookup(i) for i in sorted(fr.Feature.LookupListIndex))
            res[sr.ScriptTag + "/" + tag] = feats
    return res

ours = TTFont(sys.argv[1])
order = ours.getGlyphOrder()
fb = FontBuilder(1000, isTTF=True)
fb.setupGlyphOrder(order)
fb.setupCharacterMap({})
fb.setupGlyf({g: TTGlyphPen(None).glyph() for g in order})
fb.setupHorizontalMetrics({g: (500, 0) for g in order})
fb.setupHorizontalHeader(ascent=800, descent=-200)
fb.setupNameTable({"familyName": "T", "styleName": "R"})
fb.setupOS2(); fb.setupPost(); fb.setupMaxp()
addOpenTypeFeaturesFromString(fb.font, open(sys.argv[2]).read())
a, b = semantics(ours), semantics(fb.font)
assert a == b, json.dumps({"ours": a, "feaLib": b})
assert ours["OS/2"].usMaxContext == 3
print("GSUB_MATCH", len(a))
`;
      const out = execFileSync("python3", ["-c", script, join(dir, "font.ttf"), join(dir, "features.fea")]).toString();
      assert.match(out, /GSUB_MATCH 3/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

/** Random feature files over a small glyph set, in the FEA subset the compiler supports. */
function randomFea(r: () => number, glyphs: string[]): string {
  const pick = <T>(a: T[]): T => a[Math.floor(r() * a.length)];
  const systems: [string, string][] = [["DFLT", "dflt"], ["latn", "dflt"]];
  if (r() < 0.6) systems.push(["latn", "TRK"]);
  if (r() < 0.4) systems.push(["latn", "AZE"]);
  if (r() < 0.3) systems.push(["cyrl", "dflt"]);
  if (r() < 0.2) systems.push(["cyrl", "SRB"]);
  let fea = systems.map(([s, l]) => `languagesystem ${s} ${l};`).join("\n") + "\n";
  const classes = r() < 0.5;
  if (classes) fea += `@C1 = [${glyphs.slice(0, 3).join(" ")}];\n@C2 = [${glyphs.slice(3, 6).join(" ")}];\n`;
  const features = 1 + Math.floor(r() * 4);
  for (let f = 0; f < features; f++) {
    const tag = pick(["liga", "calt", "ss01", "smcp", "locl", "salt"]);
    fea += `feature ${tag} {\n`;
    const used = new Set<string>();
    const rules = 1 + Math.floor(r() * 7);
    for (let q = 0; q < rules; q++) {
      const t = r();
      if (t < 0.15) {
        fea += `  script ${pick(["latn", "cyrl", "DFLT"])};\n`;
        used.clear();
      } else if (t < 0.3) {
        fea += `  language ${pick(["TRK", "AZE", "SRB", "dflt"])}${pick(["", " exclude_dflt", " include_dflt"])};\n`;
        used.clear();
      } else if (t < 0.7) {
        const a = pick(glyphs);
        if (used.has(a)) continue;
        used.add(a);
        fea += `  sub ${a} by ${pick(glyphs)};\n`;
      } else if (t < 0.8 && classes) {
        if (glyphs.slice(0, 3).some((x) => used.has(x))) continue;
        for (const x of glyphs.slice(0, 3)) used.add(x);
        fea += "  sub @C1 by @C2;\n";
      } else {
        const n = 2 + Math.floor(r() * 2);
        fea += `  sub ${Array.from({ length: n }, () => pick(glyphs)).join(" ")} by ${pick(glyphs)};\n`;
      }
    }
    fea += `} ${tag};\n`;
  }
  return fea;
}

/**
 * Whether `fea` names a script or a language again that its rules are for
 * already. feaLib 4.66 has this right: the rules after it are in a lookup of
 * their own, and those of the language stay. Earlier ones go on in the lookup
 * before, or lose rules.
 */
function namesAgain(fea: string): boolean {
  let script = "DFLT";
  let languages = new Set<string>();
  for (const line of fea.split("\n")) {
    const [, kind, tag] = /^ *(feature|script|language) (\w+)/.exec(line) ?? [];
    if (kind === "feature") [script, languages] = ["DFLT", new Set()];
    else if (kind === "script") {
      if (tag === script) return true;
      [script, languages] = [tag, new Set()];
    } else if (kind === "language") {
      if (languages.has(tag)) return true;
      languages.add(tag);
    }
  }
  return false;
}

describe("built-in GSUB compiler against feaLib on random feature files", () => {
  it("agrees on every script, language, feature and lookup", needsRecentFontTools, () => {
    const letters = "abcdefghijkl".split("");
    const p = project(letters.map((l, i) => glyph(l, 0x61 + i, [rect(0, 0, 100 + i, 100)])));
    const r = rng(1234);
    const dir = mkdtempSync(join(tmpdir(), "ductus-gsub-fuzz-"));
    try {
      let cases = 0;
      let again = 0;
      for (let k = 0; k < 60; k++) {
        const fea = randomFea(r, letters);
        const { bytes, report } = compileTTF(p, { features: fea });
        if (report.unsupportedFeatures.length > 0 || report.warnings.length > 0) continue; // feaLib rejects these
        if (!fontToolsSince(4, 66) && namesAgain(fea)) {
          again++;
          continue;
        }
        writeFileSync(join(dir, `${cases}.ttf`), bytes);
        writeFileSync(join(dir, `${cases}.fea`), fea);
        cases++;
      }
      assert.ok(cases + again >= 40, `only ${cases + again} usable cases`);
      const script = `
import sys, json, os
from fontTools.ttLib import TTFont
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.feaLib.builder import addOpenTypeFeaturesFromString

def semantics(font):
    if "GSUB" not in font: return {}
    t = font["GSUB"].table
    def lookup(i):
        L = t.LookupList.Lookup[i]
        out = []
        for st in L.SubTable:
            if L.LookupType == 1:
                out.append(["single", sorted(st.mapping.items())])
            else:
                out.append(["liga", sorted((k, sorted((tuple(l.Component), l.LigGlyph) for l in v)) for k, v in st.ligatures.items())])
        return json.dumps(out)
    res = {}
    for sr in t.ScriptList.ScriptRecord:
        langs = [("dflt", sr.Script.DefaultLangSys)] if sr.Script.DefaultLangSys else []
        langs += [(r.LangSysTag.strip(), r.LangSys) for r in sr.Script.LangSysRecord]
        for tag, ls in langs:
            feats = {}
            for fi in ls.FeatureIndex:
                fr = t.FeatureList.FeatureRecord[fi]
                feats.setdefault(fr.FeatureTag, []).extend(lookup(i) for i in sorted(fr.Feature.LookupListIndex))
            res[sr.ScriptTag + "/" + tag] = feats
    return res

d = sys.argv[1]
n = int(sys.argv[2])
least = int(sys.argv[3])
matched = 0
for k in range(n):
    ours = TTFont(os.path.join(d, "%d.ttf" % k))
    order = ours.getGlyphOrder()
    fb = FontBuilder(1000, isTTF=True)
    fb.setupGlyphOrder(order)
    fb.setupCharacterMap({})
    fb.setupGlyf({g: TTGlyphPen(None).glyph() for g in order})
    fb.setupHorizontalMetrics({g: (500, 0) for g in order})
    fb.setupHorizontalHeader(ascent=800, descent=-200)
    fb.setupNameTable({"familyName": "T", "styleName": "R"})
    fb.setupOS2(); fb.setupPost(); fb.setupMaxp()
    try:
        addOpenTypeFeaturesFromString(fb.font, open(os.path.join(d, "%d.fea" % k)).read())
    except TypeError:
        # Upstream fontTools feaLib bug: exclude_dflt when script/dflt has no lookups yet
        continue
    a, b = semantics(ours), semantics(fb.font)
    assert a == b, "case %d differs:\\n%s\\n%s" % (k, json.dumps(a), json.dumps(b))
    matched += 1
assert matched >= least, "only %d cases compared" % matched
print("ALL_MATCH", matched)
`;
      const out = execFileSync("python3", ["-c", script, dir, String(cases), String(40 - again)]).toString();
      assert.match(out, /ALL_MATCH \d+/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
