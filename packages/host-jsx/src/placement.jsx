/** Places for new artboards: rows up to the right edge of the canvas. */

// Illustrator's canvas is a square of 16383 points. Artboards keep a little away
// from its edge, and new rows end earlier, so that letters can become wider
// without leaving their row.
var CANVAS = 16383;

var EDGE = 24;

var GAP_X = 24;

var GAP_Y = 36;

/** Of an em, at the end of a row. */
var ROW_SLACK = 0.5;

/** Illustrator has no more in a document, since 2018. */
var MOST_ARTBOARDS = 1000;

var TOO_MANY = "This document has " + MOST_ARTBOARDS + " artboards, the most that Illustrator allows. Delete some, or open the font in a new document";

var NO_ROOM = "There is no room for another artboard on the canvas of this document";

// How far to the right and down artboards can go. Where the canvas lies depends
// on where the first artboard of the document was made, and no property tells;
// an artboard outside of it is refused, so one is tried at several places and
// taken away again. Once for each document.
function canvasOf(doc, rects) {
  if (measuresInUse.canvas) return measuresInUse.canvas;
  var box = unionOf(rects);
  // No further than this, wherever it lies
  var canvas = { left: box[2] - CANVAS, top: box[3] + CANVAS, right: box[0] + CANVAS, bottom: box[1] - CANVAS };
  var probe = null;
  function isInside(rect) {
    try {
      probe.artboardRect = rect;
      return isSameRect(probe.artboardRect, rect);
    } catch (_outside) {
      return false;
    }
  }
  // The last whole point between one that is inside and one that may not be
  function edgeBetween(inside, outside, rectAt) {
    if (isInside(rectAt(outside))) return outside;
    while (Math.abs(outside - inside) > 1) {
      var middle = Math.round((inside + outside) / 2);
      if (isInside(rectAt(middle))) inside = middle;
      else outside = middle;
    }
    return inside;
  }
  var active = doc.artboards.getActiveArtboardIndex();
  try {
    probe = doc.artboards.add([box[0], box[1], box[0] + 10, box[1] - 10]);
    var probeName = String(probe.name || "").replace(/^\s+|\s+$/g, "");
    var prefixMatch = /^(.+?)\s+\d+$/.exec(probeName);
    if (prefixMatch) measuresInUse.defaultBoardPrefix = prefixMatch[1] + " ";
    canvas.right = edgeBetween(Math.floor(box[2]), Math.ceil(canvas.right), function (x) { return [x - 10, box[1], x, box[1] - 10]; });
    canvas.bottom = edgeBetween(Math.ceil(box[3]), Math.floor(canvas.bottom), function (y) { return [box[0], y + 10, box[0] + 10, y]; });
    canvas.left = canvas.right - CANVAS;
    canvas.top = canvas.bottom + CANVAS;
  } catch (_full) {
    // A document that takes no artboard needs no canvas either
  }
  if (probe) {
    probe.remove();
    doc.artboards.setActiveArtboardIndex(active);
  }
  measuresInUse.canvas = canvas;
  return canvas;
}

/** The first of `rects` that would be closer to `rect` than artboards may be, or null. */
function neighborIn(rect, rects, skipped) {
  for (var i = 0; i < rects.length; i++) {
    var own = rects[i];
    if (i === skipped || !own) continue;
    // Most stand in the rows above, so that is asked first
    if (own[3] < rect[1] + 0.5 && own[1] > rect[3] - 0.5 && own[0] < rect[2] + GAP_X - 0.5 && own[2] > rect[0] - GAP_X + 0.5) return own;
  }
  return null;
}

// Where on a baseline an artboard finds room from `x` on: past those that stand
// there already. Null when that is beyond `right`.
function roomInRow(x, baseline, size, right, rects, skipped) {
  while (x + size.width <= right) {
    var other = neighborIn([x, baseline + size.above, x + size.width, baseline - size.below], rects, skipped);
    if (!other) return x;
    x = other[2] + GAP_X;
  }
  return null;
}

