/** Artboards that are read back, and whether there is anything to read. */

/** A signature that is not finished. */
var signing = null;

// Depends on the order of the values, so that changes do not cancel out
function mix(state, value) {
  state.hash = (state.hash * 31 + Math.round(value * 10) + 1e9) % 2147483647;
}

function newSignature(doc, key) {
  var state = { key: key, name: doc.name, boards: doc.artboards.length, hash: 7, items: [], next: 0, hasColors: true };
  for (var a = 0; a < state.boards; a++) {
    var artboard = doc.artboards[a];
    var rect = artboard.artboardRect;
    var name = String(artboard.name || "");
    for (var c = 0; c < name.length; c++) mix(state, name.charCodeAt(c));
    for (var r = 0; r < 4; r++) mix(state, rect[r]);
  }
  for (var l = 0; l < doc.layers.length; l++) {
    var layer = doc.layers[l];
    if (!isUserDrawLayer(layer)) continue;
    for (var p = 0, count = layer.pageItems.length; p < count; p++) collectPathItems(layer.pageItems[p], state.items);
  }
  // Other colors change a color font. Asking for them takes time, which a large font has not
  state.hasColors = state.items.length < 400;
  return state;
}

function mixPath(state, item) {
  var bounds = item.geometricBounds;
  for (var i = 0; i < 4; i++) mix(state, bounds[i]);
  mix(state, item.pathPoints.length);
  if (state.hasColors) mix(state, numberOf(fillOf(item) + gradientOf(item) + blendOf(item)) % 1e6);
  // A point or handle can move without changing the bounds
  mix(state, Number(item.length) || 0);
  mix(state, Number(item.area) || 0);
}

/** What is on the artboards of a large font, while it is read in parts. */
var lastReading = null;

// All paths that a sync reads, a key for each that changes when it is edited, and
// the artboard that each belongs to
function whatToRead(doc, opts, unitsPerEm, descender) {
  // Paths on every visible, unlocked layer except the ones Ductus draws on. That
  // of the master is read when it is locked, too, and hiding it deletes nothing.
  var shown = opts && opts.layerName ? String(opts.layerName) : "";
  var others = {};
  for (var o = 0; opts && opts.otherLayers && o < opts.otherLayers.length; o++) others["_" + opts.otherLayers[o]] = true;
  // Letters that the user changed together are brought home before they are read
  var art = settledArtwork(doc, unitsPerEm, descender);
  var reading = { byArtboard: {}, rects: art.rects, frames: art.frames, away: art.away, isHidden: false };
  var master = shown ? findLayerByName(doc, shown) : null;
  if (master && !master.visible) reading.isHidden = true;
  if (master && master.visible && master.locked) {
    var locked = readArtwork(doc, function (layer) {
      return layer === master || layer.name === shown;
    });
    placeByRects(locked, art.rects);
    art = { layers: art.layers.concat(locked.layers), leaves: null };
    listLeaves(art);
  }
  var kept = [];
  for (var l = 0; l < art.layers.length; l++) if (!others["_" + art.layers[l].name]) kept.push(art.layers[l]);
  if (kept.length < art.layers.length) {
    art = { layers: kept, leaves: null };
    listLeaves(art);
  }
  // Reading points takes most of the time, so artboards whose key the panel
  // knows are only named
  for (var i = 0; i < art.leaves.length; i++) {
    var leaf = art.leaves[i];
    if (!leaf.isPath || leaf.owner < 0) continue;
    var path = leaf.item;
    var b = leaf.bounds;
    var key = keyOf([b[0], b[1], b[2], b[3], path.pathPoints.length, Number(path.length) || 0, Number(path.area) || 0, path.closed ? 1 : 0, parseInt(fillOf(path).substr(1) || "0", 16), numberOf(gradientOf(path) + blendOf(path))]);
    (reading.byArtboard[leaf.owner] || (reading.byArtboard[leaf.owner] = [])).push({ item: path, key: key });
  }
  var names = [];
  var isGlyph = [];
  var keys = [];
  for (var ai = 0, artboardCount = doc.artboards.length; ai < artboardCount; ai++) {
    var ab = doc.artboards[ai];
    names.push(boardName(ab));
    var valid = isGlyphBoard(ab);
    isGlyph.push(valid);
    if (!valid) {
      keys.push("");
      continue;
    }
    var frame = reading.frames[ai];
    var own = reading.byArtboard[ai] || [];
    var ownKey = keyOf([frame.x, frame.y, frame.width, frame.em, unitsPerEm]);
    for (var ci = 0; ci < own.length; ci++) ownKey += own[ci].key;
    keys.push(ownKey);
  }
  reading.names = names;
  reading.isGlyph = isGlyph;
  reading.keys = keys;
  reading.ids = boardIds(doc);
  return reading;
}

