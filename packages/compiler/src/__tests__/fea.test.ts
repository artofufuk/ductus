// Hand-written feature code: named lookups, lookupflag, chaining contextual
// substitution, ignore rules and pair positioning, checked against fontTools
// feaLib by shaping the same text with HarfBuzz in both fonts.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { GlyphAnchor } from "@ductus/shared";
import { compileFeaLayout, compileOTF, compileTTF } from "../index.js";
import { glyph, needsFontTools, project, rect, rng } from "./helpers.js";

const NAMES = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"];
const ids = new Map([...NAMES, "m1", "m2"].map((g, i) => [g, i + 2]));

function lookupTypes(table: Uint8Array): number[] {
  const v = new DataView(table.buffer, table.byteOffset, table.byteLength);
  const list = v.getUint16(8);
  const count = v.getUint16(list);
  const out: number[] = [];
  for (let i = 0; i < count; i++) out.push(v.getUint16(list + v.getUint16(list + 2 + i * 2)));
  return out;
}

describe("feature code compiler", () => {
  it("compiles named lookups, contextual rules, ignore rules and lookup flags", () => {
    const res = compileFeaLayout(
      [
        "languagesystem DFLT dflt;",
        "@V = [a e i];",
        "lookup SWAP { sub b by c; } SWAP;",
        "feature calt {",
        "  ignore sub a b' c, d b';",
        "  sub @V b' lookup SWAP d;",
        "  sub f g' by h;",
        "  lookupflag IgnoreMarks;",
        "  sub f g h' by a;",
        "  sub a b c' d' by j;",
        "} calt;",
      ].join("\n"),
      ids
    );
    assert.deepEqual(res.unsupported, []);
    assert.deepEqual(res.warnings, []);
    assert.ok(res.gsub);
    // SWAP (single), the chain without flags, its inline single, the flagged
    // chain and its inline single and ligature lookups.
    assert.deepEqual(lookupTypes(res.gsub), [1, 6, 1, 6, 1, 4]);
    assert.equal(res.gsubLookups, 6);
    // Input plus lookahead, as fontTools computes usMaxContext.
    assert.equal(res.maxContext, 2);
    assert.equal(res.needsGlyphClasses, true);
  });

  it("compiles pair positioning outside the features built from data", () => {
    const res = compileFeaLayout(
      [
        "languagesystem DFLT dflt;",
        "languagesystem latn dflt;",
        "@L = [a b];",
        "feature kern { pos a b -10; } kern;",
        "feature dist { pos a c -20; pos @L [c d] -30; enum pos @L e -40; pos f g <0 0 -50 0>; } dist;",
      ].join("\n"),
      ids,
      { positioningFromData: ["kern"] }
    );
    assert.deepEqual(res.unsupported, []);
    assert.equal(res.gsub, null);
    assert.equal(res.gposLookups, 1);
    assert.equal(res.gpos.encode(0)[0].type, 2);
    // Glyph pairs (format 1) and one class subtable (format 2).
    assert.deepEqual(
      res.gpos.encode(0)[0].subtables.map((t) => (t[0] << 8) | t[1]),
      [1, 2]
    );
    assert.deepEqual([...res.gpos.features.keys()], ["dist"]);
    assert.deepEqual([...res.gpos.features.get("dist")!.keys()], ["DFLT/dflt", "latn/dflt"]);
    assert.equal(res.maxContext, 2);
  });

  it("keeps class subtables apart unless their first glyphs overlap, as feaLib does", () => {
    // [a b] and [a d] overlap: one subtable over refined classes.
    const merged = compileFeaLayout("feature cpsp { pos [a b] c -10; pos [a d] c -20; pos [a b] e -30; } cpsp;", ids);
    assert.deepEqual(merged.unsupported, []);
    assert.equal(merged.gpos.encode(0)[0].subtables.length, 1);
    // [c d] and [d e] overlap on the right only: two batches, two subtables.
    const apart = compileFeaLayout("feature cpsp { pos [a b] [c d] -10; pos [f g] [d e] -20; } cpsp;", ids);
    assert.equal(apart.gpos.encode(0)[0].subtables.length, 2);
  });

  it("reports what it cannot compile instead of guessing", () => {
    const res = compileFeaLayout(
      [
        "languagesystem DFLT dflt;",
        "lookup MIXED { sub a by b; pos a b 10; } MIXED;",
        "feature calt {",
        "  sub [a b] by f i;",
        "  sub a' b' by f i;",
        "  sub [a-c] by d;",
        "  sub a' lookup NOPE b;",
        "  pos a' b 10;",
        "  pos a' <1 2 3 4> lookup L b;",
        "  pos a b <1 0 -10 0>;",
        "  lookupflag MarkAttachmentType @X;",
        "  pos a -10 b -20;",
        "  lookup INNER { script latn; sub a by b; } INNER;",
        "} calt;",
        "table GDEF { } GDEF;",
      ].join("\n"),
      ids
    );
    const lines = res.unsupported.map((u) => u.replace(/^line \d+: /, ""));
    assert.deepEqual(lines, [
      "pos a b 10;",
      "sub [a b] by f i;",
      "sub a' b' by f i;",
      "sub [a-c] by d;",
      "sub a' lookup NOPE b;",
      "pos a' b 10;",
      "pos a' <1 2 3 4> lookup L b;",
      "pos a b <1 0 -10 0>;",
      "lookupflag MarkAttachmentType @X;",
      "pos a -10 b -20;",
      "script latn;",
      "table GDEF { ... }",
    ]);
    assert.deepEqual(res.warnings, []);
  });

  it("compiles multiple and alternate substitution, and leaves aalt to a full compiler", () => {
    const res = compileFeaLayout(
      [
        "feature ccmp { sub a by b c; sub d by NULL; sub e by f; sub a b' by c d; } ccmp;",
        "feature salt { sub a from [b c d]; sub e from [f]; } salt;",
        "feature aalt { feature salt; } aalt;",
      ].join("\n"),
      ids
    );
    assert.deepEqual(res.unsupported, ["line 3: feature salt;"]);
    assert.ok(res.gsub);
    // ccmp: the multiple lookup (with its single rule promoted), the chain and its multiple lookup; salt: alternates.
    assert.deepEqual(lookupTypes(res.gsub), [2, 6, 2, 3]);
  });

  it("never throws on malformed feature code, and builds valid tables from what it accepts", () => {
    const r = rng(99);
    const vocab = [
      "feature", "lookup", "sub", "pos", "by", "from", "ignore", "enum", "script", "language", "languagesystem",
      "lookupflag", "IgnoreMarks", "RightToLeft", "NULL", "{", "}", ";", "[", "]", "'", ",", "<", ">", "@C", "=",
      "a", "b", "c", "d", "e", "f", "-", "10", "-20", "0", "calt", "liga", "kern", "L1", "DFLT", "dflt", "latn",
      "TRK", "markClass", "useExtension", "exclude_dflt", "include_dflt", "required", "table", "GDEF", "\\a",
      "x-y", "99999", "#c",
    ];
    const p = project(NAMES.map((n, i) => glyph(n, 0x61 + i, [rect(0, 0, 400, 500)])));
    for (let k = 0; k < 3000; k++) {
      const toks: string[] = [];
      for (let i = 0, n = 1 + Math.floor(r() * 60); i < n; i++) toks.push(vocab[Math.floor(r() * vocab.length)]);
      const fea = toks.join(" ");
      assert.doesNotThrow(() => compileFeaLayout(fea, ids, { positioningFromData: [] }), fea);
      if (k % 10 === 0) assert.doesNotThrow(() => compileTTF(p, { features: fea, includeKerning: false }), fea);
    }
  });

  it("compiles single and contextual positioning", () => {
    const res = compileFeaLayout(
      [
        "languagesystem DFLT dflt;",
        "lookup RAISE { pos [a b] <0 50 0 0>; } RAISE;",
        "feature cpsp { pos a 20; pos [b c] <5 0 10 0>; } cpsp;",
        "feature dist { pos a b' 30 c; pos d' lookup RAISE e; ignore pos f g'; pos f' -10 g' <0 0 -20 0>; } dist;",
      ].join("\n"),
      ids,
      { positioningFromData: [] }
    );
    assert.deepEqual(res.unsupported, []);
    assert.deepEqual(res.warnings, []);
    // RAISE, cpsp's single positioning, dist's chain and the single positioning its inline values use.
    const lookups = res.gpos.encode(3);
    assert.deepEqual(lookups.map((l) => l.type), [1, 1, 8, 1]);
    // The chain calls RAISE and the inline lookup at their indices in a lookup list that starts at 3.
    const chain = lookups[2].subtables;
    const called = chain.flatMap((st) => {
      const v = new DataView(st.buffer, st.byteOffset, st.byteLength);
      let p = 2 + 2 + v.getUint16(2) * 2;
      p += 2 + v.getUint16(p) * 2;
      p += 2 + v.getUint16(p) * 2;
      const n = v.getUint16(p);
      return Array.from({ length: n }, (_, k) => v.getUint16(p + 2 + k * 4 + 2));
    });
    assert.deepEqual(called.sort(), [3, 6, 6, 6]);
    assert.equal(res.maxContext, 2);
  });

  it("leaves vertical positioning to a full compiler", () => {
    const res = compileFeaLayout("feature vkrn { pos a b -40; } vkrn;", ids);
    assert.equal(res.gposLookups, 0);
    assert.deepEqual(res.unsupported, ["line 1: pos a b -40;"]);
  });
});

