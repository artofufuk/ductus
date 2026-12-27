/** The built panel opens in every Illustrator that the manifest names, back to the browser of 2021. */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";
import ts from "typescript";
import { loadModules } from "./load.mjs";

const read = (path) => readFileSync(new URL(`../dist/${path}`, import.meta.url), "utf8");

describe("the built panel", () => {
  it("is one plain script: a module that is opened from a file stays an empty panel", () => {
    const html = read("index.html");
    assert.doesNotMatch(html, /type="module"|crossorigin|modulepreload/);
    assert.equal(html.match(/<script defer src="\.\/assets\/[^"]+\.js">/g)?.length, 1);
    assert.equal(readdirSync(new URL("../dist/assets", import.meta.url)).filter((name) => name.endsWith(".js")).length, 1);
  });

  it("has no syntax that Chromium 74 does not know", () => {
    const name = /src="\.\/(assets\/[^"]+\.js)"/.exec(read("index.html"))[1];
    const file = ts.createSourceFile("panel.js", read(name), ts.ScriptTarget.Latest, false, ts.ScriptKind.JS);
    assert.deepEqual(file.parseDiagnostics, []);
    const { SyntaxKind } = ts;
    const newer = new Set();
    const visit = (node) => {
      if (node.questionDotToken) newer.add("?.");
      if (ts.isBinaryExpression(node) && [SyntaxKind.QuestionQuestionToken, SyntaxKind.QuestionQuestionEqualsToken, SyntaxKind.BarBarEqualsToken, SyntaxKind.AmpersandAmpersandEqualsToken].includes(node.operatorToken.kind)) newer.add(ts.tokenToString(node.operatorToken.kind));
      if (ts.isPrivateIdentifier(node)) newer.add("#private");
      if (ts.isClassStaticBlockDeclaration(node)) newer.add("static {}");
      if (node.kind === SyntaxKind.ImportKeyword || ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) newer.add("import");
      ts.forEachChild(node, visit);
    };
    visit(file);
    assert.deepEqual([...newer], []);
  });

  it("has margins for the browser without gaps between flex items", async () => {
    const [{ flexGapMargins }] = await loadModules("/scripts/flex-gaps.ts");
    const css = flexGapMargins(".a{display:flex;gap:6px}.b{display:grid;gap:4px}.c{display:flex;flex-direction:column;gap:2px 8px}");
    assert.match(css, /\.a>\*\+\*\{margin-left:6px/);
    assert.match(css, /\.c>\*\+\*\{margin-top:2px/);
    assert.doesNotMatch(css, /\.b/);
    assert.ok(read("assets/flex-gaps.css").length > 500);
    assert.match(read("index.html"), /flex-gaps\.css/);
  });
});
