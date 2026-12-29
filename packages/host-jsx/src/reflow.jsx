/** Artboards that move apart, with everything on them. */

/** How far artboards are apart. */
var GAP = 24;

/** When more than this many would leave the canvas on the right, all go into new rows. */
var FEW = 3;

// Gives an artboard another rectangle or its glyph another box, guides included.
// One that the canvas has no room for is `unplaced` until reflowArtboards() has
// found a place for it.
function setArtboard(doc, art, index, rect, frame) {
  var old = art.rects[index];
  var boards = guidesByBoard(doc, art.before);
  var own = boards[index] || (boards[index] = []);
  var before = frameOn(old, namedGuide(own, "baseline"), 1000, -200);
  var isResized = !isSameRect(rect, old);
  if (!isResized && Math.abs(before.x - frame.x) < 0.01 && Math.abs(before.width - frame.width) < 0.01) return false;
  if (isResized) {
    try {
      doc.artboards[index].artboardRect = rect;
      delete art.unplaced[index];
    } catch (_offCanvas) {
      art.unplaced[index] = true;
    }
  }
  art.rects[index] = rect;
  withGuideLayer(doc, function (layer) {
    layGuides(layer, own, rect, frame);
  });
  return true;
}

// Moves artboards apart where they overlap or come too close, with everything on
// them: to the right within a row, and whole rows down. Wider gaps stay. `art` is
// that of the document, and is kept up to date.
function reflowArtboards(doc, gapX, art) {
  var moves = movesApart(doc, gapX, art);
  if (!moves) return false;
  moveArtboards(doc, art, moves.x, moves.y);
  return true;
}

/** Artboards by row: { y, top, bottom, boards }, from the top, each from the left. A row is what stands on one baseline. */
function rowsOf(rects, frames) {
  var rows = [];
  for (var b = 0; b < rects.length; b++) {
    var row = null;
    for (var r = 0; !row && r < rows.length; r++) if (Math.abs(rows[r].y - frames[b].y) <= 10) row = rows[r];
    if (!row) rows.push((row = { y: frames[b].y, top: -1e9, bottom: 1e9, boards: [] }));
    row.boards.push(b);
    row.top = Math.max(row.top, rects[b][1]);
    row.bottom = Math.min(row.bottom, rects[b][3]);
  }
  rows.sort(function (a, b) {
    return b.y - a.y;
  });
  for (var s = 0; s < rows.length; s++) {
    rows[s].boards.sort(function (a, b) {
      return rects[a][0] - rects[b][0];
    });
  }
  return rows;
}

/** How far each artboard goes, { x, y } with a number for each, or null when all may stay. */
function movesApart(doc, gapX, art) {
  var rects = art.rects;
  var hasUnplaced = false;
  for (var u in art.unplaced) if (art.unplaced.hasOwnProperty(u)) hasUnplaced = true;
  if (rects.length < 2 && !hasUnplaced) return null;
  var canvas = hasUnplaced ? canvasOf(doc, art.before) : null;
  var rows = rowsOf(rects, art.frames);
  var dx = [];
  var dy = [];
  var isMoved = hasUnplaced;
  var floor = canvas ? canvas.top + 22 : null;
  for (var w = 0; w < rows.length; w++) {
    var down = floor !== null && rows[w].top > floor - 20 ? Math.floor(floor - 24 - rows[w].top) : 0;
    floor = rows[w].bottom + down;
    var edge = canvas ? canvas.left + 2 - gapX : null;
    for (var k = 0; k < rows[w].boards.length; k++) {
      var board = rows[w].boards[k];
      // Artboards that somebody has put closer together stay as close
      var last = k > 0 ? art.before[rows[w].boards[k - 1]] : null;
      var gap = last ? Math.max(0, Math.min(gapX, art.before[board][0] - last[2])) : gapX;
      var push = edge !== null && edge + gap - rects[board][0] > 1 ? Math.round(edge + gap - rects[board][0]) : 0;
      dx[board] = push;
      dy[board] = down;
      if (push !== 0 || down !== 0) isMoved = true;
      edge = rects[board][2] + push;
    }
  }
  if (!isMoved) return null;
  return movesWithin(canvas || canvasOf(doc, art.before), art, rows, { x: dx, y: dy }, gapX);
}

