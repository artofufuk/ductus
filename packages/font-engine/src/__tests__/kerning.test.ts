/** Kerning classes and which pair wins. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { FontProject } from "@ductus/shared";
import { autoKernProject, classOfGlyph, flattenKerning, getKerningValue, hasFeature, instantiateProject, isLeftClass, isRightClass, kerningOfMaster, parseGlyphs, serializeGlyphs, setGlyphClass, setKerningPair, setKerningPairs, withoutKerningOf } from "../index.js";
import { makeBaseProject, makeGlyph, rectCCW } from "./helpers.js";

describe("kerning priority and flattening", () => {
  it("resolves glyph-glyph > glyph-class > class-glyph > class-class", () => {
    let project = makeBaseProject({
      A: makeGlyph("A", 0x41, 600, [rectCCW(50, 0, 550, 700)]),
      Aacute: makeGlyph("Aacute", 0xc1, 600, [rectCCW(50, 0, 550, 700)]),
      V: makeGlyph("V", 0x56, 600, [rectCCW(50, 0, 550, 700)]),
      W: makeGlyph("W", 0x57, 700, [rectCCW(50, 0, 650, 700)])
    });

    assert.equal(isLeftClass("@MMK_L_A"), true);
    assert.equal(isLeftClass("public.kern1.A"), true);
    assert.equal(isRightClass("@MMK_R_V"), true);
    assert.equal(isRightClass("public.kern2.V"), true);

    project = setGlyphClass(project, "left", "@MMK_L_A", ["A", "Aacute"]);
    project = setGlyphClass(project, "right", "@MMK_R_V", ["V", "W"]);
    assert.equal(classOfGlyph(project, "left", "A"), "@MMK_L_A");

    project = setKerningPair(project, "@MMK_L_A", "@MMK_R_V", -50);
    project = setKerningPair(project, "@MMK_L_A", "W", -40);
    project = setKerningPair(project, "Aacute", "@MMK_R_V", -30);
    project = setKerningPair(project, "A", "V", -80);

    assert.deepEqual(getKerningValue(project, "A", "V"), { value: -80, source: "glyph-glyph" });
    assert.deepEqual(getKerningValue(project, "Aacute", "V"), { value: -30, source: "glyph-class" });
    assert.deepEqual(getKerningValue(project, "Aacute", "W"), { value: -30, source: "glyph-class" });
    assert.deepEqual(getKerningValue(project, "A", "W"), { value: -40, source: "class-glyph" });

    // Remove A+V exception -> falls back to class-class (-50)
    const removed = setKerningPair(project, "A", "V", 0);
    assert.deepEqual(getKerningValue(removed, "A", "V"), { value: -50, source: "class-class" });

    const flat = flattenKerning(project);
    const av = flat.find((p) => p.left === "A" && p.right === "V");
    const aw = flat.find((p) => p.left === "A" && p.right === "W");
    assert.equal(av?.value, -80);
    assert.equal(aw?.value, -40);
  });
});

describe("kerning of each master", () => {
  function threeMasters() {
    const layer = (inset: number) => ({ advanceWidth: 600, contours: [rectCCW(inset, 0, 600 - inset, 700)], anchors: [], components: [] });
    const box = (name: string, unicode: number) => ({ ...makeGlyph(name, unicode, 600, [rectCCW(50, 0, 550, 700)]), layers: { medium: layer(100), black: layer(150) } });
    const project = makeBaseProject({ A: box("A", 0x41), V: box("V", 0x56), T: box("T", 0x54) });
    const [regular] = project.masters;
    const at = (id: string, wght: number) => ({ ...regular, id, name: id, location: { ...regular.location, wght } });
    return {
      ...project,
      axes: [{ tag: "wght", name: "Weight", min: 400, default: 400, max: 800 }],
      masters: [at(regular.id, 400), at("medium", 600), at("black", 800)],
      kerning: [{ left: "A", right: "V", value: -40 }],
    };
  }

  it("indexes the first class and last pair, including a zero exception and explicit class names", () => {
    const project = threeMasters();
    const [first, other, right] = ["@MMK_L_first", "public.kern1.other", "public.kern2.V"];
    project.kerningClasses = { left: { [first]: ["A", "T"], [other]: ["A"] }, right: { [right]: ["V"] } };
    project.kerning = [
      { left: first, right, value: -15 },
      { left: other, right, value: -55 },
      { left: first, right: "V", value: -30 },
      { left: "A", right, value: -20 },
      { left: "A", right: "V", value: -90 },
      { left: "A", right: "V", value: 0 },
    ];
    assert.deepEqual(getKerningValue(project, "A", "V"), { value: 0, source: "glyph-glyph" });
    assert.deepEqual(getKerningValue(project, "T", right), { value: -15, source: "class-class" });
    // As a list that is read from its end
    const slowly = (kerning: FontProject["kerning"], a: string, b: string) => {
      const [leftClass, rightClass] = [isLeftClass(a) ? a : classOfGlyph(project, "left", a), isRightClass(b) ? b : classOfGlyph(project, "right", b)];
      const found = [[isLeftClass(a) ? null : a, isRightClass(b) ? null : b], [isLeftClass(a) ? null : a, rightClass], [leftClass, isRightClass(b) ? null : b], [leftClass, rightClass]]
        .map(([one, two]) => kerning.filter((pair) => pair.left === one && pair.right === two).at(-1)?.value);
      return found.find((value) => value !== undefined) ?? 0;
    };
    const edited = setKerningPair(project, "A", "V", -100, "black");
    for (const id of [undefined, "medium", "black"]) {
      for (const a of [first, other, "A", "T", "missing"]) for (const b of [right, "V", "missing"]) {
        assert.equal(getKerningValue(edited, a, b, id).value, slowly(id ? kerningOfMaster(edited, id) : edited.kerning, a, b));
      }
    }
    assert.equal(getKerningValue(project, "A", "V").value, 0);
  });

  it("batches edits in order for inherited and explicit masters without mutating the old project", () => {
    const p = setKerningPair(threeMasters(), "A", "V", -80, "black");
    const before = structuredClone(p);
    const edits = [
      { left: "T", right: "V", value: -10 },
      { left: "A", right: "V", value: 0 },
      { left: "@MMK_L_A", right: "@MMK_R_V", value: -15 },
      { left: "T", right: "V", value: -20 },
    ];
    for (const id of [undefined, "medium", "black"]) for (const keep of [true, false]) {
      const oneByOne = edits.reduce((project, { left, right, value }) => setKerningPair(project, left, right, value, id, keep), p);
      assert.deepEqual(setKerningPairs(p, edits, id, keep), oneByOne);
    }
    assert.equal(setKerningPairs(p, [], "medium"), p);
    assert.deepEqual(p, before);
  });

  it("changes one master and leaves the others as they are in the font", () => {
    const before = threeMasters();
    const project = setKerningPair(before, "A", "V", -100, "black");
    assert.equal(getKerningValue(project, "A", "V").value, -40);
    assert.equal(getKerningValue(project, "A", "V", "black").value, -100);
    assert.equal(project.masters[1].kerning, undefined);
    assert.equal(getKerningValue(project, "A", "V", "medium").value, -70);
    assert.equal(getKerningValue(instantiateProject(project, { wght: 600 }), "A", "V").value, -70);
  });

  it("starts from the values a master had without kerning of its own", () => {
    const project = setKerningPair(setKerningPair(threeMasters(), "A", "V", -100, "black"), "T", "A", -30, "medium");
    assert.deepEqual(kerningOfMaster(project, "medium").map(({ left, right, value }) => [left, right, value]), [["A", "V", -70], ["T", "A", -30]]);
    assert.equal(getKerningValue(project, "T", "A").value, 0);
  });

  it("can take a pair of the default master away in another one", () => {
    const project = setKerningPair(threeMasters(), "A", "V", 0, "black");
    assert.equal(getKerningValue(project, "A", "V", "black").value, 0);
    assert.equal(getKerningValue(project, "A", "V").value, -40);
  });

  it("kerns a master by its own shapes", () => {
    const { project, pairsAdded } = autoKernProject(threeMasters(), { masterId: "black" });
    assert.ok(pairsAdded > 0);
    assert.deepEqual(project.kerning, threeMasters().kerning);
    assert.notEqual(getKerningValue(project, "A", "V", "black").value, -40);
  });

  it("goes with its glyphs, and counts as kerning by itself", () => {
    const only = setKerningPair({ ...threeMasters(), kerning: [] }, "A", "V", -50, "black");
    assert.equal(hasFeature({ ...only, masters: threeMasters().masters }, "kern"), false);
    assert.equal(hasFeature(only, "kern"), true);
    assert.deepEqual(withoutKerningOf(only, ["V"]).masters[2].kerning, []);
  });

  it("comes back from a Glyphs file for every master", () => {
    // Medium says the same as Regular, and must not become a value in between
    const project = setKerningPair(setKerningPair(threeMasters(), "A", "V", -100, "black"), "A", "V", -40, "medium");
    const { project: read } = parseGlyphs(serializeGlyphs(project));
    assert.deepEqual(read.masters.map(({ id }) => getKerningValue(read, "A", "V", id).value), [-40, -40, -100]);
  });

  it("matches the unindexed lookup across classes, exceptions, and duplicate entries", () => {
    const legacyClassOf = (project: ReturnType<typeof threeMasters>, side: "left" | "right", glyphName: string): string | null =>
      Object.entries(project.kerningClasses[side]).find(([, members]) => members.includes(glyphName))?.[0] ?? null;
    const legacyGet = (project: ReturnType<typeof threeMasters>, left: string, right: string) => {
      const leftGlyph = isLeftClass(left) ? null : left;
      const rightGlyph = isRightClass(right) ? null : right;
      const leftClass = leftGlyph === null ? left : legacyClassOf(project, "left", left);
      const rightClass = rightGlyph === null ? right : legacyClassOf(project, "right", right);
      const lookups = [
        ["glyph-glyph", leftGlyph, rightGlyph],
        ["glyph-class", leftGlyph, rightClass],
        ["class-glyph", leftClass, rightGlyph],
        ["class-class", leftClass, rightClass],
      ] as const;
      for (const [source, first, second] of lookups) {
        const [pair] = project.kerning.filter((c) => c.left === first && c.right === second).slice(-1);
        if (pair) return { value: pair.value, source };
      }
      return { value: 0, source: "none" as const };
    };
    let seed = 1337;
    const next = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 0x100000000);
    const glyphs = Array.from({ length: 24 }, (_, i) => `g${i}`);
    const leftClasses: Record<string, string[]> = { "@MMK_L_A": glyphs.slice(0, 8), "@MMK_L_B": glyphs.slice(8, 16) };
    const rightClasses: Record<string, string[]> = { "@MMK_R_X": glyphs.slice(0, 6), "@MMK_R_Y": glyphs.slice(6, 14) };
    const leftKeys = [...glyphs, ...Object.keys(leftClasses)];
    const rightKeys = [...glyphs, ...Object.keys(rightClasses)];
    const kerning = Array.from({ length: 200 }, () => ({
      left: leftKeys[Math.floor(next() * leftKeys.length)],
      right: rightKeys[Math.floor(next() * rightKeys.length)],
      value: Math.round((next() - 0.5) * 200),
      exception: true,
    }));
    // Force explicit duplicate entries where the later entry must win.
    kerning.push({ left: "g0", right: "g1", value: -15, exception: true });
    kerning.push({ left: "g0", right: "g1", value: -45, exception: true });
    const project = { ...threeMasters(), kerning, kerningClasses: { left: leftClasses, right: rightClasses } };
    for (let i = 0; i < 1000; i++) {
      const left = leftKeys[Math.floor(next() * leftKeys.length)];
      const right = rightKeys[Math.floor(next() * rightKeys.length)];
      assert.deepEqual(getKerningValue(project, left, right), legacyGet(project, left, right));
    }
  });

  it("indexes 100,000 pairs and interpolated master kerning once per array", () => {
    const rawPairs = Array.from({ length: 100_000 }, (_, i) => ({
      left: `L${i % 500}`,
      right: `R${Math.floor(i / 500)}`,
      value: -(i % 120),
      exception: true,
    }));
    let reads = 0;
    const watched = new Proxy(rawPairs, {
      get(target, prop, receiver) {
        if (typeof prop === "string" && /^\d+$/.test(prop)) reads++;
        return Reflect.get(target, prop, receiver);
      },
    });
    const project = { ...threeMasters(), kerning: watched };
    for (let i = 0; i < 500; i++) {
      assert.equal(getKerningValue(project, `L${i}`, `R${i % 200}`).value, -((i + (i % 200) * 500) % 120));
    }
    assert.equal(reads, 100_000);

    const blackSet = setKerningPair(threeMasters(), "A", "V", -100, "black");
    const first = kerningOfMaster(blackSet, "medium");
    const second = kerningOfMaster(blackSet, "medium");
    assert.equal(first, second);
    assert.equal(kerningOfMaster({ ...blackSet, glyphs: { ...blackSet.glyphs } }, "medium"), first, "an edit of a letter is none of the kerning");

    // An edit looks at each pair once for the new list, and not again for its index
    reads = 0;
    let edited: FontProject = project;
    for (let step = 1; step <= 20; step++) edited = setKerningPair(edited, "L3", "R4", -200 - step);
    const [value, other, gone] = [getKerningValue(edited, "L3", "R4").value, getKerningValue(edited, "L5", "R0").value, getKerningValue(setKerningPair(edited, "L3", "R4", 0), "L3", "R4")];
    assert.deepEqual([value, other, gone], [-220, -5, { value: 0, source: "none" }]);
    assert.ok(reads <= 100_000, `${reads} reads`);
    // The font before the edits, as after an undo
    assert.equal(getKerningValue(project, "L3", "R4").value, -(2003 % 120));
  });
});
