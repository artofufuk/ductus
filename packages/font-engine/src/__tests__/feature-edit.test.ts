/** Features switched, changed rule by rule, and edited as text. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { applyFeatureCode, generateFeatures, hasFeature, hasFeatureRule, setFeatureEnabled, setFeatureRule } from "../index.js";
import { makeBaseProject, makeGlyph, rectCCW } from "./helpers.js";

const box = () => [rectCCW(0, 0, 100, 100)];
const font = () => ({
  ...makeBaseProject(Object.fromEntries(["f", "i", "l", "f_i", "f_l", "a", "a.ss01"].map((name) => [name, makeGlyph(name, null, 100, box())]))),
  kerningClasses: { left: { "@MMK_L_f": ["f"] }, right: { "@MMK_R_a": ["a"] } },
  kerning: [{ left: "@MMK_L_f", right: "@MMK_R_a", value: -20 }],
});

describe("editing features", () => {
  it("turns generated features off and on again", () => {
    const off = setFeatureEnabled(font(), "liga", false);
    assert.equal(hasFeature(off, "liga"), false);
    assert.equal(generateFeatures(setFeatureEnabled(off, "liga", true)), generateFeatures(font()));
    const written = setFeatureEnabled(font(), "calt", true);
    assert.equal(hasFeature(written, "calt"), true);
  });

  it("takes one rule out of a generated feature and puts it back", () => {
    const rule = "sub f i by f_i;";
    assert.equal(hasFeatureRule(font(), "liga", rule), true);
    const without = setFeatureRule(font(), "liga", rule, false);
    assert.equal(hasFeatureRule(without, "liga", rule), false);
    assert.equal(hasFeatureRule(without, "liga", "sub f l by f_l;"), true);
    assert.equal(hasFeatureRule(setFeatureRule(without, "liga", rule, true), "liga", rule), true);
  });

  it("keeps what was not touched generated when the text is edited", () => {
    const start = generateFeatures(font());
    const edited = applyFeatureCode(font(), start.replace("sub a by a.ss01;", "sub a by a.ss01;\n  sub f by a;").replace("languagesystem latn dflt;", "languagesystem latn dflt;\n@own = [a f];"));
    assert.deepEqual(edited.features.filter(({ autoGenerate }) => !autoGenerate).map(({ tag }) => tag), ["ss01"]);
    assert.equal(edited.rawFeaHeader, "@own = [a f];");
    const code = generateFeatures(edited);
    assert.equal(code.match(/@MMK_L_f = /g)?.length, 1);
    assert.match(code, /sub f by a;/);
    assert.equal(generateFeatures(applyFeatureCode(edited, code)), code);
    const removed = applyFeatureCode(font(), start.replace(/feature liga[\s\S]*?\} liga;\n/, ""));
    assert.equal(hasFeature(removed, "liga"), false);
  });
});
