/** Artboards that are read back, and whether there is anything to read. */

/** A signature that is not finished. */
var signing = null;

// Depends on the order of the values, so that changes do not cancel out
function mix(state, value) {
  state.hash = (state.hash * 31 + Math.round(value * 10) + 1e9) % 2147483647;
}

function newSignature(doc, key) {
  var state = { key: key, name: doc.name, boards: doc.artboards.length, hash: 7, colors: 7, count: 0, nextBoard: 0, layers: [], stack: [] };
  for (var l = 0; l < doc.layers.length; l++) {
    if (isUserDrawLayer(doc.layers[l])) state.layers.push(doc.layers[l].pageItems);
  }
  return state;
}

/** Goes on with a signature as long as it `hasTime`. True when nothing is left to look at. */
function goOnSigning(doc, state, hasTime) {
  var boards = doc.artboards;
  for (; state.nextBoard < state.boards; state.nextBoard++) {
    if (!hasTime()) return false;
    var artboard = boards[state.nextBoard];
    var rect = artboard.artboardRect;
    var name = String(artboard.name || "");
    for (var c = 0; c < name.length; c++) mix(state, name.charCodeAt(c));
    for (var r = 0; r < 4; r++) mix(state, rect[r]);
  }
  while (state.stack.length > 0 || state.layers.length > 0) {
    if (!hasTime()) return false;
    if (state.stack.length === 0) {
      var items = state.layers.shift();
      state.stack.push({ items: items, count: items.length, next: 0 });
      continue;
    }
    var place = state.stack[state.stack.length - 1];
    if (place.next >= place.count) {
      state.stack.pop();
      continue;
    }
    var item = place.items[place.next++];
    if (place.isPlain) {
      mixPath(state, item, item.pathPoints.length);
      continue;
    }
    var parts = partsOf(item);
    if (parts) {
      state.stack.push({ items: parts, count: parts.length, next: 0, isPlain: item.typename === "CompoundPathItem" && isPlainPart(parts[0]) });
      continue;
    }
    var paths = [];
    collectPathItems(item, paths);
    if (paths.length > 0) mixPath(state, item, item.pathPoints.length);
  }
  return true;
}

function mixPath(state, item, points) {
  if (points < 2) return;
  var bounds = item.geometricBounds;
  for (var i = 0; i < 4; i++) mix(state, bounds[i]);
  mix(state, points);
  // A point or handle can move without changing the bounds
  mix(state, Number(item.length) || 0);
  mix(state, Number(item.area) || 0);
  // Other colors change a color font. Asking for them takes time, which a large font has not
  if (++state.count >= MOST_COLORS) return;
  state.colors = (state.colors * 31 + numberOf(fillOf(item) + gradientOf(item) + blendOf(item))) % 2147483647;
}

/** Only in a document with fewer paths another color is noticed by itself. */
var MOST_COLORS = 400;

/** What is on the artboards of a large font, while it is read in parts: that of whatToRead(), and how far it is read. */
var lastReading = null;

// The paths of all artboards that a sync reads, by the index of the artboard.
// Finding out more about them takes long, and is left to the artboard's turn.
function whatToRead(doc, opts, unitsPerEm, descender) {
  // Paths on every visible, unlocked layer except the ones Ductus draws on. That
  // of the master is read when it is locked, too, and hiding it deletes nothing.
  var shown = opts && opts.layerName ? String(opts.layerName) : "";
  var others = {};
  for (var o = 0; opts && opts.otherLayers && o < opts.otherLayers.length; o++) others["_" + opts.otherLayers[o]] = true;
  // Letters that the user changed together are brought home before they are read
  var art = settledArtwork(doc, unitsPerEm, descender);
  var reading = { byArtboard: {}, frames: art.frames, away: art.away, ids: art.ids, isHidden: false, known: (opts && opts.known) || {}, next: 0 };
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
  for (var i = 0; i < art.leaves.length; i++) {
    var leaf = art.leaves[i];
    if (leaf.isPath && leaf.owner >= 0) (reading.byArtboard[leaf.owner] || (reading.byArtboard[leaf.owner] = [])).push(leaf);
  }
  // From here on only the paths are needed, and other calls may look at the document
  looked = null;
  return reading;
}

/** The color of a path. All parts of a compound path have the same, which is asked for once. */
function lookOf(leaf) {
  var known = leaf.whole && leaf.whole.look;
  if (known) return known;
  var gradient = gradientOf(leaf.item);
  var look = { fill: fillOf(leaf.item), gradient: gradient, blend: blendOf(leaf.item) };
  if (leaf.whole) leaf.whole.look = look;
  return look;
}

/** Changes with every edit of a path that changes the font. */
function keyOfPath(leaf) {
  var path = leaf.item;
  var b = leaf.bounds;
  var look = lookOf(leaf);
  return keyOf([b[0], b[1], b[2], b[3], path.pathPoints.length, path.length, path.area, path.closed ? 1 : 0, parseInt(look.fill.substr(1) || "0", 16), numberOf(look.gradient + look.blend)]);
}

