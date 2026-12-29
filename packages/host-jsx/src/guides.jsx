/** Metric guides, and the frame of a glyph that they tell. */

// An artboard shows a whole glyph, with whatever stands out of its metrics: the
// tail of a comma, an accent on a capital, a mark that has no width. So its size
// is not that of the glyph. What the glyph measures is on its baseline guide,
// which reaches from edge to edge of the artboard: how high an em is, how far
// the origin is from the left edge, and how wide the glyph is, all in points, as
// "em=180;x=12;w=45". A guide without x and w has the artboard as the box of the
// glyph, and one without em, from before, an artboard that is one em high.
var METRIC_GUIDES = { baseline: true, xheight: true, capheight: true, ascender: true, descender: true, origin: true, advance: true };

/** Between artwork that stands out and the edge of the artboard. */
var MARGIN = 6;

/** Illustrator has no narrower artboards. */
var NARROWEST = 8;

// The guides, as they were read first in this call: the user may undo or move
// things between two calls. `layGuides` keeps the list up to date.
function metricGuides(doc) {
  if (guidesSeen && guidesSeen.doc === doc) return guidesSeen.list;
  var list = takeLookedGuides(doc);
  if (!list) {
    var walk = guideWalkOf(doc);
    walkGuides(walk, function () { return true; });
    list = walk.list;
  }
  guidesSeen = { doc: doc, list: list, byBoard: null };
  return list;
}

/** Whether a list of Illustrator may have an item with one of these names. It finds that out by itself much faster than a script. */
function mayHaveNamed(items, names) {
  if (typeof items.getByName !== "function") return true;
  for (var i = 0; i < names.length; i++) {
    try {
      if (items.getByName(names[i])) return true;
    } catch (_none) {}
  }
  return false;
}

/** The guides of a document one after the other, for walkGuides(). */
function guideWalkOf(doc) {
  var layer = findLayerByName(doc, "Ductus_Metrics");
  var own = layer && layer.pathItems;
  var count = own ? own.length : 0;
  // Documents from elsewhere may have guides on other layers
  if (count > 0) return { items: own, isOwnLayer: true, count: count, next: 0, list: [] };
  var all = doc.pathItems || [];
  return { items: all, isOwnLayer: false, count: mayHaveNamed(all, ["baseline", "Baseline"]) ? all.length : 0, next: 0, list: [] };
}

/** Goes on through the guides as long as it `hasTime`. True after the last one. */
function walkGuides(walk, hasTime) {
  for (; walk.next < walk.count; walk.next++) {
    if (!hasTime()) return false;
    var item = walk.items[walk.next];
    var name = String(item.name || "").toLowerCase();
    if (!METRIC_GUIDES[name] || (!walk.isOwnLayer && !item.guides)) continue;
    var guide = { item: item, name: name };
    if (name === "baseline") {
      measureGuide(guide);
      var note = String(item.note || "");
      var em = /em=([\d.]+)/.exec(note);
      var box = /x=(-?[\d.]+);w=([\d.]+)/.exec(note);
      if (em) guide.em = Number(em[1]);
      if (box) guide.box = { x: Number(box[1]), w: Number(box[2]) };
    }
    walk.list.push(guide);
  }
  return true;
}

/** Reading bounds is slow, and most calls need those of the baselines only. */
function measureGuide(guide) {
  if (!guide.bounds) {
    guide.bounds = guide.item.geometricBounds;
    guide.y = guide.bounds[1];
  }
  return guide.bounds;
}

function forgetGuides() {
  guidesSeen = null;
  if (looked) looked.guides = null;
}

function baselineOn(rect, guides) {
  for (var i = 0; i < guides.length; i++) {
    if (guides[i].name === "baseline" && rectsIntersect(guides[i].bounds, rect)) return guides[i];
  }
  return null;
}

// Where the glyph is on its artboard: its origin, its width, and how many points
// a unit has. An edge that the user moved takes its side of the glyph along.
function frameOn(rect, guide, unitsPerEm, descender) {
  var em = guide && guide.em ? guide.em : Math.abs(rect[1] - rect[3]);
  var scale = em / (unitsPerEm || 1000);
  var x = rect[0];
  var width = Math.abs(rect[2] - rect[0]);
  if (guide && guide.box) {
    x = rect[0] + guide.box.x;
    width = Math.max(0, guide.bounds[0] + guide.box.x + guide.box.w + rect[2] - guide.bounds[2] - x);
  }
  return {
    x: x,
    y: guide ? guide.y : rect[3] - (descender === undefined ? -200 : descender) * scale,
    width: width,
    scale: scale,
    em: em,
    isBoxed: Boolean(guide && guide.box),
    hasGuide: Boolean(guide)
  };
}