// The place of a new artboard, `size` being its width and its height above and
// below the baseline: after `last` up to the right edge of the canvas, then
// from the left on the row below, and so on. Below the last row the canvas may
// end, and then any room is taken that is left, from the top. Null for none.
function placeFor(size, last, rects, canvas, slack, skipped) {
  var right = canvas.right - EDGE;
  var rowRight = right - slack;
  var x = roomInRow(last.rect[2] + GAP_X, last.y, size, rowRight, rects, skipped);
  if (x !== null) return { x: x, y: last.y, isNewRow: false };
  var rowLeft = rects[0] ? rects[0][0] : last.rect[0];
  // One that is wider than a row goes to its edge
  var limit = Math.max(rowRight, Math.min(right, rowLeft + size.width));
  var baseline = last.rowBottom - GAP_Y - size.above;
  while (baseline - size.below >= canvas.bottom + EDGE) {
    x = roomInRow(rowLeft, baseline, size, limit, rects, skipped);
    if (x !== null) return { x: x, y: baseline, isNewRow: true };
    baseline -= GAP_Y + size.above + size.below;
  }
  var tops = [canvas.top - EDGE];
  for (var i = 0; i < rects.length; i++) if (rects[i] && i !== skipped) tops.push(rects[i][3] - GAP_Y);
  tops.sort(function (a, b) {
    return b - a;
  });
  for (var t = 0; t < tops.length; t++) {
    if (t > 0 && Math.abs(tops[t] - tops[t - 1]) < 1) continue;
    baseline = tops[t] - size.above;
    if (baseline - size.below < canvas.bottom + EDGE) break;
    x = roomInRow(canvas.left + EDGE, baseline, size, right, rects, skipped);
    if (x !== null) return { x: x, y: baseline, isNewRow: true };
  }
  return null;
}

/** The bottom of the row that `rect` stands in. */
function rowBottomOf(rect, rects) {
  var bottom = rect[3];
  for (var i = 0; i < rects.length; i++) if (rects[i] && rects[i][3] < rect[1] && rects[i][1] > rect[3]) bottom = Math.min(bottom, rects[i][3]);
  return bottom;
}

// The last artboard, its row, and all rectangles. They are read once, and again
// only when somebody else has added, moved or deleted one.
function lastBoard(doc, fallbackBelow) {
  var known = measuresInUse.last;
  var count = doc.artboards.length;
  var rect = doc.artboards[count - 1].artboardRect;
  if (known && known.count === count && isSameRect(known.rect, rect)) return known;
  var rects = boardRects(doc);
  var line = baselineOn(rect, metricGuides(doc));
  known = { count: count, rect: rects[count - 1], y: line ? line.y : rect[3] + fallbackBelow, rowBottom: rowBottomOf(rect, rects), rects: rects };
  measuresInUse.last = known;
  return known;
}

