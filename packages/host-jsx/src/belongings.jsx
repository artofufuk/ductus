/** Which path belongs to which artboard. */

function rectsIntersect(a, b) {
  // Illustrator bounds: [left, top, right, bottom] where top > bottom
  return !(a[2] < b[0] || a[0] > b[2] || a[3] > b[1] || a[1] < b[3]);
}

function isSameRect(a, b) {
  for (var i = 0; i < 4; i++) if (Math.abs(a[i] - b[i]) > 0.01) return false;
  return true;
}

function boardRects(doc) {
  var rects = [];
  var boards = doc.artboards;
  for (var i = 0, count = boards.length; i < count; i++) {
    var r = boards[i].artboardRect;
    rects.push([r[0], r[1], r[2], r[3]]);
  }
  return rects;
}

// Artboards that are no letters begin with "_", apart from parts that letters are made of
function isHelperName(name) {
  return name.charAt(0) === "_" && !/^_(part|smart)\./.test(name);
}

function boardName(artboard) {
  return String(artboard.name || "").replace(/^\s+|\s+$/g, "");
}

/** Whether a trimmed artboard name is Illustrator's own default name in any language. */
function isDefaultBoardName(name) {
  if (name.indexOf("Artboard ") === 0) return true;
  if (measuresInUse && measuresInUse.defaultBoardPrefix && name.indexOf(measuresInUse.defaultBoardPrefix) === 0) return true;
  // "Zeichenfläche 1", "画板 1" and, of a copy, "画板 1 拷贝"
  return /^\S.*\S\s+\d+(\s+\S+)?$/.test(name);
}

/** Whether an artboard is for a letter: Illustrator's own names and those of helpers are none. */
function isGlyphBoard(artboard) {
  return isGlyphName(boardName(artboard));
}

function isGlyphName(name) {
  return name !== "" && !isDefaultBoardName(name) && !isHelperName(name);
}

function boardNamed(doc, name) {
  for (var i = 0, count = doc.artboards.length; i < count; i++) if (boardName(doc.artboards[i]) === name) return i;
  return -1;
}

/** The left, top, right and bottom of several bounds; null for none. */
function unionOf(boundsList) {
  var all = null;
  for (var i = 0; i < boundsList.length; i++) {
    var b = boundsList[i];
    if (!all) all = [b[0], b[1], b[2], b[3]];
    else all = [Math.min(all[0], b[0]), Math.max(all[1], b[1]), Math.max(all[2], b[2]), Math.min(all[3], b[3])];
  }
  return all;
}

/** The top-level items on the layers that `isWanted`. */
function itemsOn(doc, isWanted) {
  var items = [];
  for (var li = 0; li < doc.layers.length; li++) {
    var layer = doc.layers[li];
    if (!isWanted(layer)) continue;
    for (var pi = 0, count = layer.pageItems.length; pi < count; pi++) items.push(layer.pageItems[pi]);
  }
  return items;
}

/**
 * How far a path may be from an artboard that it does not touch and still
 * belong to it: a fifth of an em. Sketches lie further off.
 */
var NEAR = 36;

function gapBetween(bounds, rect) {
  var dx = Math.max(rect[0] - bounds[2], bounds[0] - rect[2], 0);
  var dy = Math.max(bounds[3] - rect[1], rect[3] - bounds[1], 0);
  return Math.sqrt(dx * dx + dy * dy);
}

/** Artboards by their upper edge, so that few have to be looked at for one place. */
function shelvesOf(rects) {
  var shelves = [];
  var byTop = {};
  for (var i = 0; i < rects.length; i++) {
    var top = "_" + Math.round(rects[i][1]);
    if (!byTop[top]) shelves.push((byTop[top] = { top: rects[i][1], bottom: rects[i][3], indexes: [] }));
    byTop[top].bottom = Math.min(byTop[top].bottom, rects[i][3]);
    byTop[top].indexes.push(i);
  }
  return shelves;
}

// The artboard that each path belongs to, as an index or -1: the one that has
// most of it, or the nearest when it is on none, like a mark that stands above
// or before its letter. No path belongs to two.
function ownersOf(boundsList, rects, farthest) {
  var rows = shelvesOf(rects);
  var owners = [];
  for (var p = 0; p < boundsList.length; p++) {
    var bounds = boundsList[p];
    var owner = -1;
    var most = 0;
    var nearest = farthest;
    for (var r = 0; r < rows.length; r++) {
      if (rows[r].bottom - bounds[1] > farthest || bounds[3] - rows[r].top > farthest) continue;
      var indexes = rows[r].indexes;
      for (var k = 0; k < indexes.length; k++) {
        var rect = rects[indexes[k]];
        if (rect[0] - bounds[2] > farthest || bounds[0] - rect[2] > farthest) continue;
        var area = overlapArea(bounds, rect);
        if (area > most) {
          most = area;
          owner = indexes[k];
        } else if (most === 0) {
          var gap = gapBetween(bounds, rect);
          if (gap < nearest) {
            nearest = gap;
            owner = indexes[k];
          }
        }
      }
    }
    owners.push(owner);
  }
  return owners;
}

// A part of a compound path that is too far from every artboard goes with the
// other parts, like the first dot of a dieresis that stands before its artboard.
function adoptParts(items, owners) {
  function compoundOf(item) {
    var parent = item.parent;
    return parent && parent.typename === "CompoundPathItem" ? parent.geometricBounds.join() : "";
  }
  for (var i = 0; i < items.length; i++) {
    if (owners[i] >= 0) continue;
    var compound = compoundOf(items[i]);
    // The parts of one compound path follow each other
    for (var step = -1; compound && owners[i] < 0 && step <= 1; step += 2) {
      for (var k = i + step; k >= 0 && k < items.length && compoundOf(items[k]) === compound; k += step) {
        if (owners[k] < 0) continue;
        owners[i] = owners[k];
        break;
      }
    }
  }
  return owners;
}

/** The indexes of the artboards by "_" and their names. */
function boardsByName(doc) {
  var indexes = {};
  for (var i = doc.artboards.length - 1; i >= 0; i--) indexes["_" + boardName(doc.artboards[i])] = i;
  return indexes;
}

function overlapArea(a, b) {
  // Bounds: [left, top, right, bottom] where top > bottom
  var ox = Math.min(a[2], b[2]) - Math.max(a[0], b[0]);
  var oy = Math.min(a[1], b[1]) - Math.max(a[3], b[3]);
  if (ox <= 0 || oy <= 0) return 0;
  return ox * oy;
}