function glyphFrame(doc, rect, unitsPerEm, descender) {
  return frameOn(rect, baselineOn(rect, metricGuides(doc)), unitsPerEm, descender);
}

/** The frames of all artboards, in their order. */
function allFrames(doc, rects, unitsPerEm, descender) {
  var guides = metricGuides(doc);
  var lines = [];
  var bounds = [];
  for (var i = 0; i < guides.length; i++) {
    if (guides[i].name !== "baseline") continue;
    lines.push(guides[i]);
    bounds.push(guides[i].bounds);
  }
  var owners = guideOwners(bounds, rects);
  var byBoard = {};
  for (var g = 0; g < owners.length; g++) if (owners[g] >= 0) byBoard[owners[g]] = lines[g];
  var frames = [];
  for (var r = 0; r < rects.length; r++) frames.push(frameOn(rects[r], byBoard[r], unitsPerEm, descender));
  return frames;
}

/** `rect`, larger where the box of the glyph or its artwork stands out. `art` may be null. */
function rectAround(rect, frame, art) {
  var left = frame.x;
  var right = frame.x + frame.width;
  var top = rect[1];
  var bottom = rect[3];
  if (art) {
    if (art[0] < left - 0.01) left = art[0] - MARGIN;
    if (art[2] > right + 0.01) right = art[2] + MARGIN;
    if (art[1] > top - 1) top = art[1] + MARGIN;
    if (art[3] < bottom + 1) bottom = art[3] - MARGIN;
  }
  if (right - left < NARROWEST) right = left + NARROWEST;
  return [left, top, right, bottom];
}

/** Metric heights as points above the baseline. */
function guideHeights(metrics, scale) {
  return {
    descender: (metrics.descender || -200) * scale,
    baseline: 0,
    xHeight: (metrics.xHeight || 520) * scale,
    capHeight: (metrics.capHeight || 720) * scale,
    ascender: (metrics.ascender || 800) * scale
  };
}

function placeGuide(layer, own, known, name, x0, y0, x1, y1) {
  var guide = known;
  if (!guide) {
    guide = { item: layer.pathItems.add(), name: name.toLowerCase() };
    guide.item.name = name;
    own.push(guide);
    if (guidesSeen) guidesSeen.list.push(guide);
  }
  guide.item.setEntirePath([[x0, y0], [x1, y1]]);
  guide.item.guides = true;
  guide.bounds = [x0, y1 > y0 ? y1 : y0, x1, y1 > y0 ? y0 : y1];
  guide.y = guide.bounds[1];
  return guide;
}

function dropGuide(own, guide) {
  guide.item.remove();
  var lists = guidesSeen ? [own, guidesSeen.list] : [own];
  for (var l = 0; l < lists.length; l++) {
    for (var i = lists[l].length - 1; i >= 0; i--) if (lists[l][i] === guide) lists[l].splice(i, 1);
  }
}

// Earlier versions laid all guides of a glyph on its baseline
function areStacked(byBoard) {
  for (var i in byBoard) {
    if (!byBoard.hasOwnProperty(i)) continue;
    var ys = {};
    for (var k = 0; k < byBoard[i].length; k++) {
      measureGuide(byBoard[i][k]);
      ys[byBoard[i][k].name] = byBoard[i][k].y;
    }
    if (ys.baseline !== undefined && ys.xheight !== undefined) return Math.abs(ys.baseline - ys.xheight) < 0.01;
  }
  return false;
}

// Puts the guides of an artboard in place, which are `own`; those that are
// missing are added. `heights` is left out when the metrics stay.
function layGuides(layer, own, rect, frame, heights) {
  var byName = {};
  for (var i = 0; i < own.length; i++) byName[own[i].name] = own[i];
  var right = frame.x + frame.width;
  var isBoxed = Math.abs(frame.x - rect[0]) > 0.05 || Math.abs(right - rect[2]) > 0.05;
  var names = ["descender", "baseline", "xHeight", "capHeight", "ascender"];
  for (var n = 0; n < names.length; n++) {
    var known = byName[names[n].toLowerCase()];
    // Without its baseline guide the artboard would not say where the glyph is
    if (!known && !heights && names[n] !== "baseline") continue;
    var y = heights ? frame.y + heights[names[n]] : (names[n] === "baseline" ? frame.y : measureGuide(known) && known.y);
    var guide = placeGuide(layer, own, known, names[n], rect[0], y, rect[2], y);
    if (names[n] === "baseline") {
      guide.em = frame.em;
      guide.box = isBoxed ? { x: Math.round((frame.x - rect[0]) * 1000) / 1000, w: Math.round(frame.width * 1000) / 1000 } : undefined;
      guide.item.note = "em=" + frame.em + (guide.box ? ";x=" + guide.box.x + ";w=" + guide.box.w : "");
    }
  }
  // The sides of the glyph, where they are not those of the artboard
  var sides = { origin: frame.x, advance: right };
  for (var side in sides) {
    if (!sides.hasOwnProperty(side)) continue;
    var line = byName[side];
    if (isBoxed) placeGuide(layer, own, line, side, sides[side], rect[1], sides[side], rect[3]);
    else if (line) dropGuide(own, line);
  }
}