// A new artboard for a glyph after the last one, with its metric guides. Rows
// start at the top left of the canvas and go on to its right edge. `room` says
// what the artwork needs, in units: above and below the baseline for the whole
// font, and from the origin to the left and right for this glyph. With `chart` it
// goes to its own place there, see chart.jsx.
function addGlyphArtboard(doc, glyphName, metrics, advanceWidth, em, room, chart) {
  var upm = metrics.unitsPerEm || 1000;
  var descender = metrics.descender || -200;
  // Accents on capitals stand about a quarter of an em above them
  var highest = Math.max(metrics.ascender || 800, (metrics.capHeight || 720) + upm * 0.25, room ? Math.max(room.above, room.top) : 0);
  var lowest = Math.max(-descender, room ? Math.max(room.below, room.bottom) : 0);
  // A sign as long as a line would not fit on the canvas: it gets a smaller em
  var widest = Math.max(advanceWidth, room ? room.right : 0) - Math.min(0, room ? room.left : 0);
  var most = CANVAS - 500;
  em = Math.min(em, (most * upm) / Math.max(1, widest), (most * upm) / Math.max(1, highest + lowest));
  var scale = em / upm;
  var above = highest * scale;
  var below = lowest * scale;
  var width = Math.max(0, advanceWidth) * scale;
  // Relative to the origin of the glyph
  var left = room && room.left < 0 ? room.left * scale - MARGIN : 0;
  var right = room && room.right * scale > width + 0.01 ? room.right * scale + MARGIN : width;
  if (right - left < NARROWEST) right = left + NARROWEST;

  var ab;
  var rect;
  var index = 0;
  var known;
  function isEmptyDefaultBoard() {
    var first = doc.artboards[0];
    var name = boardName(first);
    if (!isDefaultBoardName(name) && !/\s1$/.test(name)) return false;
    var guides = guidesByBoard(doc, boardRects(doc))[0];
    return !guides || guides.length === 0;
  }
  if (doc.artboards.length === 1 && doc.pageItems.length === 0 && isEmptyDefaultBoard()) {
    ab = doc.artboards[0];
    // How far out the canvas goes depends on the document, so try from the corner inwards
    var corners = [-7950, -7800, -7400, -6800, -5600, -3600, 0];
    var seat = chart && chart.seats["_" + glyphName];
    var over = seat ? seat.column * CHART_COLUMN + left : 0;
    var down = 0;
    if (chart) down = (seat ? seat.row : chart.rows) * CHART_ROW;
    for (var c = 0; c < corners.length; c++) {
      rect = [corners[c], -corners[c], corners[c] + right - left, -corners[c] - above - below];
      try {
        ab.artboardRect = rect;
        // The corner is where the first letter of the chart goes, whichever comes first
        if (over !== 0 || down > 0) ab.artboardRect = [rect[0] + over, rect[1] - down, rect[2] + over, rect[3] - down];
        break;
      } catch (_boundsErr) {}
    }
    rect = ab.artboardRect;
    known = { rowBottom: rect[3], rects: [] };
  } else {
    if (doc.artboards.length >= MOST_ARTBOARDS) throw new Error(TOO_MANY);
    var size = { width: right - left, above: above, below: below };
    var place = chart ? placeInChart(doc, chart, glyphName, size, left, metrics) : null;
    if (place) measuresInUse.last = null;
    known = lastBoard(doc, -descender * scale);
    if (!place) place = placeFor(size, known, known.rects, canvasOf(doc, known.rects), ROW_SLACK * em);
    if (!place) throw new Error(NO_ROOM);
    try {
      ab = doc.artboards.add([place.x, place.y + above, place.x + right - left, place.y - below]);
    } catch (_refused) {
      throw new Error(NO_ROOM);
    }
    index = doc.artboards.length - 1;
    if (place.isNewRow) known.rowBottom = place.y - below;
  }
  ab.name = glyphName;
  rect = ab.artboardRect;
  var frame = { x: rect[0] - left, y: rect[1] - above, width: width, scale: scale, em: em };
  known.rects.push([rect[0], rect[1], rect[2], rect[3]]);
  measuresInUse.last = { count: doc.artboards.length, rect: rect, y: frame.y, rowBottom: Math.min(known.rowBottom, rect[3]), rects: known.rects };
  initialWidths[glyphName] = frame.width;
  initialLefts[glyphName] = frame.x;
  fittedArtwork[glyphName] = "";
  doc.artboards.setActiveArtboardIndex(index);
  withGuideLayer(doc, function (layer) {
    layGuides(layer, [], rect, frame, guideHeights(metrics, scale));
  });
  forgetGuides();
  // The last one is not where the letters end there
  if (chart) measuresInUse.last = null;
  return { index: index, rect: rect, frame: frame };
}

/** For a call that says nothing about the heights of the font. */
var USUAL_METRICS = { unitsPerEm: 1000, ascender: 800, capHeight: 720, xHeight: 520, baseline: 0, descender: -200 };
var CELL_HEIGHT = 180;
/** How much of the window an artboard fills, and how far below the middle it stands, for the heights over it to be seen. */
var VIEW_SHARE = 0.76;
var VIEW_DROP = 0.14;

function showBoard(doc, index) {
  try {
    app.executeMenuCommand("fitin");
    var view = doc.views[0];
    if (!view) return;
    var rect = doc.artboards[index].artboardRect;
    view.zoom = view.zoom * VIEW_SHARE;
    view.centerPoint = [(rect[0] + rect[2]) / 2, (rect[1] + rect[3]) / 2 - Math.abs(rect[1] - rect[3]) * VIEW_DROP];
  } catch (_noView) {}
}

