/**
 * The chart: a fixed place for each of the usual letters, in rows of one kind.
 * The panel says which `{ row, column }` a letter has; where that is on the
 * canvas follows from the letters that are in their places already. Nothing is
 * kept in the document, so one that somebody has arranged in another way is
 * known by that, and its new letters go after the last one as ever.
 */

// In points. A column has room for a letter as wide as 1.1 of the usual em, and
// a row for accents and descenders.
var CHART_COLUMN = CELL_HEIGHT * 1.1 + GAP_X;

var CHART_ROW = CELL_HEIGHT * 1.5 + GAP_Y;

/** The value that most of `values` have, to a point, with how many: { value, count }. */
function mostCommon(values) {
  var counts = {};
  var best = { value: 0, count: 0 };
  for (var i = 0; i < values.length; i++) {
    var key = "_" + Math.round(values[i]);
    counts[key] = (counts[key] || 0) + 1;
    if (counts[key] > best.count) best = { value: values[i], count: counts[key] };
  }
  return best;
}

// Where the first place of the chart is, { x, y }, y being the baseline of the
// first row. Null when fewer than half of the letters are in their places.
function chartIn(names, frames, seats) {
  var lefts = [];
  var lines = [];
  for (var i = 0; i < names.length; i++) {
    var seat = seats["_" + names[i]];
    if (!seat) continue;
    lefts.push(frames[i].x - seat.column * CHART_COLUMN);
    lines.push(frames[i].y + seat.row * CHART_ROW);
  }
  var x = mostCommon(lefts);
  var y = mostCommon(lines);
  return x.count > 0 && x.count * 2 >= lefts.length && y.count * 2 >= lines.length ? { x: x.value, y: y.value } : null;
}

/** The chart as the panel sends it, { seats: { name: [row, column] }, rows }, with keys that no property of an object has. */
function readChart(given) {
  var seats = {};
  for (var name in given.seats) if (given.seats.hasOwnProperty(name)) seats["_" + name] = { row: given.seats[name][0], column: given.seats[name][1] };
  return { seats: seats, rows: given.rows };
}

function boardNames(doc) {
  var names = [];
  for (var i = 0, count = doc.artboards.length; i < count; i++) names.push(boardName(doc.artboards[i]));
  return names;
}

// Where a new artboard goes in a document that is arranged as the chart, as
// placeFor() says it, or null for the usual place. `left` is how far it reaches
// before the origin of the glyph, not above 0. Letters without a place in the
// chart stand below it. Neighbors that have become too wide make room.
function placeInChart(doc, chart, name, size, left, metrics) {
  var rects = boardRects(doc);
  var frames = allFrames(doc, rects, metrics.unitsPerEm, metrics.descender);
  var origin = chartIn(boardNames(doc), frames, chart.seats);
  if (!origin) return null;
  var canvas = canvasOf(doc, rects);
  var seat = chart.seats["_" + name];
  if (!seat) return placeBelow(origin.y - chart.rows * CHART_ROW, origin.x, size, rects, frames, canvas);
  var y = origin.y - seat.row * CHART_ROW;
  var x = origin.x + seat.column * CHART_COLUMN + left;
  if (y - size.below < canvas.bottom + EDGE || y + size.above > canvas.top || x < canvas.left) return null;
  var limit = origin.x + (seat.column + 1) * CHART_COLUMN;
  // A letter before it that has become wide pushes it on; those after it are pushed by it
  for (var i = 0; i < rects.length; i++) {
    if (Math.abs(frames[i].y - y) > 10 || frames[i].x > origin.x + seat.column * CHART_COLUMN) continue;
    if (rects[i][2] + GAP_X > x) x = rects[i][2] + GAP_X;
  }
  if (x >= limit) return null;
  var place = [x, y + size.above, x + size.width, y - size.below];
  if (place[2] > canvas.right - EDGE) return null;
  if (neighborIn(place, rects) && !makeRoom(doc, y, place, canvas, metrics)) return null;
  return { x: x, y: y, isNewRow: false };
}