/** A selection so far beside an artboard, in points, still belongs to it. */
var BESIDE = 160;

/** The artboard with the most of what is selected on it, or else the nearest one. -1 without a selection, and when none is near. */
function boardOfSelection(doc) {
  var selected = doc.selection && doc.selection.length > 0 ? doc.selection[0] : null;
  var bounds = selected && selected.geometricBounds;
  if (!bounds) return -1;
  var rects = boardRects(doc);
  var found = -1;
  var largest = 0;
  for (var i = 0; i < rects.length; i++) {
    var area = overlapArea(bounds, rects[i]);
    if (area > largest) {
      largest = area;
      found = i;
    }
  }
  return found < 0 ? nearestBoard(rects, middleOf(bounds), BESIDE) : found;
}

function middleOf(rect) {
  return [(rect[0] + rect[2]) / 2, (rect[1] + rect[3]) / 2];
}

/** The artboard whose edge is nearest to `point`, or -1 when all are `within` points away or more. */
function nearestBoard(rects, point, within) {
  var found = -1;
  for (var i = 0; i < rects.length; i++) {
    var dx = Math.max(rects[i][0] - point[0], point[0] - rects[i][2], 0);
    var dy = Math.max(point[1] - rects[i][1], rects[i][3] - point[1], 0);
    var distance = Math.sqrt(dx * dx + dy * dy);
    if (distance < within) {
      within = distance;
      found = i;
    }
  }
  return found;
}

/** The active artboard, or that of a letter nearest to the middle of the window when the user has gone away from it. */
function boardInView(doc) {
  var active = doc.artboards.getActiveArtboardIndex();
  try {
    if (!doc.views || doc.views.length === 0 || doc.artboards.length < 2) return active;
    var seen = doc.views[0].bounds;
    var rects = boardRects(doc);
    if (rects[active] && overlapArea(rects[active], seen) > 0) return active;
    var center = doc.views[0].centerPoint;
    var found = active;
    var shortest = Infinity;
    for (var i = 0; i < rects.length; i++) {
      if (!isGlyphBoard(doc.artboards[i]) || overlapArea(rects[i], seen) <= 0) continue;
      var middle = middleOf(rects[i]);
      var distance = Math.sqrt(Math.pow(middle[0] - center[0], 2) + Math.pow(middle[1] - center[1], 2));
      if (distance < shortest) {
        shortest = distance;
        found = i;
      }
    }
    return found;
  } catch (_noView) {
    return active;
  }
}