/** `moves` without artboards that would leave the canvas on the right: a few go where a new one would, and when there are more all go into new rows. */
function movesWithin(canvas, art, rows, moves, gapX) {
  var rects = art.rects;
  var moved = [];
  var homeless = [];
  var isLow = false;
  for (var v = 0; v < rects.length; v++) {
    var to = movedRect(rects[v], moves.x[v], moves.y[v]);
    // One that stood out there already stays
    var isOut = to[2] > canvas.right - EDGE && (moves.x[v] > 0 || art.unplaced[v]) && (art.unplaced[v] || rects[v][2] <= canvas.right - EDGE);
    moved.push(isOut ? null : to);
    if (isOut) homeless.push(v);
    if (to[3] < canvas.bottom && rects[v][3] >= canvas.bottom) isLow = true;
  }
  var anew = homeless.length > FEW || isLow ? movesIntoRows(canvas, art, rows, gapX) : null;
  if (anew) return anew;
  for (var e = 0; e < homeless.length; e++) {
    var out = homeless[e];
    var y = art.frames[out].y;
    var end = lowestIn(moved, art.frames, moves.y);
    var need = { width: rects[out][2] - rects[out][0], above: rects[out][1] - y, below: y - rects[out][3] };
    var home = end && placeFor(need, end, moved, canvas, 0, out);
    moves.x[out] = home ? home.x - rects[out][0] : 0;
    moves.y[out] = home ? home.y - y : 0;
    moved[out] = movedRect(rects[out], moves.x[out], moves.y[out]);
  }
  return moves;
}

// All artboards one after the other in rows from the first one to the right edge
// of the canvas, in the order that they have. Null when they do not fit, or when
// there are others than those of letters, which stand where they were put.
function movesIntoRows(canvas, art, rows, gapX) {
  var order = [];
  var left = 1e9;
  var em = 0;
  for (var r = 0; r < rows.length; r++) {
    for (var k = 0; k < rows[r].boards.length; k++) {
      var index = rows[r].boards[k];
      if (!art.frames[index].hasGuide) return null;
      order.push(index);
      left = Math.min(left, art.before[index][0]);
      em = Math.max(em, art.frames[index].em);
    }
  }
  left = Math.max(left, canvas.left + 2);
  var right = canvas.right - EDGE - ROW_SLACK * em;
  var moves = { x: [], y: [] };
  var top = Math.min(rows[0].top, canvas.top - 2);
  for (var from = 0; from < order.length; ) {
    var x = left;
    var above = 0;
    var below = 0;
    var end = from;
    for (; end < order.length; end++) {
      var rect = art.rects[order[end]];
      if (end > from && x + rect[2] - rect[0] > right) break;
      moves.x[order[end]] = x - rect[0];
      above = Math.max(above, rect[1] - art.frames[order[end]].y);
      below = Math.max(below, art.frames[order[end]].y - rect[3]);
      x += rect[2] - rect[0] + gapX;
    }
    for (var i = from; i < end; i++) moves.y[order[i]] = top - above - art.frames[order[i]].y;
    top -= above + below + GAP_Y;
    if (top + GAP_Y < canvas.bottom + 2) return null;
    from = end;
  }
  return moves;
}

function movedRect(rect, dx, dy) {
  return [rect[0] + dx, rect[1] + dy, rect[2] + dx, rect[3] + dy];
}

/** Everything that goes along with artboards, apart from the artwork itself: [{ items, owners, layer }]. */
function thingsOnBoards(doc, art) {
  var things = [];
  function add(items, farthest, layer) {
    var bounds = [];
    var kept = [];
    for (var i = 0; i < items.length; i++) {
      try {
        bounds.push(items[i].geometricBounds);
        kept.push(items[i]);
      } catch (_empty) {}
    }
    if (kept.length > 0) things.push({ items: kept, owners: ownersOf(bounds, art.before, farthest), layer: layer });
  }
  add(itemsOn(doc, isHiddenLayer), 160, null);
  // Artboards that became wider lie on others now, so guides go by whose they were
  var guides = guidesByBoard(doc, art.before);
  var own = { items: [], owners: [], layer: findLayerByName(doc, "Ductus_Metrics") };
  for (var g = 0; g < art.rects.length; g++) {
    for (var k = 0; guides[g] && k < guides[g].length; k++) {
      own.items.push(guides[g][k].item);
      own.owners.push(g);
    }
  }
  things.push(own);
  var names = ["Ductus_Ghost", "Ductus_Behind"];
  for (var n = 0; n < names.length; n++) {
    var layer = findLayerByName(doc, names[n]);
    if (!layer) continue;
    var items = [];
    for (var h = 0; h < layer.pageItems.length; h++) items.push(layer.pageItems[h]);
    add(items, 40, layer);
  }
  return things;
}

