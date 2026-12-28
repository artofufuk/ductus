/** Undo and redo of large fonts and of edits to all letters. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { loadModules } from "./load.mjs";

const [{ carriedOver, NO_HISTORY, putAwayOutlines, remember, withoutNewest }, { isPacked }] = await loadModules("/src/lib/history.ts", "@ductus/font-engine");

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

  it("takes back edits, and leaves what was drawn or changed elsewhere meanwhile", () => {
    // Each letter and field is changed either by edits of this panel or by others, so that every state is known without the history
    let seed = 11;
    const random = (below) => (seed = (seed * 48271) % 2147483647) % below;
    const set = (project, whose, value) => {
      const glyphs = { ...project.glyphs };
      const name = `${whose}${random(6)}`;
      if (glyphs[name] && random(3) === 0) delete glyphs[name];
      else glyphs[name] = glyph(name, value);
      return { ...project, glyphs, ...(random(3) === 0 && { [whose === "own" ? "kerning" : "note"]: value }) };
    };
    const part = ({ glyphs, kerning, note }, whose) => [Object.fromEntries(Object.entries(glyphs).filter(([name]) => name.startsWith(whose))), whose === "own" ? kerning : note];
    let project = font(["own0", "own1", "else0", "else1"].map((name) => glyph(name, 0)));
    let [past, future] = [NO_HISTORY, NO_HISTORY];
    const states = [];
    for (let i = 1; i < 400; i++) {
      const kind = random(6);
      if (kind < 2) {
        states.push(project);
        past = remember(past, project);
        future = NO_HISTORY;
        project = set(project, "own", i);
      } else if (kind < 4) {
        const next = set(project, "else", i);
        [past, future] = [carriedOver(past, project, next), carriedOver(future, project, next)];
        project = next;
      } else if (past.newest && states.length > 0) {
        const wanted = states.pop();
        assert.deepEqual(part(past.newest, "own"), part(wanted, "own"));
        assert.deepEqual(part(past.newest, "else"), part(project, "else"));
        // Back again, and once more
        future = remember(future, project);
        project = past.newest;
        past = withoutNewest(past);
        if (random(2)) {
          const redone = future.newest;
          assert.deepEqual(part(redone, "else"), part(project, "else"));
          states.push(project);
          past = remember(past, project);
          future = withoutNewest(future);
          project = redone;
        }
      }
    }
  });

  it("keeps live layers shared with the newest state unpacked", () => {
    const sharedLayer = { advanceWidth: 500, contours: [{ closed: true, nodes: [{ x: 0, y: 0, inX: 0, inY: 0, outX: 0, outY: 0, degree: 1 }, { x: 100, y: 0, inX: 100, inY: 0, outX: 100, outY: 0, degree: 1 }, { x: 100, y: 100, inX: 100, inY: 100, outX: 100, outY: 100, degree: 1 }] }], anchors: [], components: [] };
    const otherLayer = { advanceWidth: 500, contours: [{ closed: true, nodes: [{ x: 0, y: 0, inX: 0, inY: 0, outX: 0, outY: 0, degree: 1 }, { x: 200, y: 0, inX: 200, inY: 0, outX: 200, outY: 0, degree: 1 }, { x: 200, y: 200, inX: 200, inY: 200, outX: 200, outY: 200, degree: 1 }] }], anchors: [], components: [] };
    const base = font([glyph("A", 500)]);
    const first = { ...base, glyphs: { ...base.glyphs, A: { ...base.glyphs.A, layers: { bold: sharedLayer } } } };
    const second = { ...base, glyphs: { ...base.glyphs, A: { ...base.glyphs.A, contours: otherLayer.contours, layers: { bold: sharedLayer } } } };
    const history = remember(remember(NO_HISTORY, first), second);
    putAwayOutlines(history, () => true);
    assert.equal(isPacked(sharedLayer), false);
  });
});
