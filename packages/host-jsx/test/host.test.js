/** The host script stays ES3, has what the panel calls, and reads artboards right. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import ts from "typescript";

const read = (path) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8");
const source = read("../src/index.jsx");

/** Syntax that came after ES3, which ExtendScript does not parse. */
function modernSyntax(node) {
  const kinds = ts.SyntaxKind;
  if (ts.isVariableDeclarationList(node)) return node.flags & ts.NodeFlags.BlockScoped ? "let or const" : null;
  if (ts.isPropertyAssignment(node) && node.name.kind === kinds.ComputedPropertyName) return "computed property";
  if (ts.isPropertyAccessExpression(node) && node.questionDotToken) return "optional chaining";
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === kinds.QuestionQuestionToken) return "??";
  if ((ts.isParameter(node) && (node.initializer || node.dotDotDotToken)) || ts.isBindingPattern(node)) return "parameter or pattern";
  if (ts.isCatchClause(node) && !node.variableDeclaration) return "catch without a variable";
  if (ts.isObjectLiteralExpression(node) && node.properties.hasTrailingComma) return "trailing comma in an object";
  const newer = [
    kinds.ArrowFunction,
    kinds.TemplateExpression,
    kinds.NoSubstitutionTemplateLiteral,
    kinds.ClassDeclaration,
    kinds.ForOfStatement,
    kinds.SpreadElement,
    kinds.SpreadAssignment,
    kinds.ShorthandPropertyAssignment,
    kinds.MethodDeclaration,
    kinds.GetAccessor,
    kinds.SetAccessor,
  ];
  return newer.includes(node.kind) ? kinds[node.kind] : null;
}

/** A path of straight segments through `points`, as Illustrator describes it. */
function pathItem(points, extra = {}) {
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  return {
    typename: "PathItem",
    closed: true,
    pathPoints: points.map((point) => ({ anchor: point, leftDirection: point, rightDirection: point, pointType: "corner" })),
    geometricBounds: [Math.min(...xs), Math.max(...ys), Math.max(...xs), Math.min(...ys)],
    ...extra,
  };
}

/** The host object in a stand-in for Illustrator with one document. */
function hostWith(document) {
  const context = { app: { version: "30.0", documents: [document], activeDocument: document }, PointType: { SMOOTH: "smooth", CORNER: "corner" } };
  // ExtendScript has no JSON object, so that the script has to bring its own.
  vm.runInNewContext(`JSON = undefined;${source}`, context);
  return context.DuctusHost;
}

describe("host script", () => {
  it("uses only syntax that ExtendScript parses", () => {
    const file = ts.createSourceFile("index.jsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
    assert.deepEqual(file.parseDiagnostics, []);
    const found = [];
    const visit = (node) => {
      const newer = modernSyntax(node);
      if (newer) found.push(`line ${file.getLineAndCharacterOfPosition(node.getStart()).line + 1}: ${newer}`);
      ts.forEachChild(node, visit);
    };
    visit(file);
    assert.deepEqual(found, []);
  });

  it("has every method that the panel calls", () => {
    const calls = new Set([...read("../../panel/src/lib/cep.ts").matchAll(/DuctusHost\.(\w+)\(/g)].map(([, name]) => name));
    const host = hostWith({});
    assert.ok(calls.size > 5);
    assert.deepEqual([...calls].filter((name) => typeof host[name] !== "function"), []);
  });

  it("reads the paths of each glyph artboard, measured from its baseline guide", () => {
    const inside = pathItem([[110, -20], [150, -20], [150, -90]]);
    const other = pathItem([[900, 0], [950, 0], [950, -50]]);
    const guide = pathItem([[100, -80], [200, -80]], { guides: true, name: "baseline" });
    const layer = (name, pageItems) => ({ name, visible: true, locked: false, pageItems });
    const document = {
      name: "Font.ai",
      artboards: [
        { name: " A ", artboardRect: [100, 0, 200, -100] },
        { name: "Artboard 2", artboardRect: [900, 0, 1000, -100] },
      ],
      layers: [layer("Master_Regular", [inside, other]), layer("Ductus_Ghost", [inside])],
      pathItems: [inside, other, guide],
    };
    const { ok, result } = JSON.parse(hostWith(document).pullArtboards({ unitsPerEm: 1000, descender: -200 }));
    assert.equal(ok, true);
    assert.equal(result.artboards.length, 1);
    const [{ glyphName, advanceWidthPt, drawing }] = result.artboards;
    assert.deepEqual([glyphName, advanceWidthPt, drawing.unitsPerPoint, drawing.origin], ["A", 100, 10, [100, -80]]);
    assert.deepEqual(drawing.paths.map(({ pathPoints }) => pathPoints.map(({ anchor }) => anchor)), [[[110, -20], [150, -20], [150, -90]]]);
  });

  it("answers with the reason when it cannot do something", () => {
    const { ok, error } = JSON.parse(hostWith({ selection: [] }).pullSelection({}));
    assert.equal(ok, false);
    assert.match(error, /Select one or more/);
  });
});