// One artboard as the panel gets it: its outline, or that it is `unchanged`.
// Reading points takes most of the time, so not when the panel knows its key.
function readBoard(reading, index, unitsPerEm) {
  var name = nameOfId(reading.ids[index]);
  if (reading.isHidden) return { glyphName: name, key: "", unchanged: true };
  var id = reading.ids[index];
  var frame = reading.frames[index];
  var own = reading.byArtboard[index] || [];
  var known = reading.known.hasOwnProperty(name) ? reading.known[name] : null;
  // What the panel has drawn need not be looked at, and has this key until somebody changes it
  var key = keyOf([frame.x, frame.y, frame.width, frame.em, unitsPerEm]);
  for (var c = 0; c < own.length; c++) key += keyOfPath(own[c]);
  if (known === key) noteRead(id);
  if (known === key || (known === TRUSTED && !isUnread(id))) return { glyphName: name, key: key, unchanged: true };
  var paths = [];
  for (var p = 0; p < own.length; p++) paths.push(pathItemToText(own[p].item, lookOf(own[p])));
  // A letter that is not back on its artboard, because the user has undone that
  var away = reading.away[index] || { x: 0, y: 0 };
  return {
    glyphName: name,
    key: key,
    isUnread: isUnread(id),
    advanceWidthPt: frame.width,
    drawing: {
      origin: [frame.x - away.x, frame.y - away.y],
      unitsPerPoint: 1 / frame.scale,
      yDown: false,
      paths: new Written("[" + paths.join(",") + "]")
    }
  };
}

/** The names of the artboards that are letters, and the first of those that are none although something is drawn on them. */
function namesToRead(reading) {
  var found = { names: [], unnamed: [], unnamedCount: 0 };
  for (var i = 0; i < reading.ids.length; i++) {
    var name = nameOfId(reading.ids[i]);
    if (isGlyphName(name)) found.names.push(name);
    else if (reading.byArtboard[i] && !isHelperName(name) && ++found.unnamedCount <= 3) found.unnamed.push(name);
  }
  return found;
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
      var state = signing;
      if (!state || state.key !== key || state.boards !== doc.artboards.length) state = newSignature(doc, key);
      signing = null;
      if (!goOnSigning(doc, state, timeFor(opts && opts.budgetMs))) {
        signing = state;
        return ok({ sig: "", pending: true });
      }
      var open = [];
      for (var oi = 0; oi < app.documents.length; oi++) open.push(documentKey(app.documents[oi]));
      return ok({ sig: [state.name, state.boards, state.count, state.hash, state.count < MOST_COLORS ? state.colors : 0].join("|"), document: key, open: open });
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

  // What is drawn on the artboards. Illustrator stands still meanwhile, so with
  // `budgetMs` a large font is read in parts: as long as `pending` is not 0 the
  // rest has to be asked for with `isMore`. First everything is looked at, and
  // `share` says how much of it; then the letters come one by one, with the
  // `names` of all of them before the first. Every part gets on by a letter at
  // least, however slow Illustrator is.
  pullArtboards: function (opts) {
    try {
      if (app.documents.length === 0) return fail("No active Illustrator document.");
      var doc = app.activeDocument;
      var document = documentKey(doc);
      if (opts && opts.isMore && opts.document && opts.document !== document) return ok({ artboards: [], pending: 0, isElsewhere: true });
      if (isKerningDocument(doc)) return ok({ artboards: [], pending: 0, isNoFont: true });
      if (opts && opts.isLooking && !opts.isMore && !hasFont(doc)) return ok({ artboards: [], pending: 0, isNoFont: true });
      useMeasuresOf(doc);
      var unitsPerEm = opts && opts.unitsPerEm ? opts.unitsPerEm : 1000;
      var descender = opts && opts.descender !== undefined ? opts.descender : -200;
      var hasTime = timeFor(opts && opts.budgetMs);
      var reading = opts && opts.isMore && !opts.known ? lastReading : null;
      lastReading = null;
      if (!reading || reading.document !== document || reading.ids.length !== doc.artboards.length) {
        // Somebody has changed the document between two parts. The panel has the keys of those that were read
        if (reading || (opts && opts.isMore && !opts.known)) return ok({ artboards: [], pending: 0, isOver: true });
        if (opts && opts.budgetMs && !lookAhead(doc, hasTime)) return ok({ artboards: [], pending: 1, share: shareLooked() });
        reading = whatToRead(doc, opts, unitsPerEm, descender);
        reading.document = document;
      }

      var results = [];
      var result = { artboards: results };
      if (!reading.isBegun) {
        reading.isBegun = true;
        var found = namesToRead(reading);
        for (var key in found) if (found.hasOwnProperty(key)) result[key] = found[key];
      }
      for (var count = reading.ids.length; reading.next < count; reading.next++) {
        var name = nameOfId(reading.ids[reading.next]);
        if (!isGlyphName(name)) continue;
        if (!hasTime()) break;
        try {
          results.push(readBoard(reading, reading.next, unitsPerEm));
        } catch (unreadable) {
          // Something on it was deleted a moment ago, or is damaged. The others are read all the same
          results.push({ glyphName: name, key: "", unchanged: true, reason: String(unreadable && unreadable.message ? unreadable.message : unreadable) });
        }
      }
      result.pending = 0;
      for (var n = reading.next; n < reading.ids.length; n++) if (isGlyphName(nameOfId(reading.ids[n]))) result.pending++;
      if (result.pending > 0) lastReading = reading;
      return ok(result);
    } catch (e) {
      return fail(e);
    }
  }
});