function moveArtboards(doc, art, dx, dy) {
  // What is hidden cannot be moved, so it is shown meanwhile
  var hidden = [];
  for (var hl = 0; hl < doc.layers.length; hl++) if (isHiddenLayer(doc.layers[hl])) hidden.push(doc.layers[hl]);
  // Who belongs where, before anything moves
  var things = thingsOnBoards(doc, art);
  try {
    for (var hs = 0; hs < hidden.length; hs++) hidden[hs].visible = true;

    var ways = {};
    for (var m = 0; m < art.rects.length; m++) {
      if (dx[m] === 0 && dy[m] === 0 && !art.unplaced[m]) continue;
      var next = movedRect(art.rects[m], dx[m], dy[m]);
      try {
        doc.artboards[m].artboardRect = next;
      } catch (_offCanvas) {
        // There is no room for it: it stays, and so does what is on it
        if (art.unplaced[m]) art.rects[m] = doc.artboards[m].artboardRect;
        art.isCrowded = true;
        continue;
      }
      delete art.unplaced[m];
      art.rects[m] = next;
      art.frames[m].x += dx[m];
      art.frames[m].y += dy[m];
      ways[m] = { x: dx[m], y: dy[m] };
      var name = boardName(doc.artboards[m]);
      if (initialLefts.hasOwnProperty(name)) initialLefts[name] += dx[m];
      // The artwork moves, it does not change
      delete fittedArtwork[name];
    }

    moveArtwork(art, ways);
    for (var t = 0; t < things.length; t++) {
      var layer = things[t].layer;
      var wasLocked = layer ? layer.locked : false;
      var wasVisible = layer ? layer.visible : true;
      if (layer) {
        layer.visible = true;
        layer.locked = false;
      }
      try {
        for (var n = 0; n < things[t].items.length; n++) {
          var way = ways[things[t].owners[n]];
          if (way && (way.x !== 0 || way.y !== 0)) {
            try {
              things[t].items[n].translate(way.x, way.y);
            } catch (_locked) {}
          }
        }
      } finally {
        if (layer) {
          layer.locked = wasLocked;
          layer.visible = wasVisible;
        }
      }
    }
  } finally {
    for (var hh = 0; hh < hidden.length; hh++) hidden[hh].visible = false;
  }
  forgetGuides();
  // Where the next artboard goes has to be found out again
  measuresInUse.last = null;
  art.before = art.rects.slice(0);
}

// Where the letters end: the artboard furthest to the right in the lowest row
function lowestIn(rects, frames, dy) {
  var found = -1;
  for (var i = 0; i < rects.length; i++) {
    if (!rects[i]) continue;
    var down = found < 0 ? -1e9 : frames[i].y + dy[i] - frames[found].y - dy[found];
    if (down < -10 || (down <= 10 && rects[i][0] > rects[found][0])) found = i;
  }
  if (found < 0) return null;
  return { rect: rects[found], y: frames[found].y + dy[found], rowBottom: rowBottomOf(rects[found], rects) };
}

/** The bounds of what is drawn for each artboard, by its index. */
function boundsByBoard(art) {
  var found = [];
  for (var r = 0; r < art.rects.length; r++) found.push([]);
  for (var i = 0; i < art.leaves.length; i++) if (art.leaves[i].owner >= 0) found[art.leaves[i].owner].push(art.leaves[i].bounds);
  return found;
}