/** The place of a letter that the chart does not have, `line` being the baseline of the first row below it. */
function placeBelow(line, x, size, rects, frames, canvas) {
  var last = -1;
  for (var i = 0; i < rects.length; i++) {
    if (frames[i].y > line + 10) continue;
    var down = last < 0 ? -1e9 : frames[i].y - frames[last].y;
    if (down < -10 || (down <= 10 && rects[i][0] > rects[last][0])) last = i;
  }
  // Rows begin where the chart does
  var known = [[x, line, x, line]].concat(rects);
  if (last >= 0) return placeFor(size, { rect: rects[last], y: frames[last].y, rowBottom: rowBottomOf(rects[last], rects) }, known, canvas, ROW_SLACK * CELL_HEIGHT, 0);
  if (line - size.below < canvas.bottom + EDGE) return null;
  var free = roomInRow(x, line, size, canvas.right - EDGE, rects);
  return free === null ? null : { x: free, y: line, isNewRow: true };
}

/** Moves the letters of the row at `y` that `place` would lie on to the right. False when there is no room, or when something else stands there. */
function makeRoom(doc, y, place, canvas, metrics) {
  var art = settledArtwork(doc, metrics.unitsPerEm, metrics.descender);
  var row = [];
  var dx = [];
  var dy = [];
  for (var i = 0; i < art.rects.length; i++) {
    dx.push(0);
    dy.push(0);
    if (art.rects[i][2] <= place[0]) continue;
    if (Math.abs(art.frames[i].y - y) <= 10) row.push(i);
    else if (neighborIn(place, [art.rects[i]])) return false;
  }
  row.sort(function (a, b) {
    return art.rects[a][0] - art.rects[b][0];
  });
  var edge = place[2] + GAP_X;
  for (var k = 0; k < row.length; k++) {
    var rect = art.rects[row[k]];
    if (rect[0] >= edge - 0.5) break;
    dx[row[k]] = Math.ceil(edge - rect[0]);
    edge = rect[2] + dx[row[k]] + GAP_X;
    if (edge - GAP_X > canvas.right - EDGE) return false;
  }
  moveArtboards(doc, art, dx, dy);
  keepArtwork(art);
  return true;
}