/** A faint character to draw over, in the middle of the artboard and on its baseline. */
function addGhost(doc, character, rect, frame, metrics) {
  // With text, Illustrator would wait in the background until it comes to the front, and the panel with it
  var alerts = app.userInteractionLevel;
  var layer = null;
  try {
    app.userInteractionLevel = UserInteractionLevel.DONTDISPLAYALERTS;
    layer = getOrCreateLayer(doc, "Ductus_Ghost");
    layer.locked = false;
    var text = layer.textFrames.add();
    text.contents = character;
    var look = text.textRange.characterAttributes;
    var font = referenceFont(character);
    if (font) look.textFont = font;
    look.size = Math.round((metrics.capHeight || USUAL_METRICS.capHeight) * frame.scale * 1.38);
    look.fillColor = colorOf("#8c8c8c");
    text.opacity = 16;
    // Its own baseline comes to that of the glyph: a comma and a p reach below it, an accent stands high.
    // Only outlines have the bounds of the drawn shape
    var baseline = text.anchor[1];
    var outlines = text.createOutline();
    var bounds = outlines.geometricBounds;
    // Only the guide becomes smaller where it would reach into the next artboard. The letter has its width from the font
    var room = Math.min(1, (rect[2] - rect[0]) / Math.max(1, bounds[2] - bounds[0]), (rect[1] - frame.y) / Math.max(1, bounds[1] - baseline), (frame.y - rect[3]) / Math.max(1, baseline - bounds[3]));
    if (room > 0 && room < 1) {
      outlines.resize(room * 100, room * 100);
      var smaller = outlines.geometricBounds;
      // It was made smaller around its middle: the baseline is as far from its top as before, in the new size
      baseline = smaller[1] - (bounds[1] - baseline) * room;
      bounds = smaller;
    }
    outlines.translate((rect[0] + rect[2] - bounds[0] - bounds[2]) / 2, frame.y - baseline);
  } catch (_withoutGhost) {
  } finally {
    if (layer) layer.locked = true;
    app.userInteractionLevel = alerts;
  }
}

/** Whether a layer is one that Ductus draws on: hidden, it has the letters of another master. What somebody has hidden otherwise is not lost without being seen. */
function isLayerToClear(layer) {
  return layer.visible || isOurLayer(layer) || String(layer.name).indexOf("Master_") === 0;
}

/** Takes away what has its middle on the artboard, on all layers that are shown and on those of the masters. */
function clearBoard(doc, rect) {
  var MARGIN = 4;
  for (var i = 0; i < doc.layers.length; i++) {
    var layer = doc.layers[i];
    if (!isLayerToClear(layer)) continue;
    var wasLocked = layer.locked;
    var wasVisible = layer.visible;
    try {
      layer.visible = true;
      layer.locked = false;
      for (var j = layer.pageItems.length - 1; j >= 0; j--) {
        var bounds = layer.pageItems[j].geometricBounds;
        var middle = bounds && middleOf(bounds);
        if (!middle || middle[0] < rect[0] - MARGIN || middle[0] > rect[2] + MARGIN || middle[1] > rect[1] + MARGIN || middle[1] < rect[3] - MARGIN) continue;
        try {
          layer.pageItems[j].remove();
        } catch (_lockedItem) {}
      }
    } catch (_hiddenLayer) {}
    try {
      layer.visible = wasVisible;
      layer.locked = wasLocked;
    } catch (_goneLayer) {}
  }
}