// The artboard of each guide, as an index or -1: of those that it touches the one
// from side to side or from top to bottom of which it reaches. Artboards may lie
// on each other when the canvas is full.
function guideOwners(boundsList, rects) {
  var shelves = shelvesOf(rects);
  var owners = [];
  for (var i = 0; i < boundsList.length; i++) {
    var b = boundsList[i];
    var owner = -1;
    var least = 1e9;
    for (var s = 0; s < shelves.length; s++) {
      if (b[3] > shelves[s].top + 1 || b[1] < shelves[s].bottom - 1) continue;
      for (var k = 0; k < shelves[s].indexes.length; k++) {
        var rect = rects[shelves[s].indexes[k]];
        if (b[0] > rect[2] + 1 || b[2] < rect[0] - 1 || b[3] > rect[1] + 1 || b[1] < rect[3] - 1) continue;
        var across = Math.abs(b[0] - rect[0]) + Math.abs(b[2] - rect[2]);
        var down = Math.abs(b[1] - rect[1]) + Math.abs(b[3] - rect[3]);
        if (Math.min(across, down) >= least) continue;
        least = Math.min(across, down);
        owner = shelves[s].indexes[k];
      }
    }
    owners.push(owner);
  }
  return owners;
}

function namedGuide(guides, name) {
  for (var i = 0; i < guides.length; i++) if (guides[i].name === name) return guides[i];
  return null;
}

/** The guides of each artboard, by its index. */
function guidesByBoard(doc, rects) {
  var guides = metricGuides(doc);
  if (guidesSeen.byBoard) return guidesSeen.byBoard;
  var bounds = [];
  for (var i = 0; i < guides.length; i++) bounds.push(measureGuide(guides[i]));
  var owners = guideOwners(bounds, rects);
  var byBoard = (guidesSeen.byBoard = {});
  for (var g = 0; g < owners.length; g++) {
    if (owners[g] < 0) continue;
    if (!byBoard[owners[g]]) byBoard[owners[g]] = [];
    byBoard[owners[g]].push(guides[g]);
  }
  return byBoard;
}

function withGuideLayer(doc, action) {
  var layer = getOrCreateLayer(doc, "Ductus_Metrics");
  var wasLocked = layer.locked;
  var wasVisible = layer.visible;
  layer.visible = true;
  layer.locked = false;
  try {
    return action(layer);
  } finally {
    layer.locked = wasLocked;
    layer.visible = wasVisible;
  }
}

expose({
  // New vertical metrics, on every artboard
  syncGuides: function (metrics) {
    try {
      var doc = fontDocument();
      if (!doc) return fail("No active Illustrator document.");
      if (metrics.onlyStacked && !areStacked(guidesByBoard(doc, boardRects(doc)))) return ok({});
      var art = settledArtwork(doc, metrics.unitsPerEm, metrics.descender);
      var rects = art.rects;
      var frames = art.frames;
      var guides = guidesByBoard(doc, rects);
      var heights = {};
      var isTaller = false;
      withGuideLayer(doc, function (layer) {
        for (var i = 0; i < rects.length; i++) {
          if (!isGlyphBoard(doc.artboards[i])) continue;
          var frame = frames[i];
          heights = guideHeights(metrics, frame.scale);
          var rect = [rects[i][0], Math.max(rects[i][1], frame.y + heights.ascender), rects[i][2], Math.min(rects[i][3], frame.y + heights.descender)];
          if (!isSameRect(rect, rects[i])) {
            doc.artboards[i].artboardRect = rect;
            isTaller = true;
          }
          layGuides(layer, guides[i] || (guides[i] = []), rect, frame, heights);
          rects[i] = rect;
        }
      });
      if (isTaller) {
        reflowArtboards(doc, GAP, art);
        keepArtwork(art);
      }
      return ok(heights);
    } catch (e) {
      return fail(e);
    }
  }
});