expose({
  /** The letter that is worked on, with its sidebearings as they are drawn now. */
  getActiveGlyph: function (opts) {
    try {
      var doc = app.documents.length > 0 ? app.activeDocument : null;
      if (!doc || isKerningDocument(doc)) return ok({ glyphName: null });
      var index = boardOfSelection(doc);
      if (index < 0) index = boardInView(doc);
      if (index < 0 || index >= doc.artboards.length || !isGlyphBoard(doc.artboards[index])) return ok({ glyphName: null });

      var rect = doc.artboards[index].artboardRect;
      var frame = glyphFrame(doc, rect, (opts && Number(opts.unitsPerEm)) || 1000);
      var drawn = itemsOn(doc, isUserDrawLayer);
      var left = Infinity;
      var right = -Infinity;
      for (var i = 0; i < drawn.length; i++) {
        var bounds = drawn[i].geometricBounds;
        if (!rectsIntersect(bounds, rect)) continue;
        left = Math.min(left, bounds[0]);
        right = Math.max(right, bounds[2]);
      }
      var hasArtwork = left <= right;
      return ok({
        glyphName: boardName(doc.artboards[index]),
        advanceWidth: Math.round(frame.width / frame.scale),
        lsb: hasArtwork ? Math.round((left - frame.x) / frame.scale) : null,
        rsb: hasArtwork ? Math.round((frame.x + frame.width - right) / frame.scale) : null,
        hasArtwork: hasArtwork,
        autoFit: autoFitEnabled
      });
    } catch (e) {
      return fail(e);
    }
  },

  // Changes with every edit that changes the font. Illustrator stands still while
  // everything is looked at, so with `budgetMs` it is done in parts, and until
  // the last one the answer is only `pending`.
  getDocumentSignature: function (opts) {
    try {
      if (app.documents.length === 0) return ok({ sig: "empty" });
      var doc = app.activeDocument;
      // The kerning preview is a document of its own and never the font
      if (isKerningDocument(doc)) return ok({ sig: "" });
      var key = documentKey(doc);
      var started = new Date().getTime();
      var budget = (opts && opts.budgetMs) || 1e9;
      var state = signing;
      if (!state || state.key !== key || state.boards !== doc.artboards.length) state = newSignature(doc, key);
      signing = null;
      // The first part names all artboards and paths, the others look at the paths
      for (; state.next < state.items.length; state.next++) {
        if (state.next % 16 === 0 && new Date().getTime() - started > budget) {
          signing = state;
          return ok({ sig: "", pending: true });
        }
        mixPath(state, state.items[state.next]);
      }
      var open = [];
      for (var oi = 0; oi < app.documents.length; oi++) open.push(documentKey(app.documents[oi]));
      return ok({ sig: [state.name, state.boards, state.items.length, state.hash].join("|"), document: key, open: open });
    } catch (e) {
      // A path that is gone meanwhile: begin again the next time
      signing = null;
      return fail(e);
    }
  },

  /** The font has taken over these glyphs as pullArtboards() gave them. An edit in a panel may have come before that, so only this counts. */
  confirmReading: function (opts) {
    try {
      var doc = fontDocument();
      if (!doc) return ok({});
      var read = {};
      for (var i = 0; i < opts.glyphNames.length; i++) read["_" + opts.glyphNames[i]] = true;
      var ids = boardIds(doc);
      for (var b = 0; b < ids.length; b++) if (read["_" + boardName(doc.artboards[b])]) noteRead(ids[b]);
      return ok({});
    } catch (e) {
      return fail(e);
    }
  },

  pullArtboards: function (opts) {
    try {
      if (app.documents.length === 0) return fail("No active Illustrator document.");
      var doc = app.activeDocument;
      if (isKerningDocument(doc)) {
        return ok({ artboards: [] });
      }
      if (opts && opts.isLooking && !hasFont(doc)) return ok({ artboards: [] });
      useMeasuresOf(doc);
      var unitsPerEm = opts && opts.unitsPerEm ? opts.unitsPerEm : 1000;
      var descender = opts && opts.descender !== undefined ? opts.descender : -200;
      // The next part of a large font, read after the user had a moment: where
      // everything is has been found out for the first one
      var document = documentKey(doc);
      var isGoingOn = opts && opts.isMore && lastReading && lastReading.document === document && lastReading.rects.length === doc.artboards.length;
      var reading = isGoingOn ? lastReading : whatToRead(doc, opts, unitsPerEm, descender);
      reading.document = document;
      lastReading = null;
      var known = (opts && opts.known) || {};
      var isHidden = reading.isHidden;

      // Illustrator stands still meanwhile, so a large font is read in parts: the
      // artboards that are left are `pending`, and have to be asked for again
      var started = new Date().getTime();
      var budget = (opts && opts.budgetMs) || 1e9;
      var budgetChars = (opts && opts.budgetChars) || 1e9;
      var chars = 0;
      var readCount = 0;
      var pending = 0;
      var results = [];
      var ids = reading.ids;
      for (var ai = 0, artboardCount = reading.names.length; ai < artboardCount; ai++) {
        if (!reading.isGlyph[ai]) continue;
        var name = reading.names[ai];
        var frame = reading.frames[ai];
        var own = reading.byArtboard[ai] || [];
        var key = reading.keys[ai];
        if (isHidden) {
          results.push({ glyphName: name, key: "", unchanged: true });
          continue;
        }
        if (known.hasOwnProperty(name) && known[name] === key) {
          noteRead(ids[ai]);
          results.push({ glyphName: name, key: key, unchanged: true });
          continue;
        }
        if (known.hasOwnProperty(name) && known[name] === TRUSTED && !isUnread(ids[ai])) {
          results.push({ glyphName: name, key: key, unchanged: true });
          continue;
        }
        if (new Date().getTime() - started > budget || (readCount > 0 && chars >= budgetChars)) {
          pending++;
          results.push({ glyphName: name, key: "", pending: true });
          continue;
        }
        var paths = [];
        for (var oi = 0; oi < own.length; oi++) {
          var text = pathItemToText(own[oi].item);
          paths.push(text);
          chars += text.length;
        }
        readCount++;
        // A letter that is not back on its artboard, because the user has undone that
        var away = reading.away[ai] || { x: 0, y: 0 };

        results.push({
          glyphName: name,
          key: key,
          isUnread: isUnread(ids[ai]),
          advanceWidthPt: frame.width,
          drawing: {
            origin: [frame.x - away.x, frame.y - away.y],
            unitsPerPoint: 1 / frame.scale,
            yDown: false,
            paths: new Written("[" + paths.join(",") + "]")
          }
        });
      }

      if (pending > 0) lastReading = reading;
      return ok({ artboards: results, pending: pending });
    } catch (e) {
      return fail(e);
    }
  }
});
