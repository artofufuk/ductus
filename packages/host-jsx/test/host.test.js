/** The host script stays ES3, has what the panel calls, and reads artboards right. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import ts from "typescript";
import { bundle } from "../scripts/build.mjs";

const read = (path) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8");
const source = bundle();

/** Syntax that came after ES3, which ExtendScript does not parse. */
function modernSyntax(node) {
  // a ? b : c ? d : e is read as (a ? b : c) ? d : e
  if (ts.isConditionalExpression(node) && ts.isConditionalExpression(node.whenFalse)) return "a condition in another without parentheses";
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

/** In the metadata of a document that has a font. */
const FONT_DATA = "<ductus:font>data</ductus:font>";

/** A document that can be drawn in: its artboards, layers and paths can be added to. */
function drawable({ artboards, items }) {
  const paths = (list, layer) =>
    Object.assign(list, {
      add: () => {
        const item = pathItem([[0, 0]], { closed: false, layer, note: "" });
        const points = Object.assign([], { add() { this.push({}); return this.at(-1); } });
        Object.defineProperty(item, "geometricBounds", {
          configurable: true,
          set: (value) => Object.defineProperty(item, "geometricBounds", { value, writable: true }),
          get: () => [Math.min(...points.map(({ anchor }) => anchor[0])), Math.max(...points.map(({ anchor }) => anchor[1])), Math.max(...points.map(({ anchor }) => anchor[0])), Math.min(...points.map(({ anchor }) => anchor[1]))],
        });
        item.pathPoints = points;
        item.setEntirePath = (anchors) => points.splice(0, points.length, ...anchors.map((anchor) => ({ anchor, leftDirection: anchor, rightDirection: anchor })));
        item.translate = (dx, dy) => points.forEach((point) => ["anchor", "leftDirection", "rightDirection"].forEach((k) => (point[k] = [point[k][0] + dx, point[k][1] + dy])));
        item.remove = () => list.splice(list.indexOf(item), 1);
        list.push(item);
        return item;
      },
    });
  const newLayer = (name, list) => {
    const layer = { name, visible: true, locked: false };
    layer.pageItems = layer.pathItems = paths(list, layer);
    layer.compoundPathItems = { add: () => ({ pathItems: layer.pathItems }) };
    return layer;
  };
  const document = { name: "Font.ai", artboards, layers: [newLayer("Master_Regular", items)], pathItems: [], activate() {} };
  Object.defineProperty(document, "pageItems", { get: () => document.layers.flatMap((layer) => layer.pageItems) });
  document.layers.add = () => (document.layers.unshift(newLayer("", [])), document.layers[0]);
  // The canvas is a square around the first artboard, and nothing can be outside of it
  const [left, top, right, bottom] = artboards[0]?.artboardRect ?? [0, 0, 0, 0];
  const canvas = [(left + right) / 2 - 8191.5, (top + bottom) / 2 + 8191.5, (left + right) / 2 + 8191.5, (top + bottom) / 2 - 8191.5];
  const newArtboard = (rect) => {
    const check = (own) => {
      if (own[0] < canvas[0] || own[1] > canvas[1] || own[2] > canvas[2] || own[3] < canvas[3]) throw new Error("an Illustrator error occurred: 1346458189 ('PARM')");
      return own;
    };
    let own = check(rect);
    const artboard = { name: "", remove: () => artboards.splice(artboards.indexOf(artboard), 1), get artboardRect() { return [...own]; }, set artboardRect(value) { own = check([...value]); } };
    return artboard;
  };
  artboards.canvas = canvas;
  artboards.add = (rect) => (artboards.push(newArtboard(rect)), artboards.at(-1));
  artboards.setActiveArtboardIndex = (i) => (artboards.active = i);
  artboards.getActiveArtboardIndex = () => artboards.active ?? 0;
  return document;
}

/** A document with the artboards A and B, and a hidden master that has a B. */
function twoMasters() {
  const rows = [{ name: "A", artboardRect: [0, 0, 120, -180] }, { name: "B", artboardRect: [150, 0, 270, -180] }];
  const document = drawable({ artboards: rows, items: [] });
  const host = hostWith(document, { RGBColor: class {}, GrayColor: class {}, CMYKColor: class {}, DocumentColorSpace: { RGB: "rgb", CMYK: "cmyk" }, ElementPlacement: {}, ZOrderMethod: { SENDTOBACK: "back" } });
  const layer = document.layers.add();
  layer.name = "Master_Bold";
  const bold = layer.pageItems.add();
  bold.setEntirePath([[160, -20], [250, -20], [250, -140]]);
  layer.visible = false;
  return { document, host, bold };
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
    const sources = ["illustrator", "alert"].map((name) => read(`../../panel/src/lib/${name}.ts`)).join("\n");
    const calls = new Set([...sources.matchAll(/callHost(?:<[^(]*>)?\("(\w+)"/g)].map(([, name]) => name));
    const host = hostWith({});
    assert.ok(calls.size > 25, `${calls.size} calls`);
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

  it("ignores localized default artboards in pull, auto-fit and syncGuides", () => {
    for (const defaultName of ["Zeichenfläche 2", "Plan de travail 2"]) {
      const shape = pathItem([[110, -20], [150, -20], [150, -90]]);
      const bleed = pathItem([[880, 10], [1020, 10], [1020, -110]]);
      const addedGuides = [];
      const guideLayer = {
        name: "Ductus_Metrics",
        visible: true,
        locked: false,
        pathItems: {
          length: 0,
          add() {
            const g = { name: "", note: "", guides: false, stroked: false, filled: false, setEntirePath() {}, remove() {} };
            addedGuides.push(g);
            return g;
          },
        },
      };
      const document = {
        name: "Font.ai",
        artboards: [
          { name: "A", artboardRect: [100, 0, 200, -100] },
          { name: defaultName, artboardRect: [900, 0, 1000, -100] },
        ],
        layers: [{ name: "Master_Regular", visible: true, locked: false, pageItems: [shape, bleed] }, guideLayer],
        pathItems: [shape, bleed],
      };
      const host = hostWith(document);
      const pulled = JSON.parse(host.pullArtboards({ unitsPerEm: 1000, descender: -200 })).result;
      assert.deepEqual(pulled.artboards.map((a) => a.glyphName), ["A"], defaultName);

      JSON.parse(host.autoFitArtboards({ unitsPerEm: 1000, descender: -200 }));
      assert.deepEqual([...document.artboards[1].artboardRect], [900, 0, 1000, -100], defaultName);

      const guidesBefore = addedGuides.length;
      JSON.parse(host.syncGuides({ unitsPerEm: 1000, ascender: 800, capHeight: 700, xHeight: 500, descender: -200 }));
      // Guides are added only for A (5 horizontal lines), never for the default artboard.
      assert.equal(addedGuides.length - guidesBefore, 5, defaultName);
    }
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
      add: () => ({ typename: "CompoundPathItem", geometricBounds: [100, -10, 160, -80], pathItems: { length: 0, add: () => (added.push({ pathPoints: Object.assign([], { add() { this.push({}); return this.at(-1); } }) }), added.at(-1)) } }),
    };
    const layer = { name: "Master_Regular", visible: true, locked: false, pageItems: [shape], compoundPathItems };
    shape.layer = layer;
    const document = { name: "Font.ai", artboards: [{ name: "A", artboardRect: [100, 0, 200, -100] }], layers: [layer], pathItems: [shape] };
    const host = hostWith(document);
    const send = (nodes) => JSON.parse(host.replaceOutlines({ unitsPerEm: 1000, descender: -200, glyphs: [{ glyphName: "A", contours: [{ closed: true, nodes }] }, { glyphName: "nowhere", contours: [] }] }));
    assert.deepEqual(send([at(100, 0), at(600, 0), at(600, 700)]), { ok: true, result: { replaced: 1, isCrowded: false } });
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
    const host = hostWith(document);
    const pull = (known) => {
      reads = 0;
      return JSON.parse(host.pullArtboards({ unitsPerEm: 1000, descender: -200, known })).result.artboards;
    };
    const first = pull();
    // Three of each are remembered, to tell later what the user did to it
    assert.equal(reads, 12);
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
    assert.deepEqual(JSON.parse(hostWith(document).replaceOutlines({ unitsPerEm: 1000, descender: -200, glyphs })), { ok: true, result: { replaced: count, isCrowded: false } });
    // Once before, and each of those that moved once after
    assert.equal(reads, 2 * count);
  });

  it("shows the whole glyph on its artboard, and leaves its metrics alone", () => {
    const Q = pathItem([[10, -20], [125, -20], [125, -90]]);
    const document = drawable({ artboards: [{ name: "Q", artboardRect: [0, 0, 100, -180] }], items: [Q] });
    document.XMPString = FONT_DATA;
    const host = hostWith(document);
    const fit = () => {
      assert.equal(JSON.parse(host.autoFitArtboards({ padPt: 10, unitsPerEm: 1000, descender: -200 })).ok, true);
      const [{ advanceWidthPt, drawing }] = JSON.parse(host.pullArtboards({ unitsPerEm: 1000, descender: -200 })).result.artboards;
      return [...document.artboards[0].artboardRect, advanceWidthPt, ...drawing.origin.map(Math.round)];
    };
    const place = (bounds) => (Q.geometricBounds = bounds);
    assert.deepEqual(fit(), [0, 0, 131, -180, 100, 0, -144]); // the tail stands out on purpose
    assert.deepEqual(fit(), [0, 0, 131, -180, 100, 0, -144]);
    place([-20, 12, 90, -200]);
    assert.deepEqual(fit(), [-26, 18, 100, -206, 100, 0, -144]);
    place([10, -20, 90, -90]);
    assert.deepEqual(fit().slice(4), [100, 0, -144]);
  });

  it("makes a glyph wider with what is drawn on it, and narrower again", () => {
    const shape = pathItem([[10, -20], [90, -20], [90, -90]]);
    const document = drawable({ artboards: [{ name: "n", artboardRect: [0, 0, 100, -180] }], items: [shape] });
    document.XMPString = FONT_DATA;
    const host = hostWith(document);
    const fit = (right) => {
      shape.geometricBounds = [10, -20, right, -90];
      host.autoFitArtboards({ padPt: 10, unitsPerEm: 1000, descender: -200 });
      return JSON.parse(host.pullArtboards({ unitsPerEm: 1000, descender: -200 })).result.artboards[0].advanceWidthPt;
    };
    assert.deepEqual([90, 130, 150, 90].map(fit), [100, 140, 160, 100]);
  });

  it("draws commas, accents and marks inside artboards that are large enough, and reads them back exactly", () => {
    const document = drawable({ artboards: [{ name: "Artboard 1", artboardRect: [0, 0, 100, -100] }], items: [] });
    const host = hostWith(document, { RGBColor: class {} });
    const box = (x0, y0, x1, y1) => [{ closed: true, nodes: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y]) => ({ x, y, inX: x, inY: y, outX: x, outY: y })) }];
    const shapes = { comma: [260, 40, -240, 180, 110], Aring: [700, 20, 0, 680, 1010], acutecomb: [0, -310, 560, -120, 760], j: [250, -90, -210, 180, 730], n: [560, 60, 0, 500, 520] };
    const glyphs = Object.entries(shapes).map(([glyphName, [advanceWidth, left, y0, right, y1]]) => ({
      glyphName, advanceWidth, contours: box(left, y0, right, y1), room: { above: 1010, below: 240, left, right, top: y1, bottom: -y0 },
    }));
    const metrics = { unitsPerEm: 1000, ascender: 800, capHeight: 700, xHeight: 500, baseline: 0, descender: -200 };
    assert.deepEqual(JSON.parse(host.drawGlyphs({ metrics, layerName: "Master_Regular", glyphs, isNew: true })), { ok: true, result: { drawn: 5, artboards: 5, left: [], reason: "" } });
    const rects = document.artboards.map(({ artboardRect }) => artboardRect);
    const { artboards } = JSON.parse(host.pullArtboards({ unitsPerEm: 1000, descender: -200 })).result;
    assert.deepEqual(artboards.map(({ glyphName }) => glyphName), Object.keys(shapes));
    artboards.forEach(({ glyphName, advanceWidthPt, drawing }, i) => {
      const { unitsPerPoint, origin: [ox, oy], paths } = drawing;
      const xs = paths[0].points.filter((_, k) => k % 7 === 0);
      const ys = paths[0].points.filter((_, k) => k % 7 === 1);
      const [left, top, right, bottom] = rects[i];
      assert.ok(Math.min(...xs) >= left && Math.max(...xs) <= right && Math.min(...ys) >= bottom && Math.max(...ys) <= top, `${glyphName} is on its artboard`);
      const units = [advanceWidthPt, Math.min(...xs) - ox, Math.min(...ys) - oy, Math.max(...xs) - ox, Math.max(...ys) - oy].map((v) => Math.round(v * unitsPerPoint * 100) / 100);
      assert.deepEqual(units.map((v) => v + 0), shapes[glyphName], glyphName);
      if (i > 0) assert.ok(left >= rects[i - 1][2] + 20 || bottom < rects[i - 1][3], `${glyphName} has room`);
    });
  });

  describe("rows of artboards", () => {
    const metrics = { unitsPerEm: 1000, ascender: 800, capHeight: 700, xHeight: 500, baseline: 0, descender: -200 };
    const EM = 180;
    const letters = (count, advanceWidth, from = 0) => Array.from({ length: count }, (_, i) => ({ glyphName: `g${from + i}`, advanceWidth, contours: [] }));
    const emptyFont = () => drawable({ artboards: [{ name: "Artboard 1", artboardRect: [0, 0, 100, -100] }], items: [] });
    const draw = (host, glyphs, extra = {}) => {
      const { ok, result, error } = JSON.parse(host.drawGlyphs({ metrics, layerName: "Master_Regular", glyphs, ...extra }));
      assert.ok(ok, error);
      return result;
    };
    /** Artboards by the bottom that they share, each row from the left. */
    const rowsOf = ({ artboards }) => {
      const rows = new Map();
      for (const { artboardRect } of artboards) rows.set(Math.round(artboardRect[3]), [...(rows.get(Math.round(artboardRect[3])) ?? []), artboardRect]);
      return [...rows.values()];
    };
    const assertApart = ({ artboards }) => {
      const rects = artboards.map(({ artboardRect }) => artboardRect);
      rects.forEach((a, i) => rects.slice(i + 1).forEach((b) => assert.ok(a[2] <= b[0] || b[2] <= a[0] || a[3] >= b[1] || b[3] >= a[1], `${a} and ${b} overlap`)));
    };

    it("go to the right edge of the canvas and on from the left below", () => {
      const document = emptyFont();
      const host = hostWith(document, { RGBColor: class {} });
      const glyphs = letters(400, 600);
      for (let i = 0; i < glyphs.length; i += 12) draw(host, glyphs.slice(i, i + 12), { isNew: true });
      assert.deepEqual(document.artboards.map(({ name }) => name), glyphs.map(({ glyphName }) => glyphName));
      const rows = rowsOf(document);
      assert.ok(rows.length >= 3 && rows.length < 5, `${rows.length} rows`);
      const [width, right] = [0.6 * EM, document.artboards.canvas[2]];
      rows.forEach((row, i) => {
        assert.equal(row[0][0], rows[0][0][0], "each row starts at the left");
        if (i > 0) assert.ok(row[0][1] < rows[i - 1][0][3], "below the one before");
        // What stays free at the end is less than one more letter takes, with the space for letters that become wider
        if (i < rows.length - 1) assert.ok(right - row.at(-1)[2] < width + 24 + 24 + EM / 2, `row ${i} ends ${right - row.at(-1)[2]} pt before the edge`);
      });
      assertApart(document);
    });

    it("go on beside artboards that somebody has made", () => {
      const document = drawable({ artboards: [{ name: "Poster", artboardRect: [-4000, 3000, -3000, 1600] }, { name: "Card", artboardRect: [-2900, 3000, -2500, 2800] }], items: [] });
      const host = hostWith(document, { RGBColor: class {} });
      const before = document.artboards.map(({ artboardRect }) => [...artboardRect]);
      draw(host, letters(150, 1000));
      assert.equal(document.artboards.length, 152);
      assert.deepEqual(document.artboards.slice(0, 2).map(({ artboardRect }) => [...artboardRect]), before);
      assertApart(document);
    });

    it("have room for a letter that is as wide as the canvas", () => {
      const document = emptyFont();
      const host = hostWith(document, { RGBColor: class {} });
      assert.equal(draw(host, [...letters(3, 600), { glyphName: "longline", advanceWidth: 120_000, contours: [] }, ...letters(3, 600, 3)], { isNew: true }).drawn, 7);
      assertApart(document);
    });

    it("stop at the most artboards that Illustrator allows, and name the letters without one", () => {
      const document = emptyFont();
      const host = hostWith(document, { RGBColor: class {} });
      const { drawn, artboards, left, reason } = draw(host, letters(1005, 300), { isNew: true });
      assert.deepEqual([drawn, artboards, left], [1000, 1000, ["g1000", "g1001", "g1002", "g1003", "g1004"]]);
      assert.match(reason, /1000 artboards/);
    });

    it("say when the canvas is full, and keep what is there", () => {
      const document = drawable({ artboards: [{ name: "Wall", artboardRect: [0, 0, 16_300, -16_300] }], items: [] });
      const host = hostWith(document, { RGBColor: class {} });
      const { drawn, left, reason } = draw(host, letters(2, 600));
      assert.deepEqual([drawn, left, document.artboards.length], [0, ["g0", "g1"], 1]);
      assert.match(reason, /no room/);
    });

    it("stay inside the canvas when a letter becomes wider", () => {
      const document = emptyFont();
      const host = hostWith(document, { RGBColor: class {} });
      const glyphs = letters(300, 600);
      draw(host, glyphs, { isNew: true });
      // By more than is free at the end of its row, so that the last of the row have to go elsewhere
      draw(host, [{ ...glyphs[5], advanceWidth: 4000 }]);
      const { canvas } = document.artboards;
      assert.equal(document.artboards.length, 300);
      for (const { artboardRect: [left, top, right, bottom] } of document.artboards) assert.ok(left >= canvas[0] && top <= canvas[1] && right <= canvas[2] && bottom >= canvas[3]);
      assert.ok(Math.abs(document.artboards[5].artboardRect[2] - document.artboards[5].artboardRect[0] - 4 * EM) < 1);
      assertApart(document);
    });
  });

  it("takes the data of a large font in parts, and only the changed ones after that", () => {
    const document = { name: "Font.ai", artboards: [{ name: "A" }], XMPString: "<x><rdf:RDF></rdf:RDF></x>" };
    const host = hostWith(document);
    const write = (opts) => JSON.parse(host.writeFontParts({ document: "Font.ai", from: null, isFirst: true, isLast: true, ...opts })).result.answer;
    const data = () => JSON.parse(host.readFontData()).result.data;
    const parts = (...texts) => texts.map((text, index) => ({ index, text }));
    assert.equal(write({ parts: parts("head", "one"), count: 3, stamp: "s1", isLast: false }), "staged");
    assert.equal(data(), "", "nothing is there before all of it is");
    assert.equal(write({ parts: [{ index: 2, text: "two" }], count: 3, stamp: "s1", isFirst: false }), "written");
    assert.equal(data(), "zp:s1;head;one;two");
    assert.equal(write({ parts: [{ index: 1, text: "new" }], count: 3, stamp: "s2", from: "s1" }), "written");
    assert.equal(data(), "zp:s2;head;new;two");
    // The document has other data than the panel thinks, as after an undo
    assert.equal(write({ parts: [{ index: 1, text: "lost" }], count: 3, stamp: "s4", from: "s3" }), "again");
    assert.equal(write({ document: "Other.ai", parts: parts("head"), count: 1, stamp: "s5" }), "gone");
    assert.equal(data(), "zp:s2;head;new;two");
  });

  it("reads long data in pieces", () => {
    const document = { name: "Font.ai", artboards: [{ name: "A" }], XMPString: "<x><rdf:RDF></rdf:RDF></x>" };
    const host = hostWith(document);
    const long = "0123456789".repeat(250_000);
    host.writeFontData({ document: "Font.ai", data: long });
    const next = (reading) => (reading.data += JSON.parse(host.readFontData({ from: reading.data.length, reading: reading.reading })).result.data);
    const first = JSON.parse(host.readFontData()).result;
    next(first);
    // Another panel reads as well, after the data has become another
    host.writeFontData({ document: "Font.ai", data: `${long}new` });
    const second = JSON.parse(host.readFontData()).result;
    while (second.data.length < second.length) next(second);
    while (first.data.length < first.length) next(first);
    assert.ok(first.data === long);
    assert.ok(second.data === `${long}new`);
    // Nobody gets a piece of something else
    assert.equal(JSON.parse(host.readFontData({ from: 1_000_000, reading: first.reading })).result.data, "");
  });

  it("looks at a large document in parts, with the same result", () => {
    const items = Array.from({ length: 200 }, (_, i) => pathItem([[i, 0], [i + 1, 0], [i + 1, 9]], { length: 20, area: 5 }));
    const document = drawable({ artboards: [{ name: "A", artboardRect: [0, 0, 300, -180] }], items });
    let now = 0;
    // Each look at the clock is 10 ms later
    const host = hostWith(document, { Date: class { getTime() { return (now += 10); } } });
    const whole = JSON.parse(host.getDocumentSignature()).result;
    const looks = [];
    do looks.push(JSON.parse(host.getDocumentSignature({ budgetMs: 25 })).result);
    while (looks.at(-1).pending && looks.length < 50);
    assert.ok(looks.length > 3 && looks.length < 50);
    assert.equal(looks.at(-1).sig, whole.sig);
  });

  it("keeps the measures of two fonts apart when they have the same letters", () => {
    const font = (name, left, width) => ({
      name,
      XMPString: FONT_DATA,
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

  it("draws an edit in the document of its font, whichever is in front by then", () => {
    const documents = ["First.ai", "Second.ai", "Ductus_Kerning"].map((name) => {
      const rectangle = pathItem([[10, -144], [60, -144], [60, -18], [10, -18]]);
      rectangle.translate = () => (rectangle.isMoved = true);
      const document = Object.assign(drawable({ artboards: [{ name: "s", artboardRect: [0, 0, 100, -180] }], items: [rectangle] }), { name, fullName: name, path: "/" });
      document.activate = () => (app.activeDocument = document);
      return Object.assign(document, { rectangle });
    });
    const [first, second, kerning] = documents;
    const app = { version: "30.0", documents, activeDocument: second };
    const host = hostWith(second, { app });
    const node = (x, y) => ({ x, y, inX: x, inY: y, outX: x, outY: y });
    const scale = 1000 / 180;
    const contours = [{ closed: true, nodes: [[15, 0], [65, 0], [65, 126], [15, 126]].map(([x, y]) => node(x * scale, y * scale)) }];
    /** In which documents something was moved since the last time. */
    const moved = () => [first, second, kerning].filter(({ rectangle }) => rectangle.isMoved && !(rectangle.isMoved = false)).map(({ name }) => name);
    const draw = () => assert.equal(JSON.parse(host.replaceOutlines({ unitsPerEm: 1000, descender: -200, glyphs: [{ glyphName: "s", contours }] })).ok, true);
    assert.equal(JSON.parse(host.readFontData({ isNameOnly: true })).result.document, "Second.ai");
    // Behind the preview the first one of the list was taken
    for (const front of [first, kerning]) {
      app.activeDocument = front;
      draw();
      assert.deepEqual(moved(), ["Second.ai"]);
      assert.equal(app.activeDocument, front);
    }
    // Saved under another name
    second.fullName = "Third.ai";
    app.activeDocument = second;
    draw();
    assert.deepEqual(moved(), ["Second.ai"]);
    // Closed
    documents.splice(1, 1);
    app.activeDocument = first;
    draw();
    assert.deepEqual(moved(), []);
  });

  it("answers with the reason when it cannot do something", () => {
    const { ok, error } = JSON.parse(hostWith({ selection: [] }).pullSelection({}));
    assert.equal(ok, false);
    assert.match(error, /Select one or more/);
  });

  it("shows one master at a time, with the layers that it is drawn on", () => {
    const { document, host } = twoMasters();
    const call = (method, opts) => JSON.parse(host[method](opts));
    const visible = () => document.layers.filter((layer) => layer.visible).map(({ name }) => name).sort();
    const sketch = document.layers.add();
    Object.assign(sketch, { name: "Sketch" });
    const own = document.layers.add();
    Object.assign(own, { name: "Layer 1" });
    own.pageItems.add().setEntirePath([[10, -10], [60, -10], [60, -90]]);
    const masterLayers = ["Master_Regular", "Master_Bold"];
    const { ok, result } = call("showMaster", { layerName: "Master_Bold", more: [], masterLayers });
    assert.deepEqual([ok, result.hidden], [true, ["Layer 1"]]);
    assert.deepEqual(visible(), ["Master_Bold", "Sketch"]);
    assert.equal(document.activeLayer.name, "Master_Bold");
    assert.deepEqual(call("showMaster", { layerName: "Master_Regular", more: result.hidden, masterLayers }).result.hidden, []);
    assert.deepEqual(visible(), ["Layer 1", "Master_Regular", "Sketch"]);
  });

  it("moves the letters of hidden masters with their artboards", () => {
    const { document, host, bold } = twoMasters();
    const xOf = (path) => Math.min(...path.pathPoints.map(({ anchor }) => anchor[0]));
    const before = xOf(bold) - document.artboards[1].artboardRect[0];
    const nodes = [[0, 0], [600, 0], [600, 700]].map(([x, y]) => ({ x, y, inX: x, inY: y, outX: x, outY: y }));
    const { ok } = JSON.parse(host.replaceOutlines({ glyphs: [{ glyphName: "A", advanceWidth: 900, contours: [{ closed: true, nodes }] }], unitsPerEm: 1000, descender: -200, layerName: "Master_Regular" }));
    assert.equal(ok, true);
    assert.ok(document.artboards[1].artboardRect[0] > 160);
    assert.ok(Math.abs(xOf(bold) - document.artboards[1].artboardRect[0] - before) < 0.01);
    assert.equal(document.layers.find(({ name }) => name === "Master_Bold").visible, false);
  });

  it("does not lose letters when a layer is hidden or locked, or another master is shown", () => {
    const { document, host } = twoMasters();
    const [boldLayer] = document.layers;
    const layerName = "Master_Bold";
    boldLayer.visible = true;
    const pull = (opts) => JSON.parse(host.pullArtboards({ unitsPerEm: 1000, descender: -200, ...opts })).result.artboards.find(({ glyphName }) => glyphName === "B");
    assert.equal(pull({ layerName }).drawing.paths.length, 1);
    boldLayer.locked = true;
    assert.equal(pull({ layerName }).drawing.paths.length, 1);
    Object.assign(boldLayer, { locked: false, visible: false });
    assert.equal(pull({ layerName }).unchanged, true);
    boldLayer.visible = true;
    assert.equal(pull({ layerName: "Master_Regular", otherLayers: [layerName] }).drawing.paths.length, 0);
    // Nor when the panel has no outline for what is there
    const { ok } = JSON.parse(host.drawGlyphs({ glyphs: [{ glyphName: "B", advanceWidth: 700 }], metrics: { unitsPerEm: 1000, ascender: 800, descender: -200, capHeight: 700, xHeight: 500 }, layerName, isLast: false }));
    assert.equal(ok, true);
    assert.equal(boldLayer.pageItems.length, 1);
  });

  it("reads a gradient where it lies, with the place where its colors are even", () => {
    const rgb = (red, green, blue) => ({ typename: "RGBColor", red, green, blue });
    const stop = (rampPoint, color, midPoint = 50, opacity = 100) => ({ rampPoint, color, midPoint, opacity });
    const fillColor = {
      typename: "GradientColor",
      gradient: { type: "GradientType.LINEAR", gradientStops: [stop(100, rgb(0, 0, 0), 50, 50), stop(0, rgb(255, 0, 100), 25)] },
      angle: 0,
      length: 40,
      origin: [10, -20],
      // A quarter turn
      matrix: { mValueA: 0, mValueB: 1, mValueC: -1, mValueD: 0, mValueTX: 100, mValueTY: -50 },
    };
    const outer = pathItem([[10, -20], [90, -20], [90, -90]], { filled: true, fillColor });
    // The second part of a compound path may still say what it had
    const inner = pathItem([[30, -30], [60, -30], [60, -60]], { filled: true, fillColor: rgb(0, 200, 0) });
    const compound = { typename: "CompoundPathItem", pathItems: [outer, inner] };
    outer.parent = inner.parent = compound;
    const document = { name: "Font.ai", artboards: [{ name: "A", artboardRect: [0, 0, 100, -100] }], layers: [{ name: "Master_Regular", visible: true, locked: false, pageItems: [compound] }], pathItems: [] };
    const { drawing } = JSON.parse(hostWith(document).pullArtboards({ unitsPerEm: 1000, descender: -200 })).result.artboards[0];
    const [first, second] = drawing.paths.map(({ gradient }) => gradient);
    assert.deepEqual(first, second);
    assert.deepEqual([first.type, first.stops], ["linear", [{ offset: 0, color: "#ff0064" }, { offset: 0.25, color: "#800032bf" }, { offset: 1, color: "#0000007f" }]]);
    assert.deepEqual([first.start, first.end, first.side].map((point) => point.map(Math.round)), [[120, -40], [120, 0], [80, -40]]);
  });

  it("reads how colors mix, and a radial gradient that is to go around", () => {
    const rgb = (red, green, blue) => ({ typename: "RGBColor", red, green, blue });
    const gradient = { type: "GradientType.RADIAL", gradientStops: [{ rampPoint: 0, midPoint: 50, color: rgb(255, 0, 0), opacity: 100 }, { rampPoint: 100, midPoint: 50, color: rgb(0, 0, 255), opacity: 100 }] };
    const fillColor = { typename: "GradientColor", gradient, angle: 0, length: 50, origin: [0, 0], hiliteLength: 0, hiliteAngle: 0, matrix: { mValueA: 1, mValueB: 0, mValueC: 0, mValueD: 1, mValueTX: 150, mValueTY: -50 } };
    const corners = [[110, -20], [150, -20], [150, -90]];
    const items = [pathItem(corners, { filled: true, fillColor, note: "Sweep", blendingMode: "BlendModes.MULTIPLY" }), pathItem(corners, { filled: true, fillColor: rgb(255, 255, 0), blendingMode: "BlendModes.COLORDODGE" }), pathItem(corners, { filled: true, fillColor: rgb(255, 255, 0), blendingMode: "BlendModes.NORMAL" })];
    const document = { name: "Font.ai", artboards: [{ name: "A", artboardRect: [100, 0, 200, -100] }], layers: [{ name: "Master_Regular", visible: true, locked: false, pageItems: items, pathItems: items }], pathItems: items };
    const { result } = JSON.parse(hostWith(document).pullArtboards({ unitsPerEm: 1000, descender: -200 }));
    const { paths } = (result.glyphs ?? result.artboards ?? result)[0].drawing;
    assert.deepEqual(paths.map((path) => [path.gradient?.type, path.blend]), [["sweep", "multiply"], [undefined, "color-dodge"], [undefined, undefined]]);
  });

  it("reads the parts that letters are made of, and leaves other helpers alone", () => {
    const board = (name, x) => ({ name, artboardRect: [x, 0, x + 100, -100] });
    const document = { name: "Font.ai", artboards: [board("_part.arch.Width", 0), board("_sketch", 200), board("A", 400)], layers: [{ name: "Master_Regular", visible: true, locked: false, pageItems: [], pathItems: [] }], pathItems: [] };
    const { result } = JSON.parse(hostWith(document).pullArtboards({ unitsPerEm: 1000, descender: -200 }));
    assert.deepEqual((result.glyphs ?? result.artboards ?? result).map(({ glyphName }) => glyphName), ["_part.arch.Width", "A"]);
  });

  it("puts other masters behind the letters, out of the way", () => {
    const { document, host } = twoMasters();
    Object.assign(document, { activeLayer: document.layers[0] });
    const add = document.layers.add;
    document.layers.add = () => Object.assign(add(), { zOrder() { this.isBehind = true; } });
    const node = (x, y) => ({ x, y, inX: x, inY: y, outX: x, outY: y, degree: 1 });
    const contours = [{ closed: true, nodes: [node(0, 0), node(300, 0), node(300, 700)] }];
    const show = (glyphs, isFirst) => JSON.parse(host.showBehind({ glyphs, isFirst, unitsPerEm: 1000, descender: -200 }));
    assert.equal(show([{ glyphName: "A", contours }, { glyphName: "none", contours }], true).ok, true);
    const layer = document.layers.find(({ name }) => name === "Ductus_Behind");
    assert.deepEqual([layer.locked, layer.printable, layer.isBehind, layer.pageItems.length], [true, false, true, 1]);
    // A sync does not take them for drawings
    const { artboards } = JSON.parse(host.pullArtboards({ unitsPerEm: 1000, descender: -200 })).result;
    assert.equal(artboards.find(({ glyphName }) => glyphName === "A").drawing.paths.length, 0);
    assert.equal(document.activeLayer.name, "Master_Bold");
    // Clearing unlocks before removing the layer
    layer.remove = () => {
      assert.equal(layer.locked, false);
      const idx = document.layers.indexOf(layer);
      if (idx >= 0) document.layers.splice(idx, 1);
    };
    assert.equal(show([], true).ok, true);
    assert.equal(document.layers.find(({ name }) => name === "Ductus_Behind"), undefined);
  });

  it("keeps DuctusHost when the script is loaded again in the same engine", () => {
    const context = { app: { version: "30.0", documents: [], activeDocument: null }, PointType: { SMOOTH: "smooth", CORNER: "corner" } };
    vm.runInNewContext(`JSON = undefined;${source}`, context);
    const first = context.DuctusHost;
    assert.equal(typeof first.__build, "string");
    vm.runInNewContext(source, context);
    assert.equal(context.DuctusHost, first);
  });

  it("skips a locked letter in replaceOutlines while updating the others", () => {
    const at = (x, y) => ({ x, y, inX: x, inY: y, outX: x, outY: y, degree: 1 });
    const shapeAt = (left) => pathItem([[left + 10, -20], [left + 50, -20], [left + 50, -80]]);
    const [h, i, o] = [shapeAt(0), shapeAt(200), shapeAt(400)];
    i.locked = true;
    const layer = { name: "Master_Regular", visible: true, locked: false, pageItems: [h, i, o] };
    h.layer = i.layer = o.layer = layer;
    const document = {
      name: "Font.ai",
      artboards: [
        { name: "H", artboardRect: [0, 0, 100, -100] },
        { name: "I", artboardRect: [200, 0, 300, -100] },
        { name: "O", artboardRect: [400, 0, 500, -100] },
      ],
      layers: [layer],
      pathItems: [h, i, o],
    };
    const host = hostWith(document);
    const moved = [{ closed: true, nodes: [at(100, 0), at(600, 0), at(600, 600)] }];
    const iBefore = i.pathPoints.map(({ anchor }) => [...anchor]);
    const res = JSON.parse(
      host.replaceOutlines({
        unitsPerEm: 1000,
        descender: -200,
        glyphs: [
          { glyphName: "H", contours: moved },
          { glyphName: "I", contours: moved },
          { glyphName: "O", contours: moved },
        ],
      })
    );
    assert.equal(res.ok, true);
    assert.equal(res.result.replaced, 2);
    assert.deepEqual(res.result.refused, ["I"]);
    assert.deepEqual(h.pathPoints.map(({ anchor }) => [...anchor]), [[10, -80], [60, -80], [60, -20]]);
    assert.deepEqual(o.pathPoints.map(({ anchor }) => [...anchor]), [[410, -80], [460, -80], [460, -20]]);
    assert.deepEqual(i.pathPoints.map(({ anchor }) => [...anchor]), iBefore);
  });

  it("touches no path of a letter when one of them is locked", () => {
    const at = (x, y) => ({ x, y, inX: x, inY: y, outX: x, outY: y, degree: 1 });
    const make = () => {
      const [first, second] = [pathItem([[10, -80], [40, -80], [40, -20]]), pathItem([[50, -80], [90, -80], [90, -20]])];
      second.locked = true;
      const layer = { name: "Master_Regular", visible: true, locked: false, pageItems: [first, second] };
      first.layer = second.layer = layer;
      const document = { name: "Font.ai", artboards: [{ name: "H", artboardRect: [0, 0, 100, -100] }], layers: [layer], pathItems: [first, second] };
      return { host: hostWith(document), first };
    };
    const contours = [[50, 200], [250, 450]].map(([from, to]) => ({ closed: true, nodes: [at(from, 0), at(to, 0), at(to, 600)] }));
    const replace = (host, glyph) => JSON.parse(host.replaceOutlines({ unitsPerEm: 1000, descender: -200, glyphs: [{ glyphName: "H", ...glyph }] })).result;

    // The panel does not know this drawing yet, so that it is changed by a matrix
    for (const move of [undefined, [0.5, 0, 0, 1, 0, 0]]) {
      const { host, first } = make();
      const before = JSON.stringify(first.pathPoints);
      const { refused, reason } = replace(host, { contours, move });
      assert.deepEqual([refused, reason], [["H"], "H is locked"]);
      assert.equal(JSON.stringify(first.pathPoints), before);
    }
  });

  it("moves guides and ghost items when Ductus_Metrics and Ductus_Ghost are hidden", () => {
    const at = (x, y) => ({ x, y, inX: x, inY: y, outX: x, outY: y, degree: 1 });
    const guideItem = (layer, name, rect, note = "") => {
      const item = pathItem([[rect[0], rect[1]], [rect[2], rect[1]]], { name, note, guides: true, closed: false, layer });
      item.setEntirePath = (pts) => {
        if (!layer.visible || layer.locked) throw new Error("Cannot edit guide on hidden or locked layer");
        item.pathPoints = pts.map((anchor) => ({ anchor, leftDirection: anchor, rightDirection: anchor, pointType: "corner" }));
        item.geometricBounds = [Math.min(pts[0][0], pts[1][0]), Math.max(pts[0][1], pts[1][1]), Math.max(pts[0][0], pts[1][0]), Math.min(pts[0][1], pts[1][1])];
      };
      item.translate = (dx, dy) => {
        if (!layer.visible || layer.locked) throw new Error("Cannot move item on hidden or locked layer");
        item.pathPoints.forEach((pt) => {
          ["anchor", "leftDirection", "rightDirection"].forEach((k) => (pt[k] = [pt[k][0] + dx, pt[k][1] + dy]));
        });
        const b = item.geometricBounds;
        item.geometricBounds = [b[0] + dx, b[1] + dy, b[2] + dx, b[3] + dy];
      };
      return item;
    };
    const artboards = Object.assign(
      [
        { name: "A", artboardRect: [0, 0, 100, -100] },
        { name: "B", artboardRect: [120, 0, 220, -100] },
      ],
      {
        getActiveArtboardIndex: () => 0,
        setActiveArtboardIndex: () => {},
        add(rect) {
          const ab = { name: "probe", artboardRect: rect, remove: () => this.pop() };
          this.push(ab);
          return ab;
        },
      }
    );
    const drawLayer = { name: "Master_Regular", visible: true, locked: false, pageItems: [] };
    const shapeA = pathItem([[10, -20], [50, -20], [50, -80]], { layer: drawLayer });
    shapeA.translate = (dx, dy) => {
      shapeA.pathPoints.forEach((pt) => ["anchor", "leftDirection", "rightDirection"].forEach((k) => (pt[k] = [pt[k][0] + dx, pt[k][1] + dy])));
      const b = shapeA.geometricBounds;
      shapeA.geometricBounds = [b[0] + dx, b[1] + dy, b[2] + dx, b[3] + dy];
    };
    const shapeB = pathItem([[130, -20], [170, -20], [170, -80]], { layer: drawLayer });
    shapeB.translate = (dx, dy) => {
      shapeB.pathPoints.forEach((pt) => ["anchor", "leftDirection", "rightDirection"].forEach((k) => (pt[k] = [pt[k][0] + dx, pt[k][1] + dy])));
      const b = shapeB.geometricBounds;
      shapeB.geometricBounds = [b[0] + dx, b[1] + dy, b[2] + dx, b[3] + dy];
    };
    shapeA.remove = () => drawLayer.pageItems.splice(drawLayer.pageItems.indexOf(shapeA), 1);
    drawLayer.pageItems.push(shapeA, shapeB);
    drawLayer.compoundPathItems = {
      add: () => {
        const paths = [];
        return {
          pathItems: Object.assign(paths, {
            add: () => {
              const p = pathItem([[0, 0]], { layer: drawLayer, closed: false });
              p.pathPoints = Object.assign([], { add() { this.push({}); return this[this.length - 1]; } });
              paths.push(p);
              return p;
            },
          }),
          remove: () => {},
        };
      },
    };
    const metricsLayer = { name: "Ductus_Metrics", visible: false, locked: true, pathItems: [], pageItems: [] };
    const guideA = guideItem(metricsLayer, "baseline", [0, -80, 100, -80], "em=100");
    const guideB = guideItem(metricsLayer, "baseline", [120, -80, 220, -80], "em=100");
    metricsLayer.pathItems.push(guideA, guideB);
    metricsLayer.pageItems = metricsLayer.pathItems;
    const ghostLayer = { name: "Ductus_Ghost", visible: false, locked: true, pageItems: [] };
    const ghostB = guideItem(ghostLayer, "ghostB", [140, -30, 180, -30]);
    ghostLayer.pageItems.push(ghostB);
    const document = { name: "Font.ai", artboards, layers: [drawLayer, metricsLayer, ghostLayer], pathItems: [] };
    const host = hostWith(document);
    const res = JSON.parse(
      host.replaceOutlines({
        unitsPerEm: 1000,
        descender: -200,
        glyphs: [
          {
            glyphName: "A",
            advanceWidth: 1800,
            contours: [{ closed: true, nodes: [at(100, 0), at(500, 0), at(500, 600)] }],
          },
        ],
      })
    );
    assert.equal(res.ok, true);
    assert.equal(res.result.replaced, 1);
    const shiftB = artboards[1].artboardRect[0] - 120;
    assert.ok(shiftB > 0, `expected artboard B to shift right, got ${shiftB}`);
    assert.equal(guideA.geometricBounds[2], artboards[0].artboardRect[2]);
    assert.equal(guideB.geometricBounds[0], 120 + shiftB);
    assert.equal(guideB.geometricBounds[2], 220 + shiftB);
    assert.equal(ghostB.geometricBounds[0], 140 + shiftB);
    assert.equal(metricsLayer.visible, false);
    assert.equal(metricsLayer.locked, true);
    assert.equal(ghostLayer.visible, false);
    assert.equal(ghostLayer.locked, true);
  });

  it("redraws an outline when gradient type, closed, fill, or blend changes without moving points", () => {
    class RGBColor {
      constructor() {
        this.typename = "RGBColor";
        this.red = 0;
        this.green = 0;
        this.blue = 0;
      }
    }
    class GradientColor {
      constructor() {
        this.typename = "GradientColor";
        this.gradient = null;
        this.angle = 0;
        this.length = 100;
        this.origin = [0, 0];
        this.hiliteLength = 0;
        this.hiliteAngle = 0;
        this.matrix = { mValueA: 1, mValueB: 0, mValueC: 0, mValueD: 1, mValueTX: 0, mValueTY: 0 };
      }
    }
    class Matrix {
      constructor() {
        this.mValueA = 1;
        this.mValueB = 0;
        this.mValueC = 0;
        this.mValueD = 1;
        this.mValueTX = 0;
        this.mValueTY = 0;
      }
    }
    const GradientType = { RADIAL: "GradientType.RADIAL", LINEAR: "GradientType.LINEAR" };
    const BlendModes = { MULTIPLY: "BlendModes.MULTIPLY", SCREEN: "BlendModes.SCREEN" };
    const Transformation = { DOCUMENTORIGIN: "DOCUMENTORIGIN" };

    const makeDoc = (makeInitial) => {
      const layer = { name: "Master_Regular", visible: true, locked: false, pageItems: [] };
      const gradients = [];
      gradients.add = () => {
        const stops = [];
        stops.add = () => {
          const stop = { rampPoint: 0, midPoint: 50, opacity: 100, color: new RGBColor() };
          stops.push(stop);
          return stop;
        };
        const g = { name: "", type: GradientType.RADIAL, gradientStops: stops };
        gradients.push(g);
        return g;
      };
      const compounds = [];
      layer.compoundPathItems = {
        add: () => {
          const pathItems = [];
          const compound = { typename: "CompoundPathItem", pathItems, note: "", blendingMode: "", layer };
          pathItems.add = () => {
            const p = { typename: "PathItem", closed: false, filled: false, stroked: false, fillColor: new RGBColor(), parent: compound, layer, note: "", blendingMode: "" };
            const pts = [];
            pts.add = () => {
              const pt = {};
              pts.push(pt);
              return pt;
            };
            p.pathPoints = pts;
            p.setEntirePath = (anchors) => {
              pts.splice(0, pts.length, ...anchors.map((anchor) => ({ anchor, leftDirection: anchor, rightDirection: anchor, pointType: "corner" })));
            };
            Object.defineProperty(p, "geometricBounds", {
              configurable: true,
              get: () => {
                const xs = pts.map(({ anchor }) => anchor[0]);
                const ys = pts.map(({ anchor }) => anchor[1]);
                return [Math.min(...xs), Math.max(...ys), Math.max(...xs), Math.min(...ys)];
              },
            });
            p.remove = () => {
              const idx = pathItems.indexOf(p);
              if (idx >= 0) pathItems.splice(idx, 1);
              if (pathItems.length === 0) {
                const ci = layer.pageItems.indexOf(compound);
                if (ci >= 0) layer.pageItems.splice(ci, 1);
              }
            };
            pathItems.push(p);
            return p;
          };
          compound.transform = (m) => {
            const apply = (pt) => [m.mValueA * pt[0] + m.mValueC * pt[1] + m.mValueTX, m.mValueB * pt[0] + m.mValueD * pt[1] + m.mValueTY];
            for (const p of pathItems) {
              for (const pt of p.pathPoints) {
                pt.anchor = apply(pt.anchor);
                pt.leftDirection = apply(pt.leftDirection);
                pt.rightDirection = apply(pt.rightDirection);
              }
              if (p.fillColor && p.fillColor.typename === "GradientColor") {
                p.fillColor.matrix = { mValueA: m.mValueA, mValueB: m.mValueB, mValueC: m.mValueC, mValueD: m.mValueD, mValueTX: m.mValueTX, mValueTY: m.mValueTY };
              }
            }
          };
          compound.remove = () => {
            const ci = layer.pageItems.indexOf(compound);
            if (ci >= 0) layer.pageItems.splice(ci, 1);
          };
          layer.pageItems.unshift(compound);
          compounds.push(compound);
          return compound;
        },
      };
      const initial = makeInitial(layer);
      layer.pageItems.push(initial.compound);
      const doc = {
        name: "Font.ai",
        artboards: [{ name: "A", artboardRect: [0, 0, 100, -100] }],
        layers: [layer],
        pathItems: [],
        gradients,
      };
      return { doc, layer, compounds };
    };

    const at = (x, y) => ({ x, y, inX: x, inY: y, outX: x, outY: y, degree: 1 });
    const grad = {
      type: "radial",
      stops: [{ offset: 0, color: "#ff0000" }, { offset: 1, color: "#0000ff" }],
      start: [500, 500],
      end: [900, 500],
      side: [500, 900],
    };
    const { doc } = makeDoc((layer) => {
      const rgb = (r, g, b) => Object.assign(new RGBColor(), { red: r, green: g, blue: b });
      const fillColor = Object.assign(new GradientColor(), {
        gradient: { type: GradientType.RADIAL, gradientStops: [{ rampPoint: 0, midPoint: 50, color: rgb(255, 0, 0), opacity: 100 }, { rampPoint: 100, midPoint: 50, color: rgb(0, 0, 255), opacity: 100 }] },
        angle: 0,
        length: 40,
        origin: [0, 0],
        matrix: { mValueA: 1, mValueB: 0, mValueC: 0, mValueD: 1, mValueTX: 50, mValueTY: -50 },
      });
      const outer = pathItem([[10, -20], [90, -20], [90, -80]], { filled: true, fillColor, layer });
      const compound = { typename: "CompoundPathItem", pathItems: [outer], note: "", blendingMode: "", layer };
      outer.parent = compound;
      outer.remove = () => {
        const ci = layer.pageItems.indexOf(compound);
        if (ci >= 0) layer.pageItems.splice(ci, 1);
      };
      return { compound };
    });

    const host = hostWith(doc, { RGBColor, GradientColor, Matrix, GradientType, BlendModes, Transformation });
    const nodes = [at(100, 600), at(900, 600), at(900, 0)];
    // Switch radial -> sweep without moving points
    const sweepRes = JSON.parse(host.replaceOutlines({ unitsPerEm: 1000, descender: -200, glyphs: [{ glyphName: "A", contours: [{ closed: true, gradient: { ...grad, type: "sweep" }, nodes }] }] }));
    assert.equal(sweepRes.result.replaced, 1);
    assert.equal(doc.layers[0].pageItems[0].note, "sweep");
    const pulledSweep = JSON.parse(host.pullArtboards({ unitsPerEm: 1000, descender: -200 })).result.artboards[0].drawing.paths[0];
    assert.equal(pulledSweep.gradient.type, "sweep");

    // Switch sweep -> radial without moving points
    const radialRes = JSON.parse(host.replaceOutlines({ unitsPerEm: 1000, descender: -200, glyphs: [{ glyphName: "A", contours: [{ closed: true, gradient: { ...grad, type: "radial" }, nodes }] }] }));
    assert.equal(radialRes.result.replaced, 1);
    assert.equal(doc.layers[0].pageItems[0].note, "");
    const pulledRadial = JSON.parse(host.pullArtboards({ unitsPerEm: 1000, descender: -200 })).result.artboards[0].drawing.paths[0];
    assert.equal(pulledRadial.gradient.type, "radial");

    // Change fill, blend, and closed without moving points
    const fillRes = JSON.parse(host.replaceOutlines({ unitsPerEm: 1000, descender: -200, glyphs: [{ glyphName: "A", contours: [{ closed: true, fill: "#ff0000", nodes }] }] }));
    assert.equal(fillRes.result.replaced, 1);
    assert.equal(JSON.parse(host.pullArtboards({ unitsPerEm: 1000, descender: -200 })).result.artboards[0].drawing.paths[0].fill, "#ff0000");

    const blendRes = JSON.parse(host.replaceOutlines({ unitsPerEm: 1000, descender: -200, glyphs: [{ glyphName: "A", contours: [{ closed: true, fill: "#ff0000", blend: "multiply", nodes }] }] }));
    assert.equal(blendRes.result.replaced, 1);
    assert.equal(JSON.parse(host.pullArtboards({ unitsPerEm: 1000, descender: -200 })).result.artboards[0].drawing.paths[0].blend, "multiply");

    const openRes = JSON.parse(host.replaceOutlines({ unitsPerEm: 1000, descender: -200, glyphs: [{ glyphName: "A", contours: [{ closed: false, fill: "#ff0000", blend: "multiply", nodes }] }] }));
    assert.equal(openRes.result.replaced, 1);
    assert.equal(JSON.parse(host.pullArtboards({ unitsPerEm: 1000, descender: -200 })).result.artboards[0].drawing.paths[0].closed, false);
  });

  it("caps pullArtboards batches by budgetChars and guarantees forward progress", () => {
    const shapes = [0, 200, 400].map((left) =>
      pathItem([[left + 10, -20], [left + 80, -20], [left + 80, -80], [left + 10, -80]], { filled: false })
    );
    const layer = { name: "Master_Regular", visible: true, locked: false, pageItems: shapes };
    const document = {
      name: "CJK.ai",
      artboards: [
        { name: "中", artboardRect: [0, 0, 100, -100] },
        { name: "文", artboardRect: [200, 0, 300, -100] },
        { name: "一", artboardRect: [400, 0, 500, -100] },
      ],
      layers: [layer],
      pathItems: shapes,
    };
    const host = hostWith(document);
    const known = {};
    const collected = [];
    let isMore = false;
    let rounds = 0;
    for (;;) {
      rounds++;
      const res = JSON.parse(host.pullArtboards({ unitsPerEm: 1000, descender: -200, budgetChars: 1, known, isMore })).result;
      const fresh = res.artboards.filter((a) => "drawing" in a);
      assert.equal(fresh.length, 1, "expected exactly one artboard per batch when budgetChars=1");
      collected.push(fresh[0].glyphName);
      known[fresh[0].glyphName] = fresh[0].key;
      if (res.pending === 0) break;
      isMore = true;
      assert.ok(rounds < 5, "too many rounds");
    }
    assert.deepEqual(collected, ["中", "文", "一"]);
    assert.equal(rounds, 3);
  });
});
