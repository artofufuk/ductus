/** Questions in windows of Illustrator, which stand there for as long as somebody thinks. */
import assert from "node:assert/strict";
import { it } from "node:test";
import { loadModules } from "./load.mjs";

const later = globalThis.setTimeout;
globalThis.window = Object.assign(globalThis, {
  addEventListener() {},
  localStorage: { getItem: () => null, setItem() {} },
  __adobe_cep__: { evalScript: (_script, done) => later(() => done('{"ok":true,"result":{"yes":true}}'), 200), addEventListener() {} },
});
const [{ askUser }] = await loadModules("/src/lib/alert.ts");
// Every minute takes a millisecond from here on, and the answer comes after more than three hours
globalThis.setTimeout = (action, ms, ...values) => later(action, ms / 60_000, ...values);

it("waits for the answer to a question, however long that takes", async () => {
  assert.equal(await askUser("Delete A?", "The artboard is deleted with its drawing."), true);
});
