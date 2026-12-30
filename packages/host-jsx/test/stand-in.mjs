/** Illustrator as far as the host script needs it to draw letters: paths, layers, artboards, the canvas and Edit > Undo. */
import vm from "node:vm";

const CANVAS = 16383;
const HANDLES = ["anchor", "leftDirection", "rightDirection"];

class Item {
  constructor(typename, layer, parent, ids) {
    Object.assign(this, { typename, layer, parent, guides: false, hidden: false, clipping: false, note: "", name: "" });
    if (ids) this.uuid = `u${ids.next++}`;
  }
  get geometricBounds() {
    const all = this.anchors();
    const [xs, ys] = [all.map(([x]) => x), all.map(([, y]) => y)];
    return [Math.min(...xs), Math.max(...ys), Math.max(...xs), Math.min(...ys)];
  }
  translate(dx, dy) {
    this.change(([x, y]) => [x + dx, y + dy]);
  }
  remove() {
    if (this.layer && (this.layer.locked || !this.layer.visible)) throw new Error("Target layer cannot be modified");
    const list = this.parent.list;
    list.splice(list.indexOf(this), 1);
  }
}

class PathItem extends Item {
  pathPoints = Object.assign([], { add() { this.push({}); return this.at(-1); } });
  filled = true;
  stroked = false;
  get length() {
    return this.pathPoints.reduce((sum, { anchor: [x, y], leftDirection: [lx, ly] }) => sum + Math.abs(x) + Math.abs(y) + Math.abs(lx) / 3 + Math.abs(ly) / 7, 0);
  }
  get area() {
    return this.pathPoints.reduce((sum, { rightDirection: [x, y] }) => sum + x * 2 - y, 0);
  }
  anchors() {
    return this.pathPoints.map(({ anchor }) => anchor);
  }
  change(move) {
    for (const point of this.pathPoints) for (const key of HANDLES) point[key] = move(point[key]);
  }
  setEntirePath(anchors) {
    this.pathPoints.splice(0, Infinity, ...anchors.map((at) => ({ anchor: at, leftDirection: at, rightDirection: at, pointType: "corner" })));
  }
}

class CompoundPathItem extends Item {
  list = [];
  constructor(layer, parent, ids) {
    super("CompoundPathItem", layer, parent, ids);
    // The newest is in front of the others
    this.pathItems = Object.assign(this.list, { add: () => (this.list.unshift(new PathItem("PathItem", layer, this, ids)), this.list[0]) });
  }
  anchors() {
    return this.list.flatMap((path) => path.anchors());
  }
  change(move) {
    for (const path of this.list) path.change(move);
  }
}

class GroupItem extends Item {
  list = [];
  pageItems = this.list;
  constructor(layer, parent, ids) {
    super("GroupItem", layer, parent, ids);
    const added = (item) => (this.list.unshift(item), item);
    this.pathItems = { add: () => added(new PathItem("PathItem", layer, this, ids)) };
    this.compoundPathItems = { add: () => added(new CompoundPathItem(layer, this, ids)) };
  }
  anchors() {
    return this.list.flatMap((item) => item.anchors());
  }
  change(move) {
    for (const item of this.list) item.change(move);
  }
}

/** Text with letters 0.62 of its size wide and 0.7 high, some of which go below the baseline. Its outlines are a box. */
class TextFrame extends Item {
  anchor = [100, 100];
  contents = "";
  textRange = { characterAttributes: { size: 12 } };
  constructor(layer, ids) {
    super("TextFrame", layer, layer, ids);
    this.pathPoints = [];
  }
  anchors() {
    return [this.anchor];
  }
  createOutline() {
    const { size } = this.textRange.characterAttributes;
    const [[x, y], width] = [this.anchor, [...this.contents].length * size * 0.62];
    const [top, bottom] = [y + size * 0.7, /[pqgy]/.test(this.contents) ? y - size * 0.2 : y];
    this.remove();
    const outlines = new GroupItem(this.layer, this.layer, this.uuid ? { next: 900000 } : null);
    outlines.contents = this.contents;
    outlines.resize = (across, up) => {
      const [left, high, right, low] = outlines.geometricBounds;
      const middle = [(left + right) / 2, (high + low) / 2];
      outlines.change(([px, py]) => [middle[0] + ((px - middle[0]) * across) / 100, middle[1] + ((py - middle[1]) * up) / 100]);
    };
    outlines.pathItems.add().setEntirePath([[x, bottom], [x + width, bottom], [x + width, top], [x, top]]);
    this.layer.list.unshift(outlines);
    return outlines;
  }
}