/** The same for many artboards, `{ rect }`, in one round. */
function clearBoards(doc, boards) {
  if (boards.length < 2) {
    if (boards.length > 0) clearBoard(doc, boards[0].rect);
    return;
  }
  var rects = [];
  for (var b = 0; b < boards.length; b++) rects.push(boards[b].rect);
  for (var i = 0; i < doc.layers.length; i++) {
    var layer = doc.layers[i];
    if (!isLayerToClear(layer)) continue;
    var wasLocked = layer.locked;
    var wasVisible = layer.visible;
    try {
      layer.visible = true;
      layer.locked = false;
      var items = [];
      var middles = [];
      for (var j = 0; j < layer.pageItems.length; j++) {
        try {
          var middle = middleOf(layer.pageItems[j].geometricBounds);
          items.push(layer.pageItems[j]);
          middles.push([middle[0], middle[1], middle[0], middle[1]]);
        } catch (_empty) {}
      }
      var owners = ownersOf(middles, rects, 4);
      for (var k = items.length - 1; k >= 0; k--) {
        if (owners[k] < 0) continue;
        try {
          items[k].remove();
        } catch (_lockedItem) {}
      }
    } catch (_hiddenLayer) {}
    try {
      layer.visible = wasVisible;
      layer.locked = wasLocked;
    } catch (_goneLayer) {}
  }
}