// ---------------------------------------------------------------------------
// Differential test against feaLib

function anchor(name: string, x: number, y: number): GlyphAnchor {
  return { name, x, y } as GlyphAnchor;
}

function diffProject() {
  const glyphs = NAMES.map((n, i) =>
    glyph(n, 0x61 + i, [rect(40, 0, 460 + i * 10, 500)], { anchors: [anchor("top", 250, 520)] })
  );
  glyphs.push(glyph("m1", 0x300, [rect(-80, 520, -20, 600)], { advanceWidth: 0, anchors: [anchor("_top", -50, 520)] }));
  glyphs.push(glyph("m2", 0x301, [rect(-80, 520, -20, 600)], { advanceWidth: 0, anchors: [anchor("_top", -50, 520)] }));
  return project(glyphs);
}

/** Random feature code within what the built-in compiler supports. */
function randomFea(r: () => number): string {
  const pick = <T>(xs: T[]): T => xs[Math.floor(r() * xs.length)];
  const g = () => pick(NAMES);
  const cls = () => {
    const set = new Set<string>();
    const n = 2 + Math.floor(r() * 3);
    while (set.size < n) set.add(g());
    return `[${[...set].join(" ")}]`;
  };
  const item = () => (r() < 0.25 ? cls() : g());
  const lines: string[] = ["languagesystem DFLT dflt;"];
  if (r() < 0.3) lines.push("languagesystem latn dflt;");
  lines.push("@C1 = [a c e g];", "@C2 = [b d f];");
  const named: string[] = [];
  for (let k = 0; k < 1 + Math.floor(r() * 3); k++) {
    const name = `L${k}`;
    const flag = r() < 0.3 ? "lookupflag IgnoreMarks; " : "";
    const rules: string[] = [];
    const used = new Set<string>();
    for (let n = 0; n < 1 + Math.floor(r() * 3); n++) {
      const from = g();
      if (used.has(from)) continue;
      used.add(from);
      rules.push(`sub ${from} by ${g()};`);
    }
    lines.push(`lookup ${name} { ${flag}${rules.join(" ")} } ${name};`);
    named.push(name);
  }
  // Named positioning lookups: single positioning only, glyphs positioned once.
  const posNamed: string[] = [];
  for (let k = 0; k < Math.floor(r() * 3); k++) {
    const name = `P${k}`;
    const used = new Set<string>();
    const rules: string[] = [];
    for (let n = 0; n < 1 + Math.floor(r() * 3); n++) {
      const from = g();
      if (used.has(from)) continue;
      used.add(from);
      rules.push(`pos ${from} <${Math.floor(r() * 60) - 30} ${Math.floor(r() * 60) - 30} ${Math.floor(r() * 60) - 30} 0>;`);
    }
    lines.push(`lookup ${name} { ${rules.join(" ")} } ${name};`);
    posNamed.push(name);
  }
  for (const tag of ["ccmp", "calt", "liga", "salt", "kern", "dist"]) {
    if (r() < 0.25) continue;
    const rules: string[] = [];
    const alternated = new Set<string>();
    for (let n = 0; n < 2 + Math.floor(r() * 6); n++) {
      const kind = r();
      if (tag === "salt") {
        const from = g();
        if (kind < 0.7 && !alternated.has(from)) {
          alternated.add(from);
          rules.push(`sub ${from} from [${g()} ${g()}${r() < 0.5 ? ` ${g()}` : ""}];`);
        } else rules.push(`sub ${g()} by ${g()};`);
        continue;
      }
      if (tag === "ccmp") {
        if (kind < 0.4) rules.push(`sub ${g()} by ${g()} ${g()}${r() < 0.4 ? ` ${g()}` : ""};`);
        else if (kind < 0.55) rules.push(`sub ${g()} by NULL;`);
        else if (kind < 0.8) rules.push(`sub ${item()} ${g()}' ${r() < 0.5 ? item() : ""} by ${g()} ${g()};`);
        else rules.push(`sub ${g()} by ${g()};`);
        continue;
      }
      if (tag === "kern" || tag === "dist") {
        const v = () => Math.floor(r() * 200) - 100;
        const record = () => (r() < 0.5 ? `${v()}` : `<${v()} ${v()} ${v()} ${r() < 0.5 ? 0 : v()}>`);
        if (kind < 0.08) rules.push("lookupflag IgnoreMarks;");
        else if (kind < 0.3) rules.push(`pos ${g()} ${g()} ${v()};`);
        else if (kind < 0.5) rules.push(`pos ${pick([cls(), "@C1", g()])} ${pick([cls(), "@C2"])} ${v()};`);
        else if (kind < 0.58) rules.push(`enum pos ${pick(["@C1", cls()])} ${g()} ${v()};`);
        else if (kind < 0.7) rules.push(`pos ${item()} ${record()};`);
        else if (kind < 0.82) rules.push(`pos ${r() < 0.6 ? `${item()} ` : ""}${g()}' ${record()}${r() < 0.4 ? ` ${g()}' ${record()}` : ""} ${r() < 0.5 ? item() : ""};`);
        else if (kind < 0.92 && posNamed.length > 0) rules.push(`pos ${item()} ${g()}' lookup ${pick(posNamed)} ${r() < 0.5 ? item() : ""};`);
        else rules.push(`ignore pos ${item()} ${g()}'${r() < 0.5 ? ` ${item()}` : ""};`);
        continue;
      }
      if (kind < 0.12) rules.push(pick(["lookupflag IgnoreMarks;", "lookupflag 0;"]));
      else if (kind < 0.25) rules.push(`sub ${g()} by ${g()};`);
      else if (kind < 0.4) rules.push(`sub ${item()} ${g()}${r() < 0.4 ? ` ${g()}` : ""} by ${g()};`);
      else if (kind < 0.6) rules.push(`sub ${r() < 0.7 ? `${item()} ` : ""}${g()}' ${r() < 0.5 ? item() : ""} by ${g()};`);
      else if (kind < 0.72) rules.push(`sub ${item()} ${g()}' ${g()}' ${r() < 0.5 ? item() : ""} by ${g()};`);
      else if (kind < 0.88 && named.length > 0) rules.push(`sub ${item()} ${g()}' lookup ${pick(named)} ${r() < 0.5 ? item() : ""};`);
      else rules.push(`ignore sub ${item()} ${g()}'${r() < 0.5 ? ` ${item()}` : ""}${r() < 0.3 ? `, ${g()}' ${g()}` : ""};`);
    }
    lines.push(`feature ${tag} {`, ...rules.map((x) => `  ${x}`), `} ${tag};`);
  }
  return lines.join("\n");
}

describe("feature code against feaLib", () => {
  it("shapes random text exactly as feaLib's tables do", needsFontTools, () => {
    const r = rng(20261221);
    const p = diffProject();
    const dir = mkdtempSync(join(tmpdir(), "ductus-fea-"));
    try {
      const cases: { fea: string; files: string[] }[] = [];
      for (let k = 0; k < 120; k++) {
        const fea = randomFea(r);
        const options = { features: fea, includeKerning: false, includeMarks: false };
        const ttf = compileTTF(p, options);
        assert.deepEqual(ttf.report.unsupportedFeatures, [], fea);
        // Conflicting rules are an error in feaLib and a warning here.
        if (ttf.report.warnings.length > 0) continue;
        writeFileSync(join(dir, `${k}.ttf`), ttf.bytes);
        writeFileSync(join(dir, `${k}.otf`), compileOTF(p, options).bytes);
        writeFileSync(join(dir, `${k}.fea`), fea);
        cases.push({ fea, files: [`${k}.ttf`, `${k}.otf`] });
      }
      const texts: string[] = [];
      for (let k = 0; k < 60; k++) {
        let s = "";
        for (let n = 0; n < 2 + Math.floor(r() * 8); n++) {
          s += r() < 0.15 ? String.fromCodePoint(0x300 + Math.floor(r() * 2)) : NAMES[Math.floor(r() * NAMES.length)];
        }
        texts.push(s);
      }
      writeFileSync(join(dir, "cases.json"), JSON.stringify({ cases, texts }));
      const script = `
import sys, json, os, io
from fontTools.ttLib import TTFont
from fontTools.feaLib.builder import addOpenTypeFeaturesFromString
from fontTools.feaLib.error import FeatureLibError
try:
    import uharfbuzz as hb
except ImportError:
    print("FEA_SKIP")
    sys.exit(0)

d = sys.argv[1]
spec = json.load(open(os.path.join(d, "cases.json")))

def shape(data, text):
    font = hb.Font(hb.Face(hb.Blob(data)))
    buf = hb.Buffer()
    buf.add_str(text)
    buf.guess_segment_properties()
    hb.shape(font, buf, {"salt": True})
    return [(i.codepoint, i.cluster, p.x_advance, p.y_advance, p.x_offset, p.y_offset) for i, p in zip(buf.glyph_infos, buf.glyph_positions)]

checked = skipped = changed = 0
for case in spec["cases"]:
    for name in case["files"]:
        path = os.path.join(d, name)
        ours = open(path, "rb").read()
        ref = TTFont(path)
        for tag in ("GSUB", "GPOS"):
            if tag in ref:
                del ref[tag]
        try:
            addOpenTypeFeaturesFromString(ref, case["fea"], tables=["GSUB", "GPOS"])
        except FeatureLibError:
            skipped += 1
            continue
        out = io.BytesIO()
        ref.save(out)
        theirs = out.getvalue()
        for text in spec["texts"]:
            a = shape(ours, text)
            b = shape(theirs, text)
            assert a == b, (name, case["fea"], text, a, b)
            if [g for g, *_ in a] != [ord(c) - 0x61 + 2 if c.isalpha() else 0 for c in text]:
                changed += 1
        checked += 1
print("FEA_OK", checked, skipped, changed)
`;
      const out = execFileSync("python3", ["-c", script, dir], { encoding: "utf8", maxBuffer: 1 << 26 });
      if (out.includes("FEA_SKIP")) return; // uharfbuzz is not installed
      const m = /FEA_OK (\d+) (\d+) (\d+)/.exec(out);
      assert.ok(m, out);
      // Most cases compile in both, and the rules change the shaped text.
      assert.ok(Number(m[1]) >= 150, out);
      assert.ok(Number(m[3]) > 1000, out);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