/** What a script gets of `document` when every question to Illustrator takes `callMs` on `clock`. A place or a box comes in one answer. */
function slowed(object, clock, callMs) {
  const known = new WeakMap();
  const own = new WeakMap();
  const inside = (value) => own.get(value) ?? value;
  const outside = (value) => {
    if (value === null || typeof value !== "object" || (Array.isArray(value) && typeof value[0] === "number")) return value;
    if (!known.has(value)) {
      const proxy = new Proxy(value, {
        get(target, key) {
          clock.now += callMs;
          const found = target[key];
          return typeof found === "function" ? (...args) => outside(found.apply(target, args.map(inside))) : outside(found);
        },
        set(target, key, next) {
          clock.now += callMs;
          target[key] = inside(next);
          return true;
        },
      });
      known.set(value, proxy);
      own.set(proxy, value);
    }
    return known.get(value);
  };
  return outside(object);
}

/**
 * `hasIds`: paths have a uuid, as in Illustrator 2020 and later. With `callMs`
 * a script finds that every question to Illustrator takes so long, `clock.now`
 * goes on by it, and nothing can be undone.
 */
export function illustrator(source, { hasIds = true, callMs = 0 } = {}) {
  const ids = hasIds ? { next: 1 } : null;
  const documentOf = (name, xmp) => {
    const layers = [];
    const newLayer = (name) => {
      const layer = { name, visible: true, locked: false, printable: true, zOrders: 0, list: [], zOrder() { layer.zOrders++; }, remove: () => layers.splice(layers.indexOf(layer), 1) };
      const added = (item) => {
        if (layer.locked || !layer.visible) throw new Error("Target layer cannot be modified");
        layer.list.unshift(item);
        return item;
      };
      layer.pageItems = layer.list;
      Object.defineProperty(layer, "pathItems", { get: () => Object.assign(layer.list.filter(({ typename }) => typename === "PathItem"), { add: () => added(new PathItem("PathItem", layer, layer, ids)) }) });
      layer.compoundPathItems = { add: () => added(new CompoundPathItem(layer, layer, ids)) };
      layer.groupItems = { add: () => added(new GroupItem(layer, layer, ids)) };
      layer.textFrames = { add: () => added(new TextFrame(layer, ids)) };
      return layer;
    };
    const canvas = [-CANVAS / 2, CANVAS / 2, CANVAS / 2, -CANVAS / 2];
    const artboards = [];
    const newArtboard = (rect, name = "") => {
      let own;
      const board = {
        name,
        get artboardRect() { return [...own]; },
        set artboardRect(value) {
          if (value[0] < canvas[0] || value[1] > canvas[1] || value[2] > canvas[2] || value[3] < canvas[3]) throw new Error("an Illustrator error occurred: 1346458189 ('PARM')");
          own = [...value];
        },
        remove: () => artboards.splice(artboards.indexOf(board), 1),
      };
      board.artboardRect = rect;
      return board;
    };
    Object.assign(artboards, { add: (rect) => (artboards.push(newArtboard(rect)), artboards.at(-1)), getActiveArtboardIndex: () => 0, setActiveArtboardIndex() {} });
    artboards.push(newArtboard([0, 0, 119, -180], "Artboard 1"));
    layers.push(newLayer("Layer 1"));
    layers.add = () => (layers.unshift(newLayer("")), layers[0]);
    const document = {
        name, XMPString: xmp, artboards, layers, views: [], selection: null,
        activate: () => (app.activeDocument = document),
        close() {
          app.documents.splice(app.documents.indexOf(document), 1);
          if (app.activeDocument === document) app.activeDocument = app.documents.at(-1) ?? null;
        },
      };
    Object.defineProperty(document, "pageItems", { get: () => layers.flatMap(({ list }) => list) });
    document.pathItems = [];
    return document;
  };
  const app = { version: "30.0", documents: [], activeDocument: null, executeMenuCommand() {}, redraw() {} };
  const open = (name, xmp = "") => {
    app.documents.push(documentOf(name, xmp));
    app.activeDocument = app.documents.at(-1);
    return app.activeDocument;
  };
  let opened = 0;
  app.documents.addDocument = (_kind, { title }) => open(`${title}-${++opened}`, `<xmpMM:DocumentID>new-${opened}</xmpMM:DocumentID>`);
  open("Font.ai");
  const clock = { now: 0 };
  /** What windows have said, and the answers to the next questions; "yes" when there is none. */
  const dialogs = { shown: [], answers: [] };
  const context = {
    alert: (text, title) => void dialogs.shown.push(`${title}\n\n${text}`),
    confirm: (text) => (dialogs.shown.push(text), dialogs.answers.shift() ?? true),
    app: callMs > 0 ? slowed(app, clock, callMs) : app,
    ...(callMs > 0 && { Date: class { getTime() { return clock.now; } } }),
    PointType: { SMOOTH: "smooth", CORNER: "corner" },
    RGBColor: class {}, GrayColor: class {}, CMYKColor: class {}, GradientColor: class {}, NoColor: class {},
    DocumentColorSpace: { RGB: "rgb" }, DocumentPreset: class {}, RulerUnits: {}, UserInteractionLevel: {}, ZOrderMethod: {}, ElementPlacement: {},
  };
  vm.runInNewContext(`JSON = undefined;${source}`, context);

  /** Everything that Edit > Undo brings back in the document in front. */
  const snapshot = ({ artboards, layers } = app.activeDocument) => ({
    boards: artboards.map((board) => [board, board.artboardRect, board.name]),
    layers: layers.map((layer) => [layer, layer.visible, layer.locked, layer.list.map(stateOf)]),
  });
  const stateOf = (item) => [item, item.note, item.list ? item.list.map(stateOf) : item.pathPoints.map((point) => ({ ...point }))];
  const restore = (state) => {
    const { artboards, layers } = app.activeDocument;
    artboards.splice(0, Infinity, ...state.boards.map(([board, rect, name]) => ((board.artboardRect = rect), (board.name = name), board)));
    layers.splice(0, Infinity, ...state.layers.map(([layer, visible, locked, items]) => (Object.assign(layer, { visible, locked }), layer.list.splice(0, Infinity, ...items.map(restoreItem)), layer)));
  };
  const restoreItem = ([item, note, content]) => {
    item.note = note;
    if (item.list) item.list.splice(0, Infinity, ...content.map(restoreItem));
    else item.pathPoints.splice(0, Infinity, ...content.map((point) => ({ ...point })));
    return item;
  };
  const histories = new WeakMap();
  /** Every document has a history of its own. */
  const history = () => {
    const own = app.activeDocument;
    if (!histories.has(own)) histories.set(own, { past: [], future: [] });
    return histories.get(own);
  };
  /** One step of the history: what a script or the user does at once. */
  const step = (action) => {
    const before = snapshot();
    const result = action();
    const { past, future } = history();
    past.push(before);
    future.length = 0;
    return result;
  };
  return {
    app,
    /** The document in front. */
    get document() { return app.activeDocument; },
    clock,
    dialogs,
    layer: (name) => app.activeDocument.layers.find((layer) => layer.name === name),
    /** What the script answers, as it is, and nothing for the history. */
    answer: (name, opts) => context.DuctusHost[name](opts),
    call(name, opts) {
      if (callMs > 0) {
        const answer = JSON.parse(context.DuctusHost[name](opts));
        if (!answer.ok) throw new Error(`${name}: ${answer.error}`);
        return answer.result;
      }
      const before = JSON.stringify(plain(snapshot()));
      const state = snapshot();
      const { past, future } = history();
      const own = app.activeDocument;
      const answer = JSON.parse(context.DuctusHost[name](opts));
      if (!answer.ok) throw new Error(`${name}: ${answer.error}`);
      if (own === app.activeDocument && JSON.stringify(plain(snapshot())) !== before) (past.push(state), (future.length = 0));
      return answer.result;
    },
    edit: step,
    undo() { const { past, future } = history(); future.push(snapshot()); restore(past.pop()); },
    redo() { const { past, future } = history(); past.push(snapshot()); restore(future.pop()); },
  };
}

/** A snapshot without the objects themselves. */
const plain = ({ boards, layers }) => {
  const item = ([, note, content]) => [note, content.map((part) => (Array.isArray(part) ? item(part) : part))];
  return [boards.map(([, ...rest]) => rest), layers.map(([, visible, locked, items]) => [visible, locked, items.map(item)])];
};
