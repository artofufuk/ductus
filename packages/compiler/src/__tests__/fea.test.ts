// Hand-written feature code: named lookups, lookupflag, chaining contextual
// substitution, ignore rules, pair, single, cursive and mark positioning,
// checked against fontTools feaLib by shaping the same text with HarfBuzz in
// both fonts.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { GlyphAnchor } from "@ductus/shared";
import { compileFeaLayout, compileOTF, compileTTF, compileVariableTTF, glyphRange, readFont } from "../index.js";
import { encodeChainRules } from "../otl/chain.js";
import { readLayout } from "../read/layout.js";
import { featureCode } from "../read/rules.js";
import { View as ValidationView } from "../validate/context.js";
import { fontToolsSince, glyph, needsRecentFontTools, needsHarfBuzz, project, rect, rng } from "./helpers.js";

const createView = (bytes: Uint8Array) => new ValidationView(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), 0, bytes.byteLength);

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

  it("keeps a rule apart from classes when its own glyph sets share only some glyphs", () => {
    // [a b] then a: no class table can say it, since a would be in two classes
    const plain = Array.from({ length: 20 }, (_, i) => [[2, 3], [4 + i]]);
    const rules = [[[2, 3], [2]], ...plain].map((input) => ({ backtrack: [], input, lookahead: [], lookups: [{ at: 0, lookup: 1 }] }));
    const formats = encodeChainRules(rules).map((table) => (table[0] << 8) | table[1]);
    assert.deepEqual(formats, [3, 2]);
    assert.deepEqual(encodeChainRules(rules.slice(0, 1))[0], encodeChainRules(rules)[0]);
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
    assert.equal(res.gpos.encode((index) => index)[0].type, 2);
    // Glyph pairs (format 1) and one class subtable (format 2).
    assert.deepEqual(
      res.gpos.encode((index) => index)[0].subtables.map((t) => (t[0] << 8) | t[1]),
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
    assert.equal(merged.gpos.encode((index) => index)[0].subtables.length, 1);
    // [c d] and [d e] overlap on the right only: two batches, two subtables.
    const apart = compileFeaLayout("feature cpsp { pos [a b] [c d] -10; pos [f g] [d e] -20; } cpsp;", ids);
    assert.equal(apart.gpos.encode((index) => index)[0].subtables.length, 2);
  });

  it("reports what it cannot compile instead of guessing", () => {
    const res = compileFeaLayout(
      [
        "languagesystem DFLT dflt;",
        "lookup MIXED { sub a by b; pos a b 10; } MIXED;",
        "feature calt {",
        "  sub [a b] by f i;",
        "  sub a' b' by f i;",
        "  sub [a-cc] by d;",
        "  sub a' lookup NOPE b;",
        "  pos a' b 10;",
        "  pos a' <1 2 3 4> lookup L b;",
        "  lookupflag MarkAttachmentType @X;",
        "  lookup INNER { script latn; sub a by b; } INNER;",
        "} calt;",
        "table mort { } mort;",
      ].join("\n"),
      ids
    );
    const lines = res.unsupported.map((u) => u.replace(/^line \d+: /, ""));
    assert.deepEqual(lines, [
      "pos a b 10;",
      "sub a' b' by f i;",
      "sub [a-cc] by d;",
      "sub a' lookup NOPE b;",
      "pos a' b 10;",
      "pos a' <1 2 3 4> lookup L b;",
      "lookupflag MarkAttachmentType @X;",
      "table mort { ... }",
    ]);
    assert.deepEqual(res.warnings, []);
  });

  it("compiles multiple and alternate substitution, and aalt from the features it names", () => {
    const res = compileFeaLayout(
      [
        "feature ccmp { sub a by b c; sub d by NULL; sub e by f; sub a b' by c d; } ccmp;",
        "feature aalt { feature salt; feature calt; sub g by h; sub a from [i]; } aalt;", // salt comes later
        "feature salt { sub a from [b c d]; sub e from [f]; } salt;",
        "feature calt { sub i' j by e; sub b by c; } calt;",
        "feature rclt { rsub a [b c]' d by [e f]; rsub i by j; } rclt;",
      ].join("\n"),
      ids
    );
    assert.deepEqual(res.unsupported, []);
    assert.ok(res.gsub);
    // aalt first (single, then alternate), then ccmp: the multiple lookup (with its single
    // rule promoted), the chain and its multiple lookup; salt: alternates; calt: the chain,
    // its single lookup and a single lookup; rclt: reverse chaining.
    assert.deepEqual(lookupTypes(res.gsub), [1, 3, 2, 6, 2, 3, 6, 1, 1, 8]);
    assert.equal(res.maxContext, 2);
  });

  it("never throws on malformed feature code, and builds valid tables from what it accepts", () => {
    const r = rng(99);
    const vocab = [
      "feature", "lookup", "sub", "pos", "by", "from", "ignore", "enum", "script", "language", "languagesystem",
      "lookupflag", "IgnoreMarks", "RightToLeft", "NULL", "{", "}", ";", "[", "]", "'", ",", "<", ">", "@C", "=",
      "a", "b", "c", "d", "e", "f", "-", "10", "-20", "0", "calt", "liga", "kern", "L1", "DFLT", "dflt", "latn",
      "TRK", "markClass", "useExtension", "exclude_dflt", "include_dflt", "required", "table", "GDEF", "\\a",
      "x-y", "99999", "#c", "anchor", "anchorDef", "contourpoint", "base", "mark", "ligature", "ligComponent",
      "cursive", "@M", "A1", "70000", "rsub", "aalt", "reversesub", "GlyphClassDef", "UseMarkFilteringSet",
      "MarkAttachmentType", "a-c", "\\12",
    ];
    const p = project(NAMES.map((n, i) => glyph(n, 0x61 + i, [rect(0, 0, 400, 500)])));
    for (let k = 0; k < 3000; k++) {
      const toks: string[] = [];
      for (let i = 0, n = 1 + Math.floor(r() * 60); i < n; i++) toks.push(vocab[Math.floor(r() * vocab.length)]);
      const fea = toks.join(" ");
      assert.doesNotThrow(() => compileFeaLayout(fea, ids, { positioningFromData: [] }), fea);
      if (k % 10 === 0) assert.doesNotThrow(() => compileTTF(p, { features: fea, includeKerning: false }), fea);
    }
    // Valid attachment code with tokens dropped, repeated or swapped.
    const valid = [
      "anchorDef 10 20 A1 ;", "markClass [ e f ] < anchor 0 500 > @M ;", "feature mark {",
      "pos base [ a b ] < anchor A1 > mark @M ;", "pos ligature c < anchor 1 2 > mark @M ligComponent < anchor NULL > ;",
      "pos mark e < anchor 0 800 contourpoint 3 > mark @M ;", "pos cursive d < anchor NULL > < anchor 500 0 > ;", "} mark ;",
    ].join(" ").split(" ");
    for (let k = 0; k < 3000; k++) {
      const toks = [...valid];
      for (let n = 0; n < 1 + Math.floor(r() * 3); n++) {
        const i = Math.floor(r() * toks.length);
        const op = r();
        if (op < 0.4) toks.splice(i, 1);
        else if (op < 0.7) toks.splice(i, 0, toks[Math.floor(r() * toks.length)]);
        else toks[i] = vocab[Math.floor(r() * vocab.length)];
      }
      const fea = toks.join(" ");
      assert.doesNotThrow(() => compileFeaLayout(fea, ids, { positioningFromData: [] }).gpos.encode((index) => index), fea);
      if (k % 10 === 0) assert.doesNotThrow(() => compileTTF(p, { features: fea, includeKerning: false, includeMarks: false }), fea);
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
    const lookups = res.gpos.encode((index) => index + 3);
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

  it("compiles vertical positioning features with YAdvance bare values and 4-field records", () => {
    const res = compileFeaLayout(
      [
        "feature vkrn { pos a b -40; pos [a b] [c d] -20; } vkrn;",
        "feature vpal { pos a <0 100 0 -200>; } vpal;",
        "feature vhal { pos a -300; } vhal;",
        "feature valt { pos c a' -50 d; } valt;",
      ].join("\n"),
      ids
    );
    assert.deepEqual(res.unsupported, []);
    assert.equal(res.gposLookups, 5); // vkrn pair, vpal single, vhal single, valt chainpos + chained singlepos
    const encoded = res.gpos.encode((i) => i);
    // vkrn pair subtables use Y_ADVANCE (0x08).
    for (const sub of encoded[0].subtables) {
      const v = new DataView(sub.buffer, sub.byteOffset, sub.byteLength);
      assert.equal(v.getUint16(4), 0x0008);
    }
    // vpal single uses Y_PLACEMENT | Y_ADVANCE (0x0a).
    const vpal = new DataView(encoded[1].subtables[0].buffer, encoded[1].subtables[0].byteOffset, encoded[1].subtables[0].byteLength);
    assert.equal(vpal.getUint16(4), 0x000a);
    // vhal single uses Y_ADVANCE (0x08).
    const vhal = new DataView(encoded[2].subtables[0].buffer, encoded[2].subtables[0].byteOffset, encoded[2].subtables[0].byteLength);
    assert.equal(vhal.getUint16(4), 0x0008);
    // valt chained single uses Y_ADVANCE (0x08).
    const valt = new DataView(encoded[4].subtables[0].buffer, encoded[4].subtables[0].byteOffset, encoded[4].subtables[0].byteLength);
    assert.equal(valt.getUint16(4), 0x0008);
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
  const range = () => {
    const i = Math.floor(r() * (NAMES.length - 1));
    const j = i + 1 + Math.floor(r() * (NAMES.length - 1 - i));
    return r() < 0.5 ? `[${NAMES[i]}-${NAMES[j]}]` : `[${NAMES[i]} - ${NAMES[j]}${r() < 0.5 ? ` ${g()}` : ""}]`;
  };
  const item = () => (r() < 0.25 ? (r() < 0.3 ? range() : cls()) : g());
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
        else if (kind < 0.22) rules.push(`pos ${g()} ${g()} ${v()};`);
        else if (kind < 0.3) {
          // Values for both glyphs, or <NULL>: a second value makes the shaper skip the second glyph.
          const pv = () => pick(["<NULL>", `${v()}`, `<${v()} ${v()} ${v()} ${r() < 0.5 ? 0 : v()}>`, "<0 0 0 0>"]);
          const side = () => (r() < 0.3 ? pick([cls(), "@C1", "@C2"]) : g());
          rules.push(`${r() < 0.15 ? "enum " : ""}pos ${side()} ${pv()} ${side()} ${pv()};`);
        }
        else if (kind < 0.5) rules.push(`pos ${pick([cls(), "@C1", g()])} ${pick([cls(), "@C2"])} ${v()};`);
        else if (kind < 0.58) rules.push(`enum pos ${pick(["@C1", cls()])} ${g()} ${v()};`);
        else if (kind < 0.7) rules.push(`pos ${item()} ${record()};`);
        else if (kind < 0.82) rules.push(`pos ${r() < 0.6 ? `${item()} ` : ""}${g()}' ${record()}${r() < 0.4 ? ` ${g()}' ${record()}` : ""} ${r() < 0.5 ? item() : ""};`);
        else if (kind < 0.92 && posNamed.length > 0) rules.push(`pos ${item()} ${g()}' lookup ${pick(posNamed)} ${r() < 0.5 ? item() : ""};`);
        else rules.push(`ignore pos ${item()} ${g()}'${r() < 0.5 ? ` ${item()}` : ""};`);
        continue;
      }
      if (tag === "calt" && r() < 0.25) {
        // Reverse chaining, with classes paired in the order written.
        const n = 1 + Math.floor(r() * 3);
        const shuffled = () => [...NAMES].sort(() => r() - 0.5).slice(0, n);
        const k = r();
        if (k < 0.4) rules.push(`rsub ${r() < 0.6 ? `${item()} ` : ""}${g()}' ${r() < 0.6 ? item() : ""} by ${g()};`);
        else if (k < 0.8) rules.push(`rsub ${r() < 0.5 ? `${item()} ` : ""}[${shuffled().join(" ")}]' ${item()} by [${shuffled().join(" ")}];`);
        else rules.push(`reversesub ${g()} by ${g()};`);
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
  if (r() < 0.5) {
    // aalt gathers alternates from the features it names, wherever they are defined.
    const defined = lines.filter((x) => x.startsWith("feature ")).map((x) => x.split(" ")[1]);
    const body = defined.filter(() => r() < 0.5).map((t) => `feature ${t};`);
    for (let n = 0; n < Math.floor(r() * 3); n++) body.push(r() < 0.5 ? `sub ${g()} by ${g()};` : `sub ${g()} from [${g()} ${g()}];`);
    const starts = [...lines.keys()].filter((i) => lines[i].startsWith("feature ")).concat(lines.length);
    lines.splice(pick(starts), 0, `feature aalt { ${body.join(" ")} } aalt;`);
  }
  return lines.join("\n");
}

describe("glyph ranges", () => {
  it("spells out ranges as feaLib does", () => {
    assert.deepEqual(glyphRange("a", "e"), ["a", "b", "c", "d", "e"]);
    assert.deepEqual(glyphRange("A.sc", "C.sc"), ["A.sc", "B.sc", "C.sc"]);
    assert.deepEqual(glyphRange("a08", "a11"), ["a08", "a09", "a10", "a11"]);
    assert.deepEqual(glyphRange("uni0041.x", "uni0043.x"), ["uni0041.x", "uni0042.x", "uni0043.x"]);
    assert.equal(glyphRange("a.1x", "a.9z"), null); // differ in a digit and a letter
    assert.equal(glyphRange("a", "B"), null);
    assert.equal(glyphRange("e", "a"), null);
    assert.equal(glyphRange("a", "aa"), null);
  });

  it("resolves ranges, hyphenated names and CIDs in glyph classes", () => {
    const names = ["a", "b", "c", "d", "a-b", "x-y", "x", "y", "cid00007", "cid00008", "cid00009", "z"];
    const glyphIds = new Map(names.map((n, i) => [n, i + 1]));
    const res = compileFeaLayout(
      [
        "@R = [a-c];", // not a glyph: one split, a range
        "@S = [a - c d];",
        "@H = [a-b];", // a glyph of the font
        "@C = [\\7-\\9];",
        "feature test { sub @R by z; sub @H by z; sub @C by z; } test;",
        "feature tst2 { sub [x-y] by z; sub \\8 by y; sub [d - a] by z; } tst2;", // x-y is a glyph; d - a runs backwards
      ].join("\n"),
      glyphIds
    );
    assert.deepEqual(res.unsupported.map((u) => u.replace(/^line \d+: /, "")), ["sub [d - a] by z;"]);
    assert.deepEqual(res.warnings, []);
  });
});

describe("mark and cursive attachment from feature code", () => {
  const markIds = new Map([...NAMES, "m1", "m2", "m3", "f_i"].map((g, i) => [g, i + 2]));

  it("compiles markClass, anchorDef and pos base, mark, ligature and cursive", () => {
    const res = compileFeaLayout(
      [
        "languagesystem DFLT dflt;",
        "anchorDef 250 700 TOP_A;",
        "markClass [m1 m2] <anchor 0 500> @TOP;",
        "feature mark {",
        "  markClass m3 <anchor 0 0> @BOTTOM;",
        "  pos base [a b] <anchor TOP_A> mark @TOP <anchor 250 0> mark @BOTTOM;",
        "  pos base c <anchor 300 650 contourpoint 2> mark @TOP;",
        "  pos ligature f_i <anchor 100 700> mark @TOP ligComponent <anchor NULL> ligComponent <anchor 400 720> mark @TOP;",
        "} mark;",
        "feature mkmk { pos mark m1 <anchor 0 800> mark @TOP; } mkmk;",
        "feature curs { pos cursive a <anchor 0 100> <anchor 500 200>; pos cursive b <anchor NULL> <anchor 500 50>; } curs;",
        "feature test { sub @TOP by d; } test;", // a mark class is also a glyph class
      ].join("\n"),
      markIds,
      { positioningFromData: [] }
    );
    assert.deepEqual(res.unsupported, []);
    assert.deepEqual(res.warnings, []);
    // mark: one MarkBase and one MarkLig lookup (a new type starts a lookup); mkmk; curs.
    assert.deepEqual(res.gpos.encode((index) => index).map((l) => l.type), [4, 5, 6, 3]);
    assert.equal(res.maxContext, 2);
    // Bases 1, ligatures 2, marks 3, as feaLib infers GDEF classes.
    const g = (n: string) => markIds.get(n)!;
    assert.deepEqual(
      [...res.glyphClasses.entries()].sort((x, y) => x[0] - y[0]),
      [[g("a"), 1], [g("b"), 1], [g("c"), 1], [g("m1"), 3], [g("m2"), 3], [g("m3"), 3], [g("f_i"), 2]].sort((x, y) => x[0] - y[0])
    );
  });

  it("reports attachment it cannot compile, as feaLib would refuse it", () => {
    const res = compileFeaLayout(
      [
        "markClass m1 <anchor 0 500> @TOP;",
        "markClass m1 <anchor 0 0> @BOTTOM;",
        "markClass m2 <anchor 0 500> @TOP;",
        "markClass m2 <anchor 0 510> @TOP;", // defined twice in one class: the first stands
        "markClass m3 <anchor NULL> @NONE;",
        "feature mark {",
        "  pos base a <anchor 1 2> mark @TOP;",
        "  pos base b <anchor 1 2> mark @BOTTOM;", // m1 in two classes of one lookup
        "  pos base c <anchor 1 2 <device 11 1> <device NULL>> mark @TOP;",
        "  pos base d <anchor 1 2> mark @TOP <anchor 3 4> mark @TOP;",
        "  pos base e <anchor 1 2> mark @NOPE;",
        "  enum pos base f <anchor 1 2> mark @TOP;",
        "  pos base g' <anchor 1 2> mark @TOP;",
        "} mark;",
      ].join("\n"),
      markIds,
      { positioningFromData: [] }
    );
    const lines = res.unsupported.map((u) => u.replace(/^line \d+: /, ""));
    assert.deepEqual(lines, [
      "markClass m3 <anchor NULL> @NONE;",
      "pos base b <anchor 1 2> mark @BOTTOM;",
      "pos base d <anchor 1 2> mark @TOP <anchor 3 4> mark @TOP;",
      "pos base e <anchor 1 2> mark @NOPE;",
      "enum pos base f <anchor 1 2> mark @TOP;",
      "pos base g' <anchor 1 2> mark @TOP;",
    ]);
    assert.equal(res.warnings.length, 3);
    assert.ok(res.warnings.some((w) => w.includes("device table")));
    assert.match(res.warnings[0], /defines 'm2' in @TOP again with another anchor; kept the first/);
    assert.match(res.warnings[1], /two mark classes/);
  });

  it("numbers mark attachment classes and filtering sets as feaLib does, and reads GlyphClassDef", () => {
    const res = compileFeaLayout(
      [
        "@A = [m1 m2];",
        "feature test {",
        "  lookupflag MarkAttachmentType @A;",
        "  sub a by b;",
        "  lookupflag UseMarkFilteringSet [m3];",
        "  sub c by d;",
        "  lookupflag IgnoreLigatures UseMarkFilteringSet [m2 m1];", // same set as @A: a new filtering set
        "  sub e by f;",
        "  lookupflag UseMarkFilteringSet [m3];", // the first set again
        "  sub g by h;",
        "  lookupflag MarkAttachmentType [m2 m3];", // m2 already has an attachment class
        "} test;",
        "table GDEF { GlyphClassDef [a b], [f_i], @A, ; Attach a 1; } GDEF;",
      ].join("\n"),
      markIds
    );
    const g = (n: string) => markIds.get(n)!;
    assert.deepEqual(res.unsupported.map((u) => u.replace(/^line \d+: /, "")), ["lookupflag MarkAttachmentType [m2 m3];"]);
    assert.deepEqual([...res.attachList], [[g("a"), [1]]]);
    assert.deepEqual([...res.markAttachClasses], [[g("m1"), 1], [g("m2"), 1]]);
    assert.deepEqual(res.markFilterSets, [[g("m3")], [g("m1"), g("m2")]]);
    assert.ok(res.glyphClassesExplicit);
    assert.deepEqual(
      [...res.glyphClasses].sort((x, y) => x[0] - y[0]),
      [[g("a"), 1], [g("b"), 1], [g("m1"), 3], [g("m2"), 3], [g("f_i"), 2]].sort((x, y) => x[0] - y[0])
    );
    const v = new DataView(res.gsub!.buffer, res.gsub!.byteOffset, res.gsub!.byteLength);
    const list = v.getUint16(8);
    // Attachment class 1 in the high byte, then filtering sets 0, 1 and 0 again.
    const flags: [number, number | null][] = [];
    for (let i = 0; i < v.getUint16(list); i++) {
      const at = list + v.getUint16(list + 2 + i * 2);
      const flag = v.getUint16(at + 2);
      flags.push([flag, flag & 0x10 ? v.getUint16(at + 6 + v.getUint16(at + 4) * 2) : null]);
    }
    assert.deepEqual(flags, [[0x100, null], [0x10, 0], [0x14, 1], [0x10, 0]]);
  });

  it("attaches marks and joins cursive glyphs exactly as feaLib's tables do", needsRecentFontTools.skip ? needsRecentFontTools : needsHarfBuzz, () => {
    const r = rng(1221);
    const glyphs = NAMES.map((n, i) => glyph(n, 0x61 + i, [rect(40, 0, 460 + i * 10, 500)]));
    for (const [k, m] of ["m1", "m2", "m3", "m4"].entries()) {
      glyphs.push(glyph(m, 0x300 + k, [rect(-80, 520, -20, 600)], { advanceWidth: 0 }));
    }
    glyphs.push(glyph("f_i", null, [rect(0, 0, 700, 600)]), glyph("a_b_c", null, [rect(0, 0, 900, 600)]));
    const p = project(glyphs);
    p.kerning = [];
    const pick = <T,>(xs: T[]): T => xs[Math.floor(r() * xs.length)];
    const num = (k: number) => Math.floor(r() * 2 * k) - k;
    const anchor = (nullable = false) =>
      nullable && r() < 0.15 ? "<anchor NULL>" : r() < 0.1 ? `<anchor ${num(400)} ${num(400)} contourpoint ${Math.floor(r() * 4)}>` : `<anchor ${num(600)} ${num(800)}>`;
    const cls = () => {
      const set = new Set<string>();
      const n = 1 + Math.floor(r() * 3);
      while (set.size < n) set.add(pick(NAMES));
      return set.size === 1 ? [...set][0] : `[${[...set].join(" ")}]`;
    };
    const cases: { fea: string; file: string }[] = [];
    const dir = mkdtempSync(join(tmpdir(), "ductus-fea-marks-"));
    try {
      for (let k = 0; k < 160; k++) {
        const lines = ["languagesystem DFLT dflt;", "languagesystem latn dflt;"];
        // Mark classes: each mark in at most one class (feaLib refuses one in two classes of a lookup).
        const marks = ["m1", "m2", "m3", "m4"].sort(() => r() - 0.5);
        const classes: string[] = [];
        let at = 0;
        while (at < marks.length) {
          const n = 1 + Math.floor(r() * 2);
          const name = `@MC${classes.length}`;
          for (const m of marks.slice(at, at + n)) lines.push(`markClass ${m} ${anchor()} ${name};`);
          classes.push(name);
          at += n;
        }
        const marksOf = () => {
          const used = classes.filter(() => r() < 0.6);
          return (used.length ? used : [pick(classes)]).map((c) => `${anchor(true)} mark ${c}`).join(" ");
        };
        lines.push("feature liga { sub f i by f_i; sub a b c by a_b_c; } liga;");
        const rules: string[] = [];
        for (let n = 0; n < 2 + Math.floor(r() * 6); n++) {
          const kind = r();
          if (kind < 0.14) {
            rules.push(
              pick([
                "lookupflag IgnoreMarks;",
                "lookupflag 0;",
                "lookupflag RightToLeft;",
                `lookupflag UseMarkFilteringSet ${pick(["[m1 m3]", "[m2]", "[m1 m2 m4]", pick(classes)])};`,
                `lookupflag IgnoreLigatures MarkAttachmentType ${pick(classes)};`,
                `lookupflag MarkAttachmentType ${pick(classes)} UseMarkFilteringSet [m4 m2];`,
              ])
            );
          }
          else if (kind < 0.45) rules.push(`pos base ${cls()} ${marksOf()};`);
          else if (kind < 0.6) rules.push(`pos mark ${pick(["m1", "m2", "m3", "m4", "[m1 m2]", "[m3 m4]"])} ${marksOf()};`);
          else if (kind < 0.75) {
            const lig = pick(["f_i", "a_b_c"]);
            const comps = lig === "f_i" ? 2 : 3;
            const parts: string[] = [];
            for (let c = 0; c < comps; c++) parts.push(r() < 0.2 ? "<anchor NULL>" : marksOf());
            rules.push(`pos ligature ${lig} ${parts.join(" ligComponent ")};`);
          } else if (kind < 0.92) rules.push(`pos cursive ${cls()} ${anchor(true)} ${anchor(true)};`);
          else rules.push(`pos ${cls()} ${num(80)};`);
        }
        const tag = pick(["mark", "curs", "mkmk"]);
        lines.push(`feature ${tag} {`, ...rules.map((x) => `  ${x}`), `} ${tag};`);
        // Classes written out replace the ones feaLib would infer.
        if (r() < 0.25) lines.push(`table GDEF { GlyphClassDef [${NAMES.filter(() => r() < 0.7).join(" ")}], [f_i], [m1 m2 m3], ; } GDEF;`);
        const fea = lines.join("\n");
        const ttf = compileTTF(p, { features: fea, includeKerning: false, includeMarks: false });
        assert.deepEqual(ttf.report.unsupportedFeatures, [], fea);
        // A glyph positioned twice in one lookup is an error in feaLib and a warning here.
        if (ttf.report.warnings.length > 0) continue;
        writeFileSync(join(dir, `${k}.ttf`), ttf.bytes);
        cases.push({ fea, file: `${k}.ttf` });
      }
      const texts: string[] = [];
      for (let k = 0; k < 80; k++) {
        let s = "";
        for (let n = 0; n < 2 + Math.floor(r() * 7); n++) {
          s += r() < 0.35 ? String.fromCodePoint(0x300 + Math.floor(r() * 4)) : NAMES[Math.floor(r() * NAMES.length)];
        }
        texts.push(s);
      }
      writeFileSync(join(dir, "cases.json"), JSON.stringify({ cases, texts }));
      const script = `
import sys, json, os, io
from fontTools.ttLib import TTFont
from fontTools.feaLib.builder import addOpenTypeFeaturesFromString
from fontTools.feaLib.error import FeatureLibError
import uharfbuzz as hb

d = sys.argv[1]
spec = json.load(open(os.path.join(d, "cases.json")))

def shape(data, text):
    font = hb.Font(hb.Face(hb.Blob(data)))
    buf = hb.Buffer()
    buf.add_str(text)
    buf.guess_segment_properties()
    hb.shape(font, buf, {"curs": True})
    return [(i.codepoint, i.cluster, p.x_advance, p.y_advance, p.x_offset, p.y_offset) for i, p in zip(buf.glyph_infos, buf.glyph_positions)]

moved = checked = 0
for case in spec["cases"]:
    path = os.path.join(d, case["file"])
    ours = open(path, "rb").read()
    ref = TTFont(path)
    for tag in ("GSUB", "GPOS", "GDEF"):
        if tag in ref:
            del ref[tag]
    try:
        addOpenTypeFeaturesFromString(ref, case["fea"])
    except FeatureLibError:
        continue  # feaLib fails on a ligature rule whose components all have <anchor NULL>
    checked += 1
    mine = TTFont(path)["GDEF"].table
    theirs_gdef = ref["GDEF"].table
    assert theirs_gdef.GlyphClassDef.classDefs == mine.GlyphClassDef.classDefs, case["fea"]
    attach = lambda t: t.MarkAttachClassDef.classDefs if t.MarkAttachClassDef else {}
    assert attach(theirs_gdef) == attach(mine), case["fea"]
    sets = lambda t: [c.glyphs for c in t.MarkGlyphSetsDef.Coverage] if getattr(t, "MarkGlyphSetsDef", None) else []
    assert sets(theirs_gdef) == sets(mine), case["fea"]
    out = io.BytesIO()
    ref.save(out)
    theirs = out.getvalue()
    for text in spec["texts"]:
        a = shape(ours, text)
        b = shape(theirs, text)
        assert a == b, (case["fea"], text, a, b)
        moved += sum(1 for g in a if g[4] or g[5])
print("MARKS_OK", checked, moved)
`;
      const out = execFileSync("python3", ["-c", script, dir], { encoding: "utf8", maxBuffer: 1 << 26 });
      const m = /MARKS_OK (\d+) (\d+)/.exec(out);
      assert.ok(m, out);
      assert.ok(Number(m[1]) >= 100, out);
      assert.ok(Number(m[2]) > 2000, out);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("feature code against feaLib", () => {
  it("shapes random text exactly as feaLib's tables do", needsRecentFontTools.skip ? needsRecentFontTools : needsHarfBuzz, () => {
    const r = rng(20261221);
    const p = diffProject();
    const dir = mkdtempSync(join(tmpdir(), "ductus-fea-"));
    try {
      const cases: { fea: string; files: string[]; places: boolean }[] = [];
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
        // Before 4.69 a class pair of feaLib could hide those that came after it
        const classPairs = fea.match(/^ *(enum )?pos [[@].*/gm) ?? [];
        cases.push({ fea, files: [`${k}.ttf`, `${k}.otf`], places: fontToolsSince(4, 69) || classPairs.length < 2 });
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
import uharfbuzz as hb

d = sys.argv[1]
spec = json.load(open(os.path.join(d, "cases.json")))

def shape(data, text):
    font = hb.Font(hb.Face(hb.Blob(data)))
    buf = hb.Buffer()
    buf.add_str(text)
    buf.guess_segment_properties()
    hb.shape(font, buf, {"salt": True, "aalt": True})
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
            if not case["places"]:
                a, b = ([g[:2] for g in found] for found in (a, b))
            assert a == b, (name, case["fea"], text, a, b)
            if [g for g, *_ in a] != [ord(c) - 0x61 + 2 if c.isalpha() else 0 for c in text]:
                changed += 1
        checked += 1
print("FEA_OK", checked, skipped, changed)
`;
      const out = execFileSync("python3", ["-c", script, dir], { encoding: "utf8", maxBuffer: 1 << 26 });
      const m = /FEA_OK (\d+) (\d+) (\d+)/.exec(out);
      assert.ok(m, out);
      // Most cases compile in both, and the rules change the shaped text.
      assert.ok(Number(m[1]) >= 150, out);
      assert.ok(Number(m[3]) > 1000, out);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("keeps glyph deletion separate from ligatures", () => {
    const ids = new Map([[".notdef", 0], ["space", 1], ["a", 2], ["b", 3], ["c", 4]]);
    const out = compileFeaLayout("feature liga { sub a b by c; sub a by NULL; } liga;", ids);
    assert.deepEqual(out.unsupported, []);
    assert.equal(out.gsubLookups, 2);
  });

  it("overlays multi-axis feature variations and avoids leaking rejected GPOS lookups", () => {
    const ids = new Map([[".notdef", 0], ["A", 1], ["A.bold", 2], ["a", 3], ["a.wide", 4], ["b", 5], ["b.opt", 6]]);
    const axes = [
      { tag: "wght", min: 400, max: 800, normalize: (v: number) => (v - 400) / 400 },
      { tag: "wdth", min: 100, max: 150, normalize: (v: number) => (v - 100) / 50 },
      { tag: "opsz", min: 8, max: 72, normalize: (v: number) => (v - 8) / 64 },
    ];
    const fea = [
      "conditionset c_w { wght 600 800; } c_w;",
      "conditionset c_d { wdth 120 150; } c_d;",
      "conditionset c_o { opsz 40 72; } c_o;",
      "variation rvrn c_w { sub A by A.bold; } rvrn;",
      "variation rvrn c_d { sub a by a.wide; } rvrn;",
      "variation rvrn c_o { sub b by b.opt; } rvrn;",
      "variation cpsp c_w { pos A a -20; } cpsp;",
    ].join("\n");
    const out = compileFeaLayout(fea, ids, { axes });
    assert.equal(out.gposLookups, 0, "rejected GPOS variation must not leak lookups");
    assert.ok(out.unsupported.some((u) => u.includes("variation cpsp c_w")));
    assert.ok(out.gsub !== null);
    const v = new DataView(out.gsub.buffer, out.gsub.byteOffset, out.gsub.byteLength);
    const varAt = v.getUint32(10);
    assert.ok(varAt > 0);
    const recordCount = v.getUint32(varAt + 4);
    // 3 single-axis + 3 two-axis + 1 three-axis = 7 overlaid condition records.
    assert.equal(recordCount, 7);
    // First record must be the 3-axis intersection so all three apply together.
    const firstCondsAt = varAt + v.getUint32(varAt + 8);
    assert.equal(v.getUint16(firstCondsAt), 3);
  });

  it("applies every condition set that holds, in any order and with upper bounds, in as few records as there are places", () => {
    const letters = ["A", "B", "C", "D"];
    const ids = new Map([".notdef", ...letters, ...letters.flatMap((letter) => Array.from({ length: 12 }, (_, i) => `${letter}.${i}`))].map((name, gid) => [name, gid]));
    const axes = [100, 100, 100].map((max, i) => ({ tag: `AX0${i}`, min: 0, max, normalize: (v: number) => v / max }));
    /** Which form each letter gets at a place: that of the first record that fits. */
    const shape = (gsub: Uint8Array, at: number[]) => {
      const v = new DataView(gsub.buffer, gsub.byteOffset, gsub.byteLength);
      const [lookupsAt, varAt] = [v.getUint16(8), v.getUint32(10)];
      const forms = [...letters];
      for (let r = 0; r < v.getUint32(varAt + 4); r++) {
        const conditionsAt = varAt + v.getUint32(varAt + 8 + r * 8);
        const fits = Array.from({ length: v.getUint16(conditionsAt) }, (_, c) => conditionsAt + v.getUint32(conditionsAt + 2 + c * 4)).every((c) => {
          const value = at[v.getUint16(c + 2)] / 100;
          return value >= v.getInt16(c + 4) / 0x4000 - 1e-4 && value <= v.getInt16(c + 6) / 0x4000 + 1e-4;
        });
        if (!fits) continue;
        const substitutionAt = varAt + v.getUint32(varAt + 12 + r * 8);
        const featureAt = substitutionAt + v.getUint32(substitutionAt + 8);
        for (let l = 0; l < v.getUint16(featureAt + 2); l++) {
          const lookupAt = lookupsAt + v.getUint16(lookupsAt + 2 + v.getUint16(featureAt + 4 + l * 2) * 2);
          const subtableAt = lookupAt + v.getUint16(lookupAt + 6);
          const coverageAt = subtableAt + v.getUint16(subtableAt + 2);
          const count = v.getUint16(coverageAt + 2);
          const covered =
            v.getUint16(coverageAt) === 1
              ? Array.from({ length: count }, (_, g) => v.getUint16(coverageAt + 4 + g * 2))
              : Array.from({ length: count }, (_, g) => coverageAt + 4 + g * 6).flatMap((range) => Array.from({ length: v.getUint16(range + 2) - v.getUint16(range) + 1 }, (_, k) => v.getUint16(range) + k));
          for (const [g, from] of covered.entries()) {
            const to = v.getUint16(subtableAt) === 1 ? from + v.getInt16(subtableAt + 4) : v.getUint16(subtableAt + 6 + g * 2);
            forms.forEach((form, i) => {
              if (ids.get(form) === from) forms[i] = [...ids.keys()][to];
            });
          }
        }
        break;
      }
      return forms;
    };
    const rand = rng(69);
    for (let trial = 0; trial < 60; trial++) {
      const sets = Array.from({ length: 2 + Math.floor(rand() * 4) }, (_, i) => {
        const conditions = [0, 1].flatMap((axis) => {
          if (rand() < 0.4 && axis === 0) return [];
          const from = Math.floor(rand() * 9) * 10;
          return [{ axis, from, to: from + 10 + Math.floor((rand() * (100 - from)) / 10) * 10 }];
        });
        return { name: `s${i}`, i, conditions: conditions.map((c) => ({ ...c, to: Math.min(100, c.to) })), letters: letters.filter((_, l) => l === i % 4 || rand() < 0.4) };
      });
      const fea = sets.map(({ name, i, conditions, letters: own }) => `conditionset ${name} { ${conditions.map(({ axis, from, to }) => `AX0${axis} ${from} ${to};`).join(" ")} } ${name};\nvariation rvrn ${name} { ${own.map((letter) => `sub ${letter} by ${letter}.${i};`).join(" ")} } rvrn;`).join("\n");
      const { gsub } = compileFeaLayout(fea, ids, { axes });
      for (let x = 5; x < 100; x += 10) {
        for (let y = 5; y < 100; y += 10) {
          const holding = sets.filter(({ conditions }) => conditions.every(({ axis, from, to }) => [x, y][axis] >= from && [x, y][axis] <= to));
          const expected = letters.map((letter) => { const set = holding.find(({ letters: own }) => own.includes(letter)); return set ? `${letter}.${set.i}` : letter; });
          assert.deepEqual(shape(gsub!, [x, y, 0]), expected, `${fea}\nat ${x} ${y}`);
        }
      }
    }
    // Six steps on each of three axes: 7 x 7 x 7 places, one of them without a record
    const steps = [0, 1, 2].flatMap((axis) => [1, 2, 3, 4, 5, 6].map((step) => `conditionset c${axis}${step} { AX0${axis} ${step * 12} 100; } c${axis}${step};\nvariation rvrn c${axis}${step} { sub ${letters[axis]} by ${letters[axis]}.${step}; } rvrn;`));
    const { gsub } = compileFeaLayout(steps.join("\n"), ids, { axes });
    const v = new DataView(gsub!.buffer, gsub!.byteOffset, gsub!.byteLength);
    assert.equal(v.getUint32(v.getUint32(10) + 4), 342);
  });

  it("reads code with spaces of any kind, as it comes from a web page or another editor", () => {
    const ids = new Map([[".notdef", 0], ["a", 1], ["b", 2]]);
    for (const space of ["\u00a0", "\u3000", "\u2003", "\f", "\v", "\ufeff"]) {
      const out = compileFeaLayout(`${space}feature${space}liga {${space}sub a by${space}b; } liga;${space}`, ids);
      assert.deepEqual([out.unsupported, out.gsubLookups], [[], 1]);
    }
  });

  it("supports contextual alternates, class deletion, class-to-sequence, required languages, and GDEF Attach", () => {
    const ids = new Map([[".notdef", 0], ["a", 1], ["b", 2], ["c", 3], ["d", 4], ["x", 5], ["y", 6]]);
    const fea = [
      "languagesystem DFLT dflt;",
      "languagesystem latn dflt;",
      "languagesystem latn TRK;",
      "feature locl {",
      "  script latn;",
      "  language TRK exclude_dflt required;",
      "  sub a by b;",
      "} locl;",
      "feature salt {",
      "  sub x a' y from [b c];",
      "} salt;",
      "feature ccmp {",
      "  sub [a b] by NULL;",
      "  sub [c d] by [a b] x;",
      "  sub x [c d]' y by [a b] x;",
      "} ccmp;",
      "table GDEF { Attach a 3 1 3; } GDEF;",
    ].join("\n");
    const out = compileFeaLayout(fea, ids);
    assert.deepEqual(out.unsupported, []);
    assert.equal(out.requiredGsub.get("latn/TRK "), "locl");
    assert.deepEqual([...out.attachList], [[1, [1, 3]]]);
    assert.ok(out.gsub !== null);
    // Verify TRK LangSys stores a valid requiredFeatureIndex instead of 0xffff.
    const v = new DataView(out.gsub.buffer, out.gsub.byteOffset, out.gsub.byteLength);
    const scriptsAt = v.getUint16(4);
    const scriptCount = v.getUint16(scriptsAt);
    let trkRequired = 0xffff;
    for (let i = 0; i < scriptCount; i++) {
      const recAt = scriptsAt + 2 + i * 6;
      const tag = String.fromCharCode(v.getUint8(recAt), v.getUint8(recAt + 1), v.getUint8(recAt + 2), v.getUint8(recAt + 3));
      if (tag !== "latn") continue;
      const scriptAt = scriptsAt + v.getUint16(recAt + 4);
      const langCount = v.getUint16(scriptAt + 2);
      for (let l = 0; l < langCount; l++) {
        const lRec = scriptAt + 4 + l * 6;
        const lTag = String.fromCharCode(v.getUint8(lRec), v.getUint8(lRec + 1), v.getUint8(lRec + 2), v.getUint8(lRec + 3));
        if (lTag === "TRK ") {
          const langAt = scriptAt + v.getUint16(lRec + 4);
          trkRequired = v.getUint16(langAt + 2);
        }
      }
    }
    assert.notEqual(trkRequired, 0xffff);
    // Round-trip via readLayout preserves required flag and featureCode re-emits it.
    const read = readLayout(createView(out.gsub), "GSUB");
    const trkUse = read.uses.find((u) => u.script === "latn" && u.language === "TRK " && u.tag === "locl");
    assert.equal(trkUse?.required, true);
    const emitted = featureCode([trkUse!], () => ["L_0"]);
    assert.match(emitted, /language TRK exclude_dflt required;/);
  });

  it("tracks GSUB and GPOS required features independently, handles omitted sequence outputs, and expands alternate input classes", () => {
    const ids = new Map([[".notdef", 0], ["a", 1], ["b", 2], ["c", 3], ["d", 4], ["x", 5], ["y", 6]]);
    const fea = [
      "languagesystem DFLT dflt;",
      "languagesystem latn TRK;",
      "feature locl {",
      "  script latn;",
      "  language TRK exclude_dflt required;",
      "  sub a by b;",
      "} locl;",
      "feature salt {",
      "  sub [a b] from [c d];",
      "  sub x [a b]' y from [c d];",
      "} salt;",
      "feature ccmp {",
      "  sub [a b] by [c d] x;",
      "} ccmp;",
    ].join("\n");
    const out = compileFeaLayout(fea, ids, { omitGlyphs: ["c"] });
    assert.deepEqual(out.unsupported, []);
    assert.equal(out.requiredGsub.get("latn/TRK "), "locl");
    assert.equal(out.requiredGpos.get("latn/TRK "), undefined);
    // Omitted `c` drops the whole `a -> c x` pair rather than keeping `a -> x`.
    const ccmpSubsts = out.substitutions.filter((s) => s.input.length === 1 && s.input[0] === 1 && s.output.length === 1 && s.output[0] === 5);
    assert.equal(ccmpSubsts.length, 0);
  });

  it("round-trips GDEF Attach points through compileTTF and readFont", () => {
    const font = project([glyph("A", 0x41, [rect(0, 0, 500, 700)], { advanceWidth: 500 })]);
    const { bytes, report } = compileTTF(font, { features: "table GDEF {\n  Attach A 0 2;\n} GDEF;" });
    assert.deepEqual(report.unsupportedFeatures, []);
    const back = readFont(bytes).project;
    assert.match(back.rawFeaHeader ?? "", /Attach A 0 2;/);
  });

  it("compiles inline classes, subtable splits, unmarked ignore, script in named lookup, NULL single pos, valueRecordDef, and device records", () => {
    const ids = new Map([[".notdef", 0], ["A", 1], ["B", 2], ["C", 3], ["D", 4]]);
    const fea = [
      "languagesystem DFLT dflt;",
      "languagesystem latn dflt;",
      "valueRecordDef 40 FORTY;",
      "feature ss01 {",
      "  @x = [A B];",
      "  sub @x by C;",
      "} ss01;",
      "lookup k {",
      "  pos A B -10;",
      "  subtable;",
      "  pos [C] [D] -5;",
      "} k;",
      "feature calt {",
      "  ignore sub A B;",
      "  sub A' B by C;",
      "} calt;",
      "feature salt {",
      "  lookup L {",
      "    script latn;",
      "    sub A by B;",
      "  } L;",
      "} salt;",
      "feature kern {",
      "  pos A <NULL>;",
      "} kern;",
      "feature cpsp {",
      "  pos A FORTY;",
      "  pos B <0 0 -10 0 <device NULL> <device NULL> <device 11 -1> <device NULL>>;",
      "} cpsp;",
    ].join("\n");
    const out = compileFeaLayout(fea, ids, { positioningFromData: [] });
    assert.deepEqual(out.unsupported, []);
    assert.ok(out.gsubLookups >= 3);
    assert.ok(out.gposLookups >= 3);
    assert.ok(out.warnings.some((w) => w.includes("device table")));
    assert.ok(out.diagnostics.some((d) => d.severity === "warning" && d.message.includes("device table")));
  });

  it("warns on subtable outside pair positioning and on rules following a skipped ignore", () => {
    const ids = new Map([[".notdef", 0], ["A", 1], ["B", 2], ["C", 3]]);
    const fea = [
      "feature calt {",
      "  sub A by B;",
      "  subtable;",
      "  sub B by C;",
      "} calt;",
      "feature liga {",
      "  ignore sub A' lookup MISSING B;",
      "  sub A' B by C;",
      "} liga;",
    ].join("\n");
    const out = compileFeaLayout(fea, ids);
    assert.ok(out.warnings.some((w) => w.includes("subtable") && w.includes("no effect")));
    assert.ok(out.warnings.some((w) => w.includes("unsupported ignore rule")));
    assert.ok(out.diagnostics.some((d) => d.severity === "error"));
  });

  it("compiles and round-trips variable positioning scalars in cpsp and curs through a shared ItemVariationStore", () => {
    const metrics = { unitsPerEm: 1000, ascender: 800, descender: -200, capHeight: 700, xHeight: 500, baseline: 0, italicAngle: 0, lineGap: 0 };
    const font = project([
      glyph("A", 0x41, [rect(0, 0, 500, 700)], { advanceWidth: 500, layers: { bold: { advanceWidth: 500, contours: [rect(0, 0, 540, 700)], anchors: [], components: [] } } }),
      glyph("B", 0x42, [rect(0, 0, 500, 700)], { advanceWidth: 500, layers: { bold: { advanceWidth: 500, contours: [rect(0, 0, 540, 700)], anchors: [], components: [] } } }),
    ]);
    font.axes = [{ tag: "wght", name: "Weight", min: 400, default: 400, max: 700 }];
    font.masters = [
      { id: "regular", name: "Regular", location: { wght: 400 }, metrics },
      { id: "bold", name: "Bold", location: { wght: 700 }, metrics },
    ];
    font.activeMasterId = "regular";
    font.kerning = [];
    const fea = [
      "languagesystem DFLT dflt;",
      "feature cpsp {",
      "  pos A <(wght=400:5 wght=700:20) 0 (wght=400:10 wght=700:40) 0>;",
      "} cpsp;",
      "feature curs {",
      "  pos cursive A <anchor 0 (wght=400:10 wght=700:50)> <anchor 500 0>;",
      "} curs;",
    ].join("\n");
    const compiled = compileVariableTTF(font, { features: fea });
    assert.deepEqual(compiled.report.unsupportedFeatures, []);
    const back = readFont(compiled.bytes).project;
    const allBack = `${back.rawFeaHeader ?? ""}\n${back.features.map((f) => `feature ${f.tag} {\n${f.code}\n} ${f.tag};`).join("\n")}`;
    assert.ok(allBack.includes("wght=700:20") && allBack.includes("wght=700:40"), allBack);
    assert.ok(allBack.includes("wght=700:50"), allBack);
    // Re-compile and verify identical variable scalar code survives a second round-trip.
    const second = compileVariableTTF(back, { features: allBack });
    assert.deepEqual(second.report.unsupportedFeatures, []);
    const backAgain = readFont(second.bytes).project;
    const allAgain = `${backAgain.rawFeaHeader ?? ""}\n${backAgain.features.map((f) => `feature ${f.tag} {\n${f.code}\n} ${f.tag};`).join("\n")}`;
    assert.ok(allAgain.includes("wght=700:20") && allAgain.includes("wght=700:40") && allAgain.includes("wght=700:50"), allAgain);
    // Static font without axes picks default and warns; out-of-range coordinate is rejected.
    const stat = compileFeaLayout(fea, new Map([[".notdef", 0], ["A", 1], ["B", 2]]));
    assert.ok(stat.warnings.some((w) => w.includes("without axes")));
    const bad = compileFeaLayout("feature cpsp { pos A (wght=900:20); } cpsp;", new Map([[".notdef", 0], ["A", 1]]), {
      axes: [{ tag: "wght", min: 400, max: 700, normalize: (v) => (v - 400) / 300 }],
    });
    assert.equal(bad.unsupported.length, 1);
  });

  it("warns when encountering a variation block in a font without axes", () => {
    const out = compileFeaLayout(
      "conditionset h { wght 600 700; } h;\nvariation rclt h { sub A by B; } rclt;",
      new Map([[".notdef", 0], ["A", 1], ["B", 2]])
    );
    assert.ok(out.warnings.some((w) => w.includes("no axes")));
  });

  it("compiles name, OS/2, hhea, head, vhea, vmtx, and BASE blocks, and says what it leaves out", () => {
    const font = project([glyph("A", 0x41, [rect(0, 0, 500, 700)], { advanceWidth: 500 })]);
    const fea = [
      'table name { nameid 9 "Joe Doe"; nameid 1 3 1 0x411 "\\3042"; } name;',
      'table OS/2 { Vendor "ABCD"; WeightClass 450; CodePageRange 1252 932; winAscent 900; } OS/2;',
      "table hhea { CaretOffset -50; Ascender 900; } hhea;",
      "table head { FontRevision 2.005; } head;",
      "table vhea { VertTypoAscender 500; } vhea;",
      "table vmtx { VertOriginY A 700; VertAdvanceY A 900; } vmtx;",
      "table BASE { HorizAxis.BaseTagList ideo romn; HorizAxis.BaseScriptList latn romn -120 0; } BASE;",
      'table STAT { ElidedFallbackName { name "Regular"; }; DesignAxis wght 0 { name "Weight"; }; } STAT;',
      'feature size { parameters 100 1 80 120; sizemenuname "Text"; } size;',
    ].join("\n");
    const compiled = compileTTF(font, { features: fea });
    assert.deepEqual(compiled.report.unsupportedFeatures, ["line 8: table STAT { ... }", "line 9: feature size { ... }"]);
    const { project: back } = readFont(compiled.bytes);
    assert.equal(back.designer, "Joe Doe");
    assert.equal(back.weightClass, 450);
    assert.equal(back.versionMajor, 2);
    assert.equal(back.versionMinor, 5);
    assert.equal(back.metrics.lines?.hhea?.ascender, 900);
    assert.equal(back.metrics.lines?.win?.ascent, 900);
    assert.equal(back.metrics.lines?.vhea?.ascender, 500);
    assert.ok(back.localizedNames?.some((n) => n.language === "ja" && n.value === "\u3042"));
    assert.match(back.rawFeaHeader ?? "", /table BASE/);
    assert.match(back.rawFeaHeader ?? "", /HorizAxis\.BaseTagList ideo romn;/);
    assert.match(back.rawFeaHeader ?? "", /HorizAxis\.BaseScriptList latn romn -120 0;/);
  });
});
