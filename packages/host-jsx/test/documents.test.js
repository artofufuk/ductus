/** What the script in Illustrator remembers from one call to the next. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import vm from "node:vm";

describe("the measures of a document", () => {
  const source = readFileSync(new URL("../src/documents.jsx", import.meta.url), "utf8");
  const documentOf = (name) => ({ name, path: "/fonts", fullName: `/fonts/${name}`, artboards: [] });

  it("are kept as long as it is open", () => {
    const [one, other] = [documentOf("One.ai"), documentOf("Other.ai")];
    const context = vm.createContext({ expose() {}, app: { documents: [one, other], activeDocument: one } });
    vm.runInContext(source, context);
    context.useMeasuresOf(one);
    context.initialWidths.a = 500;
    context.useMeasuresOf(other);
    assert.equal(context.initialWidths.a, undefined);
    context.useMeasuresOf(one);
    assert.equal(context.initialWidths.a, 500);
  });

  it("go when it is closed", () => {
    const context = vm.createContext({ expose() {}, app: { documents: [] } });
    vm.runInContext(source, context);
    for (let i = 0; i < 50; i++) {
      const document = documentOf(`Font ${i}.ai`);
      context.app.documents = [document];
      context.useMeasuresOf(document);
    }
    assert.deepEqual(Object.keys(context.measuresByDocument), ["_/fonts/Font 49.ai"]);
  });
});
