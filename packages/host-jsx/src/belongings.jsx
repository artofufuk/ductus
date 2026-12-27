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
  for (var i = 0, count = doc.artboards.length; i < count; i++) {
    var r = doc.artboards[i].artboardRect;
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

/** The top-level items that the user drew, and their bounds. */
function drawnItems(doc) {
  return itemsOn(doc, isUserDrawLayer);
}

function itemsOn(doc, isWanted) {
  var found = { items: [], bounds: [] };
  for (var li = 0; li < doc.layers.length; li++) {
    var layer = doc.layers[li];
    if (!isWanted(layer)) continue;
    for (var pi = 0, count = layer.pageItems.length; pi < count; pi++) {
      var item = layer.pageItems[pi];
      found.items.push(item);
      found.bounds.push(item.geometricBounds);
    }
  }
  return found;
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

// The artboard that each path belongs to, as an index or -1: the one that has
// most of it, or the nearest when it is on none, like a mark that stands above
// or before its letter. No path belongs to two.
function ownersOf(boundsList, rects, farthest) {
  var rows = [];
  var rowByTop = {};
  for (var i = 0; i < rects.length; i++) {
    var top = "_" + Math.round(rects[i][1]);
    if (!rowByTop[top]) {
      rowByTop[top] = { top: rects[i][1], bottom: rects[i][3], indexes: [] };
      rows.push(rowByTop[top]);
    }
    rowByTop[top].bottom = Math.min(rowByTop[top].bottom, rects[i][3]);
    rowByTop[top].indexes.push(i);
  }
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

// The paths that the user drew on an artboard, the ones that a sync reads
function drawnPathsOn(artboardRect, survey) {
  if (!survey.owners) {
    var bounds = [];
    var items = [];
    for (var i = 0; i < survey.paths.length; i++) {
      bounds.push(survey.paths[i].bounds);
      items.push(survey.paths[i].item);
    }
    survey.owners = adoptParts(items, ownersOf(bounds, survey.rects, NEAR));
  }
  var found = [];
  for (var j = 0; j < survey.paths.length; j++) {
    if (survey.owners[j] >= 0 && survey.rects[survey.owners[j]] === artboardRect) found.push(survey.paths[j].item);
  }
  return found;
}

// Everything that work on single glyphs has to know about the document, read
// once for all of them: asking for it per glyph takes minutes in a large font.
function surveyDocument(doc) {
  var items = [];
  for (var li = 0; li < doc.layers.length; li++) {
    var layer = doc.layers[li];
    if (!isUserDrawLayer(layer)) continue;
    for (var pi = 0, pageItemCount = layer.pageItems.length; pi < pageItemCount; pi++) {
      collectPathItems(layer.pageItems[pi], items);
    }
  }
  var survey = { paths: [], rects: [], indexes: {} };
  for (var i = 0; i < items.length; i++) {
    survey.paths.push({ item: items[i], bounds: items[i].geometricBounds });
  }
  for (var ai = 0, artboardCount = doc.artboards.length; ai < artboardCount; ai++) {
    var artboard = doc.artboards[ai];
    survey.rects.push(artboard.artboardRect);
    survey.indexes["_" + String(artboard.name || "").replace(/^\s+|\s+$/g, "")] = ai;
  }
  return survey;
}

function surveyedRect(survey, name) {
  var index = survey.indexes["_" + name];
  return index === undefined ? null : survey.rects[index];
}

function overlapArea(a, b) {
  // Bounds: [left, top, right, bottom] where top > bottom
  var ox = Math.min(a[2], b[2]) - Math.max(a[0], b[0]);
  var oy = Math.min(a[1], b[1]) - Math.max(a[3], b[3]);
  if (ox <= 0 || oy <= 0) return 0;
  return ox * oy;
}