expose({
  createGlyphArtboards: function (opts) {
    try {
      if (app.documents.length === 0) return fail("No active Illustrator document.");
      var doc = fontDocument();
      var glyphs = (opts && opts.glyphs) || [];
      if (glyphs.length === 0) return fail("No glyph names provided.");
      var metrics = (opts && opts.metrics) || USUAL_METRICS;
      var created = 0;
      for (var i = 0; i < glyphs.length; i++) {
        var name = String(glyphs[i]);
        if (boardNamed(doc, name) >= 0) continue;
        addGlyphArtboard(doc, name, metrics, Math.round((metrics.unitsPerEm || 1000) * 0.6), (opts && opts.cellSizePt) || CELL_HEIGHT);
        created++;
      }
      return ok({ created: created });
    } catch (e) {
      return fail(e);
    }
  },

  /** Goes to the artboard of a letter, or makes one with the outline that the font has of it. */
  openOrCreateGlyphArtboard: function (opts) {
    try {
      opts = opts || {};
      var doc = fontDocument();
      var createdDoc = !doc;
      if (doc) doc.activate();
      else doc = addFontDocument(opts.familyName ? String(opts.familyName) + " (Ductus)" : "Ductus Font");

      var glyphName = String(opts.glyphName || "A");
      var known = boardNamed(doc, glyphName);
      if (known >= 0) {
        doc.artboards.setActiveArtboardIndex(known);
        showBoard(doc, known);
        return ok({ action: "focused", glyphName: glyphName, index: known });
      }

      var metrics = opts.metrics || USUAL_METRICS;
      var advanceWidth = opts.advanceWidth === undefined ? Math.round((metrics.unitsPerEm || 1000) * 0.6) : Number(opts.advanceWidth);
      var added = addGlyphArtboard(doc, glyphName, metrics, advanceWidth, opts.cellHeightPt || opts.cellSizePt || CELL_HEIGHT, opts.room, opts.chart ? readChart(opts.chart) : null);
      var contours = opts.contours || [];
      var character = String(opts.glyphChar || " ");
      if (contours.length === 0 && character !== " ") addGhost(doc, character, added.rect, added.frame, metrics);

      // Leaves a layer active that can be drawn on
      var layer = getOrCreateLayer(doc, String(opts.layerName || "Master_Regular"));
      layer.locked = false;
      doc.activeLayer = layer;
      // Contours that the glyph already has, where they are: its sidebearings stay
      var allDrawn = [];
      var drawn = contours.length > 0 ? drawContours(layer, contours, added.frame, null, allDrawn) : null;
      if (allDrawn.length > 0) {
        noteDrawing(glyphName + "\n1", allDrawn);
        if (drawn) drawn.name = "Glyph_" + glyphName;
      }
      showBoard(doc, added.index);
      var result = { action: "created", glyphName: glyphName, index: added.index };
      if (createdDoc) {
        // As in a document that prepareDocument() has made, nobody should move a guide by chance
        getOrCreateLayer(doc, "Ductus_Metrics").locked = true;
        noteShown(doc);
        result.newDocument = documentKey(doc);
      }
      return ok(result);
    } catch (e) {
      // The panel can put other letters away then
      if (e && (e.message === TOO_MANY || e.message === NO_ROOM)) return ok({ action: "full", glyphName: String(opts.glyphName || "A"), index: -1, reason: e.message });
      return fail(e);
    }
  },

  // Takes artboards away whose letters stay in the font, to make room for others:
  // as many as `count` of `names`, in that order. Those with something else on
  // them than the letter, as a sketch, stay, and so do those that the panel has
  // not read yet
  putAwayArtboards: function (opts) {
    try {
      var doc = fontDocument();
      if (!doc) return ok({ gone: [] });
      var art = settledArtwork(doc, opts.unitsPerEm, opts.descender);
      var indexes = boardsByName(doc);
      var isLetters = {};
      for (var l = 0; l < opts.layers.length; l++) isLetters["_" + opts.layers[l]] = true;
      var isKept = {};
      // Whatever is on a layer that is no master's, or cannot be read, somebody has put there
      for (var d = 0; d < doc.layers.length; d++) {
        var layer = doc.layers[d];
        if (isOurLayer(layer) || (isLetters["_" + layer.name] && !layer.locked)) continue;
        var bounds = [];
        for (var p = 0, n = layer.pageItems.length; p < n; p++) {
          try {
            bounds.push(layer.pageItems[p].geometricBounds);
          } catch (_empty) {}
        }
        var owners = ownersOf(bounds, art.rects, NEAR);
        for (var o = 0; o < owners.length; o++) isKept[owners[o]] = true;
      }
      for (var k = 0; k < art.leaves.length; k++) if (!art.leaves[k].isPath) isKept[art.leaves[k].owner] = true;
      var gone = [];
      var boards = [];
      var seen = {};
      for (var i = 0; i < opts.names.length && gone.length < opts.count; i++) {
        var index = indexes["_" + opts.names[i]];
        if (index === undefined || seen["_" + index] || isKept[index] || isUnread(art.ids[index]) || doc.artboards.length - gone.length < 2) continue;
        seen["_" + index] = true;
        boards.push({ index: index, rect: art.rects[index] });
        gone.push(String(opts.names[i]));
      }
      clearBoards(doc, boards);
      boards.sort(function (a, b) {
        return b.index - a.index;
      });
      for (var b = 0; b < boards.length; b++) doc.artboards[boards[b].index].remove();
      if (gone.length > 0) {
        forgetGuides();
        measuresInUse.last = null;
      }
      return ok({ gone: gone });
    } catch (e) {
      return fail(e);
    }
  },

  /** Deletes the artboard of a letter with all that is on it. */
  deleteGlyphArtboard: function (opts) {
    try {
      var doc = fontDocument();
      var glyphName = String((opts && opts.glyphName) || "");
      var index = doc && glyphName ? boardNamed(doc, glyphName) : -1;
      if (index < 0) return ok({ deleted: false });
      clearBoard(doc, doc.artboards[index].artboardRect);
      // A document has one artboard at least
      if (doc.artboards.length > 1) doc.artboards[index].remove();
      else doc.artboards[index].name = "Artboard 1";
      forgetGuides();
      measuresInUse.last = null;
      return ok({ deleted: true, glyphName: glyphName });
    } catch (e) {
      return fail(e);
    }
  },

  /** Deletes the artboards of several letters in one round, with all that is on them. */
  deleteGlyphArtboards: function (opts) {
    try {
      var doc = fontDocument();
      var names = (opts && opts.glyphNames) || [];
      var deleted = [];
      if (!doc || names.length === 0) return ok({ deleted: deleted });
      for (var i = 0; i < names.length; i++) {
        var glyphName = String(names[i]);
        var index = glyphName ? boardNamed(doc, glyphName) : -1;
        if (index < 0) continue;
        clearBoard(doc, doc.artboards[index].artboardRect);
        if (doc.artboards.length > 1) doc.artboards[index].remove();
        else doc.artboards[index].name = "Artboard 1";
        deleted.push(glyphName);
      }
      if (deleted.length > 0) {
        forgetGuides();
        measuresInUse.last = null;
      }
      return ok({ deleted: deleted });
    } catch (e) {
      return fail(e);
    }
  }
});
