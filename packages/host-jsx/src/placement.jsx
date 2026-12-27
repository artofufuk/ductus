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
// font, and from the origin to the left and right for this glyph.
function addGlyphArtboard(doc, glyphName, metrics, advanceWidth, em, room) {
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
  if (doc.artboards.length === 1 && doc.artboards[0].name === "Artboard 1" && doc.pageItems.length === 0) {
    ab = doc.artboards[0];
    // How far out the canvas goes depends on the document, so try from the corner inwards
    var corners = [-7950, -7800, -7400, -6800, -5600, -3600, 0];
    for (var c = 0; c < corners.length; c++) {
      rect = [corners[c], -corners[c], corners[c] + right - left, -corners[c] - above - below];
      try {
        ab.artboardRect = rect;
        break;
      } catch (_boundsErr) {}
    }
    rect = ab.artboardRect;
    known = { rowBottom: rect[3], rects: [] };
  } else {
    if (doc.artboards.length >= MOST_ARTBOARDS) throw new Error(TOO_MANY);
    known = lastBoard(doc, -descender * scale);
    var size = { width: right - left, above: above, below: below };
    var place = placeFor(size, known, known.rects, canvasOf(doc, known.rects), ROW_SLACK * em);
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
  return { index: index, rect: rect, frame: frame };
}

expose({
  createGlyphArtboards: function (opts) {
    try {
      if (app.documents.length === 0) return fail("No active Illustrator document.");
      var doc = fontDocument();
      var glyphs = (opts && opts.glyphs) || [];
      if (glyphs.length === 0) return fail("No glyph names provided.");

      var metrics = (opts && opts.metrics) || {
        unitsPerEm: 1000,
        ascender: 800,
        capHeight: 720,
        xHeight: 520,
        baseline: 0,
        descender: -200
      };
      var created = 0;
      for (var i = 0; i < glyphs.length; i++) {
        var name = String(glyphs[i]);
        if (boardNamed(doc, name) >= 0) continue;
        addGlyphArtboard(doc, name, metrics, Math.round((metrics.unitsPerEm || 1000) * 0.6), (opts && opts.cellSizePt) || 180);
        created++;
      }
      return ok({ created: created });
    } catch (e) {
      return fail(e);
    }
  },

  openOrCreateGlyphArtboard: function (opts) {
    try {
      var doc = fontDocument();
      if (doc) doc.activate();
      if (!doc) {
        doc = app.documents.add(DocumentColorSpace.RGB, 1000, 1000);
        useMeasuresOf(doc);
      }

      var glyphName = String((opts && opts.glyphName) || "A");
      var metrics = (opts && opts.metrics) || {
        unitsPerEm: 1000,
        ascender: 800,
        capHeight: 720,
        xHeight: 520,
        baseline: 0,
        descender: -200
      };
      var cellHeightPt = (opts && opts.cellHeightPt) || (opts && opts.cellSizePt) || 180;
      var upm = metrics.unitsPerEm || 1000;
      var advanceWidth = opts && opts.advanceWidth !== undefined ? Number(opts.advanceWidth) : Math.round(upm * 0.6);

      // Go to the artboard of this glyph if there is one
      for (var i = 0; i < doc.artboards.length; i++) {
        if (doc.artboards[i].name === glyphName) {
          doc.artboards.setActiveArtboardIndex(i);
          try {
            app.executeMenuCommand("fitin");
            var v0 = doc.views[0];
            if (v0) {
              var r0 = doc.artboards[i].artboardRect;
              v0.zoom = v0.zoom * 0.76;
              v0.centerPoint = [(r0[0] + r0[2]) / 2, (r0[1] + r0[3]) / 2 - Math.abs(r0[1] - r0[3]) * 0.14];
            }
          } catch (_e) {}
          return ok({ action: "focused", glyphName: glyphName, index: i });
        }
      }

      var added = addGlyphArtboard(doc, glyphName, metrics, advanceWidth, cellHeightPt, opts && opts.room);
      var abIndex = added.index;
      var abRect = added.rect;
      var baselineY = added.frame.y;
      var scale = added.frame.scale;

      // A faint reference character to draw over, centered on the artboard and on its baseline
      var ghostChar = opts && opts.glyphChar && !(opts.contours && opts.contours.length > 0) ? String(opts.glyphChar) : "";
      var abCenterX = (abRect[0] + abRect[2]) / 2;
      if (ghostChar && ghostChar !== " ") {
        // With text, Illustrator would wait in the background until it comes to the front, and the panel with it
        var alerts = app.userInteractionLevel;
        try {
          app.userInteractionLevel = UserInteractionLevel.DONTDISPLAYALERTS;
          var ghostLayer = getOrCreateLayer(doc, "Ductus_Ghost");
          ghostLayer.locked = false;
          var tf = ghostLayer.textFrames.add();
          tf.contents = ghostChar;
          var ghostFont = referenceFont(ghostChar);
          if (ghostFont) tf.textRange.characterAttributes.textFont = ghostFont;
          var capPt = (metrics.capHeight || 720) * scale;
          tf.textRange.characterAttributes.size = Math.round(capPt * 1.38);
          var ghostColor = new RGBColor();
          ghostColor.red = 140;
          ghostColor.green = 140;
          ghostColor.blue = 140;
          tf.textRange.characterAttributes.fillColor = ghostColor;
          tf.opacity = 16;
          // Its own baseline comes to that of the glyph: a comma and a p reach below it, an accent stands high.
          // Only outlines have the bounds of the drawn shape
          var textBaseline = tf.anchor[1];
          var outlined = tf.createOutline();
          var gb = outlined.geometricBounds; // [left, top, right, bottom]
          var gW = gb[2] - gb[0];
          var targetLeft = abCenterX - gW / 2;
          var dx = targetLeft - gb[0];
          var dy = baselineY - textBaseline;
          outlined.translate(dx, dy);
          ghostLayer.locked = true;
        } catch (_gErr) {
          try { getOrCreateLayer(doc, "Ductus_Ghost").locked = true; } catch (_gErr2) {}
        } finally {
          app.userInteractionLevel = alerts;
        }
      }

      // Leave a layer active that can be drawn on
      var drawLayerName = (opts && opts.layerName) ? String(opts.layerName) : "Master_Regular";
      var drawLayer = getOrCreateLayer(doc, drawLayerName);
      drawLayer.locked = false;
      doc.activeLayer = drawLayer;

      // Contours that the glyph already has, where they are: its sidebearings stay
      var contours = (opts && opts.contours) || [];
      if (contours.length > 0) {
        var drawn = drawContours(drawLayer, contours, added.frame, null);
        if (drawn) noteDrawing(glyphName + "\n1", [drawn]);
        if (drawn) drawn.name = "Glyph_" + glyphName;
      }

      try {
        app.executeMenuCommand("fitin");
        var v1 = doc.views[0];
        if (v1) {
          v1.zoom = v1.zoom * 0.76;
          v1.centerPoint = [(abRect[0] + abRect[2]) / 2, (abRect[1] + abRect[3]) / 2 - Math.abs(abRect[1] - abRect[3]) * 0.14];
        }
      } catch (_e2) {}
      return ok({ action: "created", glyphName: glyphName, index: abIndex });
    } catch (e) {
      return fail(e);
    }
  },

  deleteGlyphArtboard: function (opts) {
    try {
      var doc = fontDocument();
      if (!doc) return ok({ deleted: false });

      var glyphName = String((opts && opts.glyphName) || "");
      if (!glyphName) return ok({ deleted: false });

      var targetIdx = -1;
      for (var i = 0; i < doc.artboards.length; i++) {
        if (doc.artboards[i].name === glyphName) {
          targetIdx = i;
          break;
        }
      }
      if (targetIdx < 0) return ok({ deleted: false });

      var abRect = doc.artboards[targetIdx].artboardRect; // [L, T, R, B]
      var L = abRect[0] - 4;
      var T = abRect[1] + 4;
      var R = abRect[2] + 4;
      var B = abRect[3] - 4;

      // Remove items inside this artboard across layers (including guides & ghost)
      for (var li = 0; li < doc.layers.length; li++) {
        var lyr = doc.layers[li];
        var wasLocked = lyr.locked;
        try {
          lyr.locked = false;
          for (var pi = lyr.pageItems.length - 1; pi >= 0; pi--) {
            var item = lyr.pageItems[pi];
            var gb = item.geometricBounds;
            if (!gb) continue;
            var cx = (gb[0] + gb[2]) / 2;
            var cy = (gb[1] + gb[3]) / 2;
            if (cx >= L && cx <= R && cy <= T && cy >= B) {
              try { item.remove(); } catch (_rm) {}
            }
          }
        } catch (_le) {}
        try { lyr.locked = wasLocked; } catch (_lk) {}
      }

      if (doc.artboards.length > 1) {
        doc.artboards[targetIdx].remove();
      } else {
        doc.artboards[targetIdx].name = "Artboard 1";
      }
      forgetGuides();
      measuresInUse.last = null;
      return ok({ deleted: true, glyphName: glyphName });
    } catch (e) {
      return fail(e);
    }
  }
});
