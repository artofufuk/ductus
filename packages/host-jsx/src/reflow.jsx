/** Artboards that move apart, with everything on them. */

// Gives an artboard another rectangle or its glyph another box, guides included.
// `rects` are those of all artboards, and are kept up to date.
function setArtboard(doc, index, rect, frame, rects) {
  var old = rects[index];
  var before = frameOn(old, baselineOn(old, metricGuides(doc)), 1000, -200);
  var isResized = !isSameRect(rect, old);
  if (!isResized && Math.abs(before.x - frame.x) < 0.01 && Math.abs(before.width - frame.width) < 0.01) return false;
  var boards = guidesByBoard(doc, rects);
  var own = boards[index] || (boards[index] = []);
  if (isResized) doc.artboards[index].artboardRect = rect;
  rects[index] = rect;
  withGuideLayer(doc, function (layer) {
    layGuides(layer, own, rect, frame);
  });
  return true;
}

// Moves artboards apart where they overlap or come too close, with everything on
// them: to the right within a row, and whole rows down. Wider gaps stay. What
// would leave the canvas on the right goes where a new artboard would.
function reflowArtboards(doc, gapX) {
  var rects = boardRects(doc);
  var count = rects.length;
  if (count < 2) return false;
  var frames = allFrames(doc, rects, 1000, -200);

  // A row is what stands on one baseline
  var rows = [];
  for (var b = 0; b < count; b++) {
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

  var dx = [];
  var dy = [];
  var isMoved = false;
  var floor = null;
  for (var w = 0; w < rows.length; w++) {
    var down = floor !== null && rows[w].top > floor - 20 ? Math.round(floor - 24 - rows[w].top) : 0;
    floor = rows[w].bottom + down;
    var boards = rows[w].boards;
    boards.sort(function (a, b) {
      return rects[a][0] - rects[b][0];
    });
    var edge = null;
    for (var k = 0; k < boards.length; k++) {
      var board = boards[k];
      var push = edge !== null && edge + gapX - rects[board][0] > 1 ? Math.round(edge + gapX - rects[board][0]) : 0;
      dx[board] = push;
      dy[board] = down;
      if (push !== 0 || down !== 0) isMoved = true;
      edge = rects[board][2] + push;
    }
  }
  if (!isMoved) return false;

  var canvas = canvasOf(doc, rects);
  var moved = [];
  var homeless = [];
  for (var v = 0; v < count; v++) {
    var to = [rects[v][0] + dx[v], rects[v][1] + dy[v], rects[v][2] + dx[v], rects[v][3] + dy[v]];
    // One that stood out there already stays
    var isOut = dx[v] > 0 && to[2] > canvas.right - EDGE && rects[v][2] <= canvas.right - EDGE;
    moved.push(isOut ? null : to);
    if (isOut) homeless.push(v);
  }
  for (var e = 0; e < homeless.length; e++) {
    var out = homeless[e];
    var end = lowestIn(moved, frames, dy);
    var need = { width: rects[out][2] - rects[out][0], above: rects[out][1] - frames[out].y, below: frames[out].y - rects[out][3] };
    var home = end && placeFor(need, end, moved, canvas, 0, out);
    dx[out] = home ? home.x - rects[out][0] : 0;
    dy[out] = home ? home.y - frames[out].y : 0;
    moved[out] = [rects[out][0] + dx[out], rects[out][1] + dy[out], rects[out][2] + dx[out], rects[out][3] + dy[out]];
    frames[out] = { y: frames[out].y };
  }

  // Who belongs where, before anything moves
  var drawn = drawnItems(doc);
  var things = [{ items: drawn.items, owners: ownersOf(drawn.bounds, rects, 160) }];
  // What is hidden cannot be moved, so it is shown meanwhile
  var hidden = [];
  for (var hl = 0; hl < doc.layers.length; hl++) if (isHiddenLayer(doc.layers[hl])) hidden.push(doc.layers[hl]);
  var others = itemsOn(doc, isHiddenLayer);
  if (others.items.length > 0) things.push({ items: others.items, owners: ownersOf(others.bounds, rects, 160) });
  for (var hs = 0; hs < hidden.length; hs++) hidden[hs].visible = true;
  var guides = metricGuides(doc);
  var guideItems = [];
  var guideBounds = [];
  for (var g = 0; g < guides.length; g++) {
    guideItems.push(guides[g].item);
    guideBounds.push(measureGuide(guides[g]));
  }
  things.push({ items: guideItems, owners: ownersOf(guideBounds, rects, 1), layer: findLayerByName(doc, "Ductus_Metrics") });
  var own = ["Ductus_Ghost", "Ductus_Behind"];
  for (var o = 0; o < own.length; o++) {
    var ghosts = findLayerByName(doc, own[o]);
    if (!ghosts) continue;
    var ghostItems = [];
    var ghostBounds = [];
    for (var h = 0; h < ghosts.pageItems.length; h++) {
      ghostItems.push(ghosts.pageItems[h]);
      ghostBounds.push(ghosts.pageItems[h].geometricBounds);
    }
    things.push({ items: ghostItems, owners: ownersOf(ghostBounds, rects, 40), layer: ghosts });
  }

  for (var m = 0; m < count; m++) {
    if (dx[m] === 0 && dy[m] === 0) continue;
    var old = rects[m];
    try {
      doc.artboards[m].artboardRect = [old[0] + dx[m], old[1] + dy[m], old[2] + dx[m], old[3] + dy[m]];
      var name = boardName(doc.artboards[m]);
      if (initialLefts[name] !== undefined) initialLefts[name] += dx[m];
      // The artwork moves, it does not change
      delete fittedArtwork[name];
    } catch (_canvasErr) {
      // Past the end of the canvas: it stays, and so does what is on it
      dx[m] = 0;
      dy[m] = 0;
    }
  }
  for (var t = 0; t < things.length; t++) {
    var wasLocked = things[t].layer ? things[t].layer.locked : false;
    if (things[t].layer) things[t].layer.locked = false;
    for (var n = 0; n < things[t].items.length; n++) {
      var owner = things[t].owners[n];
      if (owner >= 0 && (dx[owner] !== 0 || dy[owner] !== 0)) things[t].items[n].translate(dx[owner], dy[owner]);
    }
    if (things[t].layer) things[t].layer.locked = wasLocked;
  }
  for (var hh = 0; hh < hidden.length; hh++) hidden[hh].visible = false;
  forgetGuides();
  return true;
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

expose({
  updateGlyphArtboardMetrics: function (opts) {
    try {
      var doc = fontDocument();
      var index = doc ? boardNamed(doc, String((opts && opts.glyphName) || "")) : -1;
      if (index < 0) return ok({ updated: false });

      var rects = boardRects(doc);
      var frame = glyphFrame(doc, rects[index], (opts && opts.unitsPerEm) || 1000);
      var shift = Number((opts && opts.deltaLsb) || 0) * frame.scale;
      var drawn = drawnItems(doc);
      var owners = ownersOf(drawn.bounds, rects, NEAR);
      var own = [];
      for (var i = 0; i < drawn.items.length; i++) {
        if (owners[i] !== index) continue;
        var b = drawn.bounds[i];
        if (shift !== 0) drawn.items[i].translate(shift, 0);
        own.push([b[0] + shift, b[1], b[2] + shift, b[3]]);
      }
      frame.width = Math.max(0, Number((opts && opts.advanceWidth) || 0)) * frame.scale;
      setArtboard(doc, index, rectAround(rects[index], frame, unionOf(own)), frame, rects);
      var name = boardName(doc.artboards[index]);
      initialWidths[name] = frame.width;
      initialLefts[name] = frame.x;
      delete fittedArtwork[name];
      reflowArtboards(doc, 24);
      return ok({ updated: true, widthPt: frame.width });
    } catch (e) {
      return fail(e);
    }
  },

  // Artboards follow what is drawn. One whose glyph has its metrics, because it
  // came with a font, grows around artwork that stands out and leaves them alone.
  // On others the glyph itself becomes wider with the artwork, and narrower again
  // when that is back in the box it had.
  autoFitArtboards: function (opts) {
    try {
      if (!autoFitEnabled) return ok({ resized: 0 });
      var doc = fontDocument();
      if (!doc || doc.artboards.length === 0) return ok({ resized: 0 });
      var padPt = opts && opts.padPt ? Number(opts.padPt) : 10;
      var gapX = opts && opts.gapX ? Number(opts.gapX) : 24;

      var rects = boardRects(doc);
      var frames = allFrames(doc, rects, opts && opts.unitsPerEm, opts && opts.descender);
      var drawn = drawnItems(doc);
      var owners = ownersOf(drawn.bounds, rects, 160);
      var boundsByBoard = [];
      for (var k = 0; k < rects.length; k++) boundsByBoard.push([]);
      for (var d = 0; d < owners.length; d++) if (owners[d] >= 0) boundsByBoard[owners[d]].push(drawn.bounds[d]);

      var resized = 0;
      for (var a = 0; a < rects.length; a++) {
        var name = boardName(doc.artboards[a]);
        if (!name || name.indexOf("Artboard ") === 0) continue;
        var frame = frames[a];
        if (initialWidths[name] === undefined) initialWidths[name] = frame.width;
        if (initialLefts[name] === undefined) initialLefts[name] = frame.x;
        var art = unionOf(boundsByBoard[a]);
        if (!art) continue;

        var edges = Math.round(art[0] * 100) + " " + Math.round(art[2] * 100);
        var isDrawnOn = fittedArtwork[name] !== undefined && fittedArtwork[name] !== edges;
        fittedArtwork[name] = edges;
        if (isDrawnOn && !frame.isBoxed) {
          var left = initialLefts[name];
          var right = left + initialWidths[name];
          // A sidebearing narrower than the padding is one that somebody chose
          if (art[0] < left - 0.5) left = Math.floor(art[0] - padPt);
          if (art[2] > right + 0.5) right = Math.ceil(art[2] + padPt);
          frame.x = left;
          frame.width = right - left;
        }
        try {
          if (setArtboard(doc, a, rectAround(rects[a], frame, art), frame, rects)) resized++;
        } catch (_canvasErr) {
          // Past the end of the canvas: the artboard stays as it is
        }
      }
      if (resized > 0) reflowArtboards(doc, gapX);
      return ok({ resized: resized });
    } catch (e) {
      return fail(e);
    }
  }
});