// Where every letter goes when they are arranged as the chart: { x, y } with a
// number for each artboard. Artboards that are no letters stay, and letters go
// around them. Without `isLoose` rows of the chart that nobody uses take no
// room, and neither do places. Null when it does not fit on the canvas.
function movesIntoChart(names, art, chart, order, canvas, isLoose) {
  var rows = [];
  var others = [];
  var fixed = [];
  var moves = { x: [], y: [] };
  var i;
  for (i = 0; i < names.length; i++) {
    moves.x.push(0);
    moves.y.push(0);
    if (!isGlyphName(names[i])) {
      fixed.push(art.rects[i]);
      continue;
    }
    var seat = chart.seats["_" + names[i]];
    if (!seat) others.push(i);
    else (rows[seat.row] || (rows[seat.row] = [])).push({ board: i, column: seat.column });
  }
  others.sort(function (a, b) {
    var first = order["_" + names[a]];
    var second = order["_" + names[b]];
    return (first === undefined ? 1e9 : first) - (second === undefined ? 1e9 : second) || a - b;
  });
  var aboves = [];
  for (i = 0; i < names.length; i++) if (isGlyphName(names[i])) aboves.push(art.rects[i][1] - art.frames[i].y);
  var above = mostCommon(aboves).value;
  var left = canvas.left + EDGE;
  var right = canvas.right - EDGE;
  var line = canvas.top - EDGE - above;
  var floor = canvas.top - EDGE + GAP_Y;

  function sizeOf(board) {
    var rect = art.rects[board];
    var y = art.frames[board].y;
    return { width: rect[2] - rect[0], above: rect[1] - y, below: y - rect[3] };
  }
  // Puts letters on one baseline, not above `y`: { boards, xs }, their edges as they would be. Null where the row is not on the canvas
  function set(places, y) {
    var highest = 0;
    var lowest = 0;
    var p;
    for (p = 0; p < places.length; p++) {
      highest = Math.max(highest, places[p].size.above);
      lowest = Math.max(lowest, places[p].size.below);
    }
    y = Math.min(y, floor - GAP_Y - highest);
    if (y - lowest < canvas.bottom + EDGE) return null;
    var edge = left;
    for (p = 0; p < places.length; p++) {
      var own = places[p];
      var x = roomInRow(Math.max(edge, own.x), y, own.size, right, fixed);
      if (x === null) return null;
      moves.x[own.board] = x - art.rects[own.board][0];
      moves.y[own.board] = y - art.frames[own.board].y;
      edge = x + own.size.width + GAP_X;
    }
    floor = y - lowest;
    return { y: y };
  }

  var last = isLoose ? chart.rows : rows.length;
  for (var r = 0; r < last; r++) {
    var own = rows[r];
    if (!own) {
      if (isLoose) line -= CHART_ROW;
      continue;
    }
    own.sort(function (a, b) {
      return a.column - b.column;
    });
    var places = [];
    for (var s = 0; s < own.length; s++) {
      var before = Math.min(0, art.rects[own[s].board][0] - art.frames[own[s].board].x);
      places.push({ board: own[s].board, size: sizeOf(own[s].board), x: isLoose ? left + own[s].column * CHART_COLUMN + before : left });
    }
    var row = set(places, line);
    if (!row) return null;
    line = isLoose ? row.y - CHART_ROW : floor - GAP_Y - above;
  }
  for (var from = 0; from < others.length; ) {
    var next = [];
    var width = 0;
    for (; from < others.length; from++) {
      var size = sizeOf(others[from]);
      if (next.length > 0 && width + size.width > right - left - ROW_SLACK * CELL_HEIGHT) break;
      next.push({ board: others[from], size: size, x: left });
      width += size.width + GAP_X;
    }
    // Something that stands in the way makes a row shorter
    var placed = set(next, line);
    while (!placed && next.length > 1 && fixed.length > 0) {
      next.pop();
      from--;
      placed = set(next, line);
    }
    if (!placed) return null;
    line = floor - GAP_Y - above;
  }
  return moves;
}

/** What keeps artwork from moving with its artboard, as a sentence, or "". */
function whatIsLocked(doc) {
  for (var l = 0; l < doc.layers.length; l++) {
    var layer = doc.layers[l];
    if (isOurLayer(layer)) continue;
    if (layer.locked && layer.pageItems.length > 0) return "The layer \"" + layer.name + "\" is locked, and what is on it would stay behind. Unlock it first";
    for (var i = 0, count = layer.pageItems.length; i < count; i++) {
      if (layer.pageItems[i].locked) return "Something on the layer \"" + layer.name + "\" is locked and would stay behind. Choose Object > Unlock All first";
    }
  }
  return "";
}

expose({
  /** Puts all letters into the places of the chart, with everything on their artboards. `order` has those that it does not have. */
  arrangeArtboards: function (opts) {
    try {
      return withShownDocument(function (doc) {
        if (!doc) return fail("No open Illustrator document.");
        var locked = whatIsLocked(doc);
        if (locked) return ok({ moved: 0, reason: locked });
        var art = settledArtwork(doc, opts.unitsPerEm, opts.descender);
        var names = boardNames(doc);
        var chart = readChart(opts.chart);
        var order = {};
        for (var i = 0; i < opts.order.length; i++) order["_" + opts.order[i]] = i;
        var canvas = canvasOf(doc, art.rects);
        var moves = movesIntoChart(names, art, chart, order, canvas, true) || movesIntoChart(names, art, chart, order, canvas, false);
        if (!moves) return ok({ moved: 0, reason: "There is not enough room on the canvas to arrange all artboards" });
        var moved = 0;
        for (var m = 0; m < names.length; m++) if (Math.abs(moves.x[m]) > 0.01 || Math.abs(moves.y[m]) > 0.01) moved++;
        if (moved > 0) {
          moveArtboards(doc, art, moves.x, moves.y);
          keepArtwork(art);
          app.executeMenuCommand("fitall");
        }
        return ok({ moved: moved, reason: "" });
      });
    } catch (e) {
      return fail(e);
    }
  }
});