/** Gives the glyph of an artboard another width, or place, from which auto-fit goes on. */
function setGlyphWidth(doc, art, index, x, width, artBounds) {
  var frame = art.frames[index];
  frame.x = x;
  frame.width = width;
  setArtboard(doc, art, index, rectAround(art.rects[index], frame, unionOf(artBounds || boundsByBoard(art)[index])), frame);
  var name = boardName(doc.artboards[index]);
  initialWidths[name] = width;
  initialLefts[name] = x;
  delete fittedArtwork[name];
}

// The artwork, see artworkOf(), after letters that the user changed together are
// back on their artboards, and those as wide as their letters are now. Whoever
// changes it further calls keepArtwork() at the end.
function settledArtwork(doc, unitsPerEm, descender) {
  var rects = boardRects(doc);
  var art = artworkOf(doc, rects, allFrames(doc, rects, unitsPerEm, descender), autoFitEnabled);
  if (art.isAsBefore) return art;
  var bounds = null;
  for (var index in art.scaled) {
    if (!art.scaled.hasOwnProperty(index)) continue;
    bounds = bounds || boundsByBoard(art);
    setGlyphWidth(doc, art, Number(index), art.scaled[index].x, art.scaled[index].width, bounds[index]);
  }
  if (bounds) reflowArtboards(doc, GAP, art);
  keepArtwork(art);
  return art;
}

expose({
  // Artboards follow what is drawn. One whose glyph has its metrics, because it
  // came with a font, grows around artwork that stands out and leaves them alone.
  // On others the glyph itself becomes wider with the artwork, and narrower again
  // when that is back in the box it had.
  autoFitArtboards: function (opts) {
    try {
      if (!autoFitEnabled) return ok({ resized: 0 });
      var doc = fontDocument();
      if (!doc || doc.artboards.length === 0 || !hasFont(doc)) return ok({ resized: 0 });
      // The artwork of a large font is looked at in parts, and `share` says how much of it
      if (opts && opts.budgetMs && !lookAhead(doc, timeFor(opts.budgetMs))) return ok({ resized: 0, pending: true, share: shareLooked() });
      var padPt = opts && opts.padPt ? Number(opts.padPt) : 10;
      var gapX = opts && opts.gapX ? Number(opts.gapX) : 24;

      var artwork = settledArtwork(doc, opts && opts.unitsPerEm, opts && opts.descender);
      // The user has taken back what was done here last, and it is not done again
      if (artwork.isUndone) return ok({ resized: 0 });
      var rects = artwork.rects;
      var frames = artwork.frames;
      var bounds = boundsByBoard(artwork);

      var resized = 0;
      for (var a = 0; a < rects.length; a++) {
        var name = nameOfId(artwork.ids[a]);
        if (!isGlyphName(name)) continue;
        var frame = frames[a];
        if (initialWidths[name] === undefined) initialWidths[name] = frame.width;
        if (initialLefts[name] === undefined) initialLefts[name] = frame.x;
        var art = unionOf(bounds[a]);
        if (!art) continue;

        var edges = Math.round(art[0] * 100) + " " + Math.round(art[2] * 100);
        var isDrawnOn = fittedArtwork[name] !== undefined && fittedArtwork[name] !== edges;
        fittedArtwork[name] = edges;
        // An artboard that somebody has made by hand stays as it is, until more is drawn on it
        if (!isDrawnOn && !frame.hasGuide) continue;
        if (isDrawnOn && !frame.isBoxed) {
          var left = initialLefts[name];
          var right = left + initialWidths[name];
          // A sidebearing narrower than the padding is one that somebody chose
          if (art[0] < left - 0.5) left = Math.floor(art[0] - padPt);
          if (art[2] > right + 0.5) right = Math.ceil(art[2] + padPt);
          frame.x = left;
          frame.width = right - left;
        }
        var rect = rectAround(rects[a], frame, art);
        if (!isDrawnOn && isSameRect(rect, rects[a])) continue;
        if (setArtboard(doc, artwork, a, rect, frame)) resized++;
      }
      if (resized > 0) {
        reflowArtboards(doc, gapX, artwork);
        keepArtwork(artwork);
      }
      return ok({ resized: resized });
    } catch (e) {
      return fail(e);
    }
  }
});
