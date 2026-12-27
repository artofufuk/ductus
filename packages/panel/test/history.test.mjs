/** Undo and redo of large fonts and of edits to all letters. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { loadModules } from "./load.mjs";

const [{ NO_HISTORY, putAwayOutlines, remember, withoutNewest }, { isPacked }] = await loadModules("/src/lib/history.ts", "@ductus/font-engine");

const [{ filtersInUse, SHEET_FILTERS }] = await loadModules("/src/lib/letters.ts");
const glyph = (name, advanceWidth, points = 0) => ({ name, advanceWidth, contours: points ? [{ closed: true, nodes: Array.from({ length: points }, (_, x) => ({ x })) }] : [] });
const font = (glyphs, more) => ({ familyName: "One", kerning: [], ...more, glyphs: Object.fromEntries(glyphs.map((own) => [own.name, own])) });
const many = (count, width, points) => font(Array.from({ length: count }, (_, i) => glyph(`g${i}`, width, points)));

describe("the history of a font", () => {
  it("gives back every state with the very same glyphs, in their order", () => {
    // Changes, additions, deletions and new names, the same each time the test runs
    let seed = 7;
    const random = (below) => (seed = (seed * 48271) % 2147483647) % below;
    let project = many(12, 500);
    let history = NO_HISTORY;
    const states = [];
    for (let i = 0; i < 90; i++) {
      states.push(project);
      history = remember(history, project);
      const glyphs = Object.values(project.glyphs);
      const at = random(glyphs.length);
      const kind = random(4);
      if (kind === 0) glyphs.splice(at, 0, glyph(`new${i}`, 1));
      else if (kind === 1 && glyphs.length > 3) glyphs.splice(at, 1);
      else glyphs[at] = { ...glyphs[at], advanceWidth: i };
      project = font(glyphs, { familyName: `Name ${random(3)}`, kerning: i % 5 ? project.kerning : [i] });
    }
    for (const state of states.reverse()) {
      assert.deepEqual(Object.keys(history.newest.glyphs), Object.keys(state.glyphs));
      for (const name in state.glyphs) assert.equal(history.newest.glyphs[name], state.glyphs[name]);
      assert.equal(history.newest.kerning, state.kerning);
      assert.equal(history.newest.familyName, state.familyName);
      history = withoutNewest(history);
    }
    assert.equal(history.newest, null);
  });

  it("keeps a hundred steps, and of each only what it changed", () => {
    let project = many(5000, 500);
    let history = NO_HISTORY;
    for (let i = 0; i < 130; i++) {
      history = remember(history, project);
      project = { ...project, glyphs: { ...project.glyphs, g7: glyph("g7", i) } };
    }
    assert.equal(history.steps.length, 99);
    for (const step of history.steps) assert.deepEqual([step.glyphs.size, Object.keys(step.font.glyphs).length, step.names], [1, 0, null]);
  });

  it("forgets the oldest of edits to all letters before they fill the memory", () => {
    let history = NO_HISTORY;
    for (let i = 0; i < 60; i++) history = remember(history, many(1000, i, 40));
    assert.equal(history.steps.length, 45);
    assert.ok(history.steps.reduce((sum, { bytes }) => sum + bytes, 0) <= 64_000_000);
    for (let i = 0; i < 9; i++) history = remember(history, many(30_000, i));
    assert.equal(history.steps.length, 3);
  });

  it("turns the outlines of earlier states into text, a few at a time, and they come back the same", () => {
    const at = (x, y) => ({ x, y, inX: x, inY: y, outX: x, outY: y, degree: 1 });
    const letter = (name, size) => ({ ...glyph(name, size), contours: [{ closed: true, nodes: [at(0, 0), at(size, 0), at(size, size)] }] });
    const states = [1, 2, 3].map((size) => font(Array.from({ length: 10 }, (_, i) => letter(`g${i}`, size))));
    let history = states.reduce(remember, NO_HISTORY);
    let time = 7;
    assert.equal(putAwayOutlines(history, () => time-- > 0), false);
    assert.equal(Object.values(states[1].glyphs).filter(isPacked).length, 7);
    assert.equal(putAwayOutlines(history, () => true), true);
    assert.deepEqual(states.map(({ glyphs }) => isPacked(glyphs.g3)), [true, true, false]);
    history = withoutNewest(history);
    assert.equal(history.newest.glyphs.g3, states[1].glyphs.g3);
    assert.deepEqual(history.newest.glyphs.g3, letter("g3", 2));
  });
});

describe("the lists of the sheet", () => {
  it("are those that some letter is in", () => {
    const labels = SHEET_FILTERS.filter(({ id }) => id.startsWith("label:")).map(({ id }) => Number(id.slice(6)));
    const glyphs = font([glyph("a", 1), { ...glyph("b", 1), label: labels[2] }, { ...glyph("_part.c", 1), label: labels[0] }]).glyphs;
    assert.deepEqual(filtersInUse(glyphs).map(({ id }) => id), [`label:${labels[0]}`, `label:${labels[2]}`, "parts"]);
    assert.deepEqual(filtersInUse({ d: { ...glyph("d", 1), export: false } }).map(({ id }) => id), ["unexported"]);
  });
});
