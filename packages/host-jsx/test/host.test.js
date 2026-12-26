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
function hostWith(document, extra = {}) {
  const context = { app: { version: "30.0", documents: [document], activeDocument: document }, PointType: { SMOOTH: "smooth", CORNER: "corner" }, ...extra };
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
    assert.deepEqual(drawing.paths.map(({ closed, points }) => [closed, points.length, ...points.filter((_, i) => i % 7 < 2)]), [[true, 21, 110, -20, 150, -20, 150, -90]]);
    // What the panel has drawn itself is not read again, and a large font comes in parts
    const host = hostWith(document);
    const pull = (opts) => JSON.parse(host.pullArtboards({ unitsPerEm: 1000, descender: -200, ...opts })).result;
    const [{ key, unchanged }] = pull({ known: { A: "drawn" } }).artboards;
    assert.equal(unchanged, true);
    assert.equal(pull({ known: { A: key } }).artboards[0].unchanged, true);
    assert.deepEqual(pull({ budgetMs: -1 }), { artboards: [{ glyphName: "A", key: "", pending: true }], pending: 1 });
  });

  it("notices every edit that changes the font, and nothing else", () => {
    const signature = (change = () => {}) => {
      const shape = pathItem([[110, -20], [150, -20], [150, -90]], { length: 197.6, area: 1400 });
      const other = pathItem([[160, -20], [170, -20], [170, -90]], { length: 150.7, area: 350 });
      const document = {
        name: "Font.ai",
        artboards: [{ name: "A", artboardRect: [100, 0, 200, -100] }],
        layers: [{ name: "Master_Regular", visible: true, locked: false, pageItems: [shape, other] }],
      };
      change({ document, shape, other, artboard: document.artboards[0] });
      return JSON.parse(hostWith(document).getDocumentSignature()).result.sig;
    };
    const before = signature();
    assert.equal(signature(), before);
    const move = (item, dx) => (item.geometricBounds = item.geometricBounds.map((v, i) => (i % 2 ? v : v + dx)));
    const edits = {
      "a point inside the bounds": ({ shape }) => Object.assign(shape, { length: 201.3, area: 1322 }),
      "the artboard's width": ({ artboard }) => (artboard.artboardRect = [100, 0, 212, -100]),
      "the artboard's name": ({ artboard }) => (artboard.name = "B"),
      "two shapes moved in opposite directions": ({ shape, other }) => [move(shape, 5), move(other, -5)],
    };
    for (const [name, edit] of Object.entries(edits)) assert.notEqual(signature(edit), before, name);
  });

  it("reads each path and guide once, however many artboards there are", () => {
    let reads = 0;
    const counted = (item) => {
      const bounds = item.geometricBounds;
      return Object.defineProperty(item, "geometricBounds", { get: () => (reads++, bounds) });
    };
    const count = 40;
    const rects = Array.from({ length: count }, (_, i) => [i * 200, 0, i * 200 + 100, -100]);
    const shapes = rects.map(([x]) => counted(pathItem([[x + 10, -20], [x + 50, -20], [x + 50, -90]])));
    const guides = rects.map(([x], i) => counted(pathItem([[x, -80 - (i % 5)], [x + 100, -80 - (i % 5)]], { guides: true, name: "baseline" })));
    const document = {
      name: "Font.ai",
      artboards: rects.map((artboardRect, i) => ({ name: `g${i}`, artboardRect })),
      layers: [{ name: "Master_Regular", visible: true, locked: false, pageItems: shapes }],
      pathItems: [...shapes, ...guides],
    };
    const { artboards } = JSON.parse(hostWith(document).pullArtboards({ unitsPerEm: 1000, descender: -200 })).result;
    assert.deepEqual(artboards.map(({ drawing }) => [drawing.paths.length, drawing.origin]), rects.map(([x], i) => [1, [x, -80 - (i % 5)]]));
    assert.equal(reads, 2 * count);
  });

  it("moves the points of a path in place, and draws again when there are others", () => {
    const at = (x, y) => ({ x, y, inX: x, inY: y, outX: x, outY: y });
    const shape = pathItem([[110, -80], [150, -80], [150, -10]], { filled: true, fillColor: "ink" });
    shape.remove = () => (layer.pageItems = []);
    const added = [];
    const compoundPathItems = {
      add: () => ({ pathItems: { add: () => (added.push({ pathPoints: Object.assign([], { add() { this.push({}); return this.at(-1); } }) }), added.at(-1)) } }),
    };
    const layer = { name: "Master_Regular", visible: true, locked: false, pageItems: [shape], compoundPathItems };
    shape.layer = layer;
    const document = { name: "Font.ai", artboards: [{ name: "A", artboardRect: [100, 0, 200, -100] }], layers: [layer], pathItems: [shape] };
    const host = hostWith(document);
    const send = (nodes) => JSON.parse(host.replaceOutlines({ unitsPerEm: 1000, descender: -200, glyphs: [{ glyphName: "A", contours: [{ closed: true, nodes }] }, { glyphName: "nowhere", contours: [] }] }));
    assert.deepEqual(send([at(100, 0), at(600, 0), at(600, 700)]), { ok: true, result: { replaced: 1 } });
    assert.deepEqual(shape.pathPoints.map(({ anchor }) => [...anchor]), [[110, -80], [160, -80], [160, -10]]);
    assert.equal(added.length, 0);
    send([at(0, 0), at(600, 0), at(600, 700), at(0, 700)]);
    assert.equal(layer.pageItems.length, 0);
    assert.deepEqual([added.length, added[0].pathPoints.length, added[0].fillColor, added[0].closed], [1, 4, "ink", true]);
    // Illustrator lists the newest first
    added.length = 0;
    layer.pageItems = [shape];
    const triangle = [at(0, 0), at(9, 0), at(9, 9)];
    host.replaceOutlines({ unitsPerEm: 1000, descender: -200, glyphs: [{ glyphName: "A", contours: [{ closed: true, nodes: triangle }, { closed: true, nodes: [...triangle, at(0, 9)] }] }] });
    assert.deepEqual(added.map(({ pathPoints }) => pathPoints.length), [4, 3]);
  });

  it("keeps the panel's data in the document's metadata, once", () => {
    const document = { name: "Font.ai", artboards: [{ name: "A" }], XMPString: '<x><rdf:RDF><rdf:Description dc:title="Font"/></rdf:RDF></x>' };
    const host = hostWith(document);
    const read = () => JSON.parse(host.readFontData()).result;
    assert.deepEqual(read(), { document: "Font.ai", data: "", artboards: ["A"] });
    for (const data of ["%7B%22a%22%3A1%7D", "second"]) assert.deepEqual(JSON.parse(host.writeFontData({ document: "Font.ai", data })).result, { written: true });
    assert.equal(read().data, "second");
    assert.equal(document.XMPString.match(/ductus:font>/g).length, 2);
    assert.match(document.XMPString, /dc:title="Font"/);
    // Illustrator may write a simple property as an attribute
    document.XMPString = '<rdf:RDF><rdf:Description xmlns:ductus="n" ductus:font="attr"/></rdf:RDF>';
    assert.equal(read().data, "attr");
    host.writeFontData({ document: "Font.ai", data: "third" });
    assert.deepEqual([read().data, document.XMPString.includes("attr")], ["third", false]);
    assert.deepEqual(JSON.parse(host.writeFontData({ document: "Other.ai", data: "x" })).result, { written: false });
  });

  it("never sets the live sample in a font that is not the one drawn", () => {
    const textFonts = Object.assign([], { getByName: () => { throw new Error("no such font"); } });
    const document = { name: "Font.ai", artboards: [], layers: [] };
    const answer = JSON.parse(hostWith(document, { app: { documents: [document], activeDocument: document, textFonts } }).insertLiveTypeSample({ postscriptName: "Mine", familyName: "Mine" }));
    assert.deepEqual(answer, { ok: true, result: { foundFont: false, fontName: null } });
  });

  it("reads the points of an artboard again only when something on it changed", () => {
    const shape = (x) => pathItem([[x + 10, -20], [x + 50, -20], [x + 50, -90]], { length: 190, area: 1400 });
    const shapes = [shape(0), shape(200)];
    let reads = 0;
    for (const item of shapes) {
      const points = item.pathPoints;
      item.pathPoints = new Proxy(points, { get: (target, key) => (/^\d+$/.test(String(key)) && reads++, target[key]) });
    }
    const document = {
      name: "Font.ai",
      artboards: [0, 200].map((x, i) => ({ name: `g${i}`, artboardRect: [x, 0, x + 100, -100] })),
      layers: [{ name: "Master_Regular", visible: true, locked: false, pageItems: shapes }],
      pathItems: [],
    };
    const pull = (known) => {
      reads = 0;
      return JSON.parse(hostWith(document).pullArtboards({ unitsPerEm: 1000, descender: -200, known })).result.artboards;
    };
    const first = pull();
    assert.equal(reads, 6);
    const known = Object.fromEntries(first.map(({ glyphName, key }) => [glyphName, key]));
    assert.deepEqual(pull(known), first.map(({ glyphName, key }) => ({ glyphName, key, unchanged: true })));
    assert.equal(reads, 0);
    shapes[1].length = 191.5; // a handle moved
    const [same, other] = pull(known);
    assert.deepEqual([same.unchanged, other.unchanged, other.drawing.paths.length, reads], [true, undefined, 1, 3]);
    document.artboards[0].artboardRect = [0, 0, 120, -100];
    assert.equal(pull(known)[0].advanceWidthPt, 120);
  });

  it("keeps parts of a mark that stand above the artboard, and leaves those of the next row", () => {
    const at = (y0, y1) => pathItem([[10, y0], [50, y0], [50, y1], [10, y1]]);
    const document = {
      name: "Font.ai",
      artboards: [{ name: "ring", artboardRect: [0, 0, 100, -180] }],
      layers: [{ name: "Master_Regular", visible: true, locked: false, pageItems: [at(-5, 30), at(5, 20), at(38, 60)] }],
      pathItems: [],
    };
    const { artboards } = JSON.parse(hostWith(document).pullArtboards({ unitsPerEm: 1000, descender: -200 })).result;
    assert.equal(artboards[0].drawing.paths.length, 2);
  });

  it("gives every path to one artboard, a mark beside its own to that", () => {
    const board = (name, left, width) => ({ name, artboardRect: [left, 0, left + width, -180] });
    const shape = (x0, y0, x1, y1) => pathItem([[x0, y0], [x1, y0], [x1, y1]]);
    const document = {
      name: "Font.ai",
      artboards: [board("a", 0, 100), board("gravecomb", 230, 8), board("f", 262, 60), board("T", 346, 100)],
      layers: [
        {
          name: "Master_Regular",
          visible: true,
          locked: false,
          // The mark stands before its artboard, the f reaches over the T
          pageItems: [shape(10, -20, 90, -150), shape(196, -20, 214, -40), shape(265, -10, 350, -150), shape(352, -20, 440, -150)],
        },
      ],
      pathItems: [],
    };
    const { artboards } = JSON.parse(hostWith(document).pullArtboards({ unitsPerEm: 1000, descender: -200 })).result;
    assert.deepEqual(artboards.map(({ glyphName, drawing }) => [glyphName, drawing.paths.map(({ points }) => points[0])]), [["a", [10]], ["gravecomb", [196]], ["f", [265]], ["T", [352]]]);
  });

  it("keeps the parts of a compound path together, however far one is from the artboard", () => {
    const compound = { typename: "CompoundPathItem", geometricBounds: [100, -10, 190, -30] };
    const dot = (x) => Object.assign(pathItem([[x, -10], [x + 10, -10], [x + 10, -30]]), { parent: compound });
    compound.pathItems = [dot(100), dot(180)];
    const document = {
      name: "Font.ai",
      artboards: [{ name: "dieresiscomb", artboardRect: [200, 0, 208, -180] }],
      layers: [{ name: "Master_Regular", visible: true, locked: false, pageItems: [compound] }],
      pathItems: [],
    };
    const { artboards } = JSON.parse(hostWith(document).pullArtboards({ unitsPerEm: 1000, descender: -200 })).result;
    assert.equal(artboards[0].drawing.paths.length, 2);
  });

  it("reads the fills of a color font, and draws each color as a path of its own", () => {
    const shape = (x, fillColor) => pathItem([[x, -20], [x + 40, -20], [x + 40, -90]], { filled: true, fillColor });
    const fills = [
      { typename: "RGBColor", red: 255, green: 0, blue: 16 },
      { typename: "CMYKColor", cyan: 100, magenta: 0, yellow: 0, black: 0 },
      { typename: "SpotColor", tint: 50, spot: { color: { typename: "GrayColor", gray: 100 } } },
      { typename: "CMYKColor", cyan: 0, magenta: 0, yellow: 0, black: 100 },
      { typename: "GradientColor" },
    ];
    const document = {
      name: "Font.ai",
      artboards: [{ name: "A", artboardRect: [0, 0, 100, -180] }],
      layers: [{ name: "Master_Regular", visible: true, locked: false, pageItems: fills.map((fill, i) => shape(i * 10, fill)) }],
      pathItems: [],
    };
    const pull = () => JSON.parse(hostWith(document).pullArtboards({ unitsPerEm: 1000, descender: -200 })).result.artboards[0];
    const { drawing, key } = pull();
    assert.deepEqual(drawing.paths.map(({ fill }) => fill), ["#ff0010", "#00ffff", "#808080", undefined, undefined]);
    fills[0].green = 90;
    assert.notEqual(pull().key, key);
  });

  it("asks and tells in Illustrator's own windows, with messages on again", () => {
    const shown = [];
    const host = hostWith({ name: "Font.ai", artboards: [], layers: [], pathItems: [] }, {
      alert: (...args) => shown.push(args),
      confirm: (...args) => (shown.push(args), true),
      UserInteractionLevel: { DISPLAYALERTS: 1, DONTDISPLAYALERTS: 2 }
    });
    assert.deepEqual(JSON.parse(host.showAlert({ title: "T", message: "M", isError: true })), { ok: true, result: {} });
    assert.deepEqual(JSON.parse(host.askUser({ title: "T", message: "Q?" })), { ok: true, result: { yes: true } });
    assert.deepEqual(shown, [["M", "T", true], ["T\n\nQ?", false, "T"]]);
  });

  it("looks at the document once, however many glyphs it is given", () => {
    let reads = 0;
    const at = (x, y) => ({ x, y, inX: x, inY: y, outX: x, outY: y });
    const count = 30;
    const layer = { name: "Master_Regular", visible: true, locked: false };
    layer.pageItems = Array.from({ length: count }, (_, i) => {
      const item = pathItem([[i * 200 + 10, -80], [i * 200 + 50, -80], [i * 200 + 50, -10]], { layer });
      const bounds = item.geometricBounds;
      return Object.defineProperty(item, "geometricBounds", { get: () => (reads++, bounds) });
    });
    const artboards = Array.from({ length: count }, (_, i) => ({ name: `g${i}`, artboardRect: [i * 200, 0, i * 200 + 100, -100] }));
    const document = { name: "Font.ai", artboards, layers: [layer], pathItems: [] };
    const glyphs = artboards.map(({ name }) => ({ glyphName: name, contours: [{ closed: true, nodes: [at(0, 0), at(500, 0), at(500, 700)] }] }));
    assert.deepEqual(JSON.parse(hostWith(document).replaceOutlines({ unitsPerEm: 1000, descender: -200, glyphs })), { ok: true, result: { replaced: count } });
    assert.equal(reads, count);
  });

  it("fits an artboard to new artwork, and leaves a glyph that stands out on purpose", () => {
    const Q = pathItem([[10, -20], [125, -20], [125, -90]]);
    const document = {
      name: "Font.ai",
      artboards: [{ name: "Q", artboardRect: [0, 0, 100, -180] }],
      layers: [{ name: "Master_Regular", visible: true, locked: false, pageItems: [Q] }],
    };
    const host = hostWith(document);
    const fit = () => {
      assert.equal(JSON.parse(host.autoFitArtboards({ padPt: 10 })).ok, true);
      return document.artboards[0].artboardRect[2];
    };
    assert.equal(fit(), 100); // as it was opened
    assert.equal(fit(), 100);
    Q.geometricBounds = [10, -20, 130, -90]; // somebody draws on
    assert.equal(fit(), 140);
    Q.geometricBounds = [10, -20, 90, -90];
    assert.equal(fit(), 100);
  });

  it("keeps the measures of two fonts apart when they have the same letters", () => {
    const font = (name, left, width) => ({
      name,
      artboards: [{ name: "s", artboardRect: [left, 0, left + width, -180] }],
      layers: [{ name: "Master_Regular", visible: true, locked: false, pageItems: [pathItem([[left + 5, -20], [left + width - 5, -20], [left + width - 5, -90]])] }],
    });
    const [first, second] = [font("First.ai", 0, 100), font("Second.ai", 500, 60)];
    const app = { version: "30.0", documents: [first, second], activeDocument: first };
    const host = hostWith(first, { app });
    const rects = () => [first, second].map(({ artboards }) => artboards[0].artboardRect.join());
    const before = rects();
    for (const document of [first, second, first, second]) {
      app.activeDocument = document;
      assert.equal(JSON.parse(host.autoFitArtboards({ padPt: 10 })).ok, true);
      assert.deepEqual(rects(), before);
    }
  });

  it("answers with the reason when it cannot do something", () => {
    const { ok, error } = JSON.parse(hostWith({ selection: [] }).pullSelection({}));
    assert.equal(ok, false);
    assert.match(error, /Select one or more/);
  });
});
