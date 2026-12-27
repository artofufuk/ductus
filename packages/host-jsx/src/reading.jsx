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
    var key = keyOf([b[0], b[1], b[2], b[3], path.pathPoints.length, path.length, path.area, path.closed ? 1 : 0, parseInt(fillOf(path).substr(1) || "0", 16), numberOf(gradientOf(path) + blendOf(path))]);
    (reading.byArtboard[leaf.owner] || (reading.byArtboard[leaf.owner] = [])).push({ item: path, key: key });
  }
  return reading;
}

expose({
  getActiveGlyph: function (opts) {
    try {
      if (app.documents.length === 0) return ok({ glyphName: null });
      var doc = app.activeDocument;
      if (String(doc.name).indexOf("Ductus_Kerning") === 0) {
        return ok({ glyphName: null });
      }
      var count = doc.artboards.length;
      if (count === 0) return ok({ glyphName: null });
      var upm = (opts && opts.unitsPerEm) ? Number(opts.unitsPerEm) : 1000;

      var targetIdx = -1;

      // 1. If the user selected an object on the canvas, pick the artboard that owns it
      if (doc.selection && doc.selection.length > 0) {
        var sel = doc.selection[0];
        if (sel && sel.geometricBounds) {
          var gb = sel.geometricBounds;
          var bestArea = 0;
          for (var i = 0; i < count; i++) {
            var r = doc.artboards[i].artboardRect;
            var area = overlapArea(gb, r);
            if (area > bestArea) {
              bestArea = area;
              targetIdx = i;
            }
          }
          if (targetIdx < 0) {
            var cx = (gb[0] + gb[2]) / 2;
            var cy = (gb[1] + gb[3]) / 2;
            var bestDist = 160;
            for (var j = 0; j < count; j++) {
              var r2 = doc.artboards[j].artboardRect;
              var dx = cx < r2[0] ? r2[0] - cx : (cx > r2[2] ? cx - r2[2] : 0);
              var dy = cy > r2[1] ? cy - r2[1] : (cy < r2[3] ? r2[3] - cy : 0);
              var d = Math.sqrt(dx * dx + dy * dy);
              if (d < bestDist) {
                bestDist = d;
                targetIdx = j;
              }
            }
          }
        }
      }

      // 2. Otherwise fall back to the active artboard (or the glyph artboard in view if user panned away)
      if (targetIdx < 0) {
        targetIdx = doc.artboards.getActiveArtboardIndex();
        try {
          if (doc.views && doc.views.length > 0 && count > 1) {
            var vBounds = doc.views[0].bounds; // [left, top, right, bottom]
            var vCenter = doc.views[0].centerPoint;
            var curR = targetIdx >= 0 && targetIdx < count ? doc.artboards[targetIdx].artboardRect : null;
            if (!curR || overlapArea(curR, vBounds) <= 0) {
              var bestViewIdx = -1;
              var bestViewDist = 1e9;
              for (var vi = 0; vi < count; vi++) {
                var vn = String(doc.artboards[vi].name || "").replace(/^\s+|\s+$/g, "");
                if (!vn || vn.indexOf("Artboard ") === 0 || isHelperName(vn)) continue;
                var vr = doc.artboards[vi].artboardRect;
                if (overlapArea(vr, vBounds) > 0) {
                  var vcx = (vr[0] + vr[2]) / 2;
                  var vcy = (vr[1] + vr[3]) / 2;
                  var vd = Math.sqrt(Math.pow(vcx - vCenter[0], 2) + Math.pow(vcy - vCenter[1], 2));
                  if (vd < bestViewDist) {
                    bestViewDist = vd;
                    bestViewIdx = vi;
                  }
                }
              }
              if (bestViewIdx >= 0) targetIdx = bestViewIdx;
            }
          }
        } catch (_viewErr) {}
      }
      if (targetIdx < 0 || targetIdx >= count) return ok({ glyphName: null });

      var ab = doc.artboards[targetIdx];
      var abName = String(ab.name || "").replace(/^\s+|\s+$/g, "");
      if (!abName || abName.indexOf("Artboard ") === 0 || isHelperName(abName)) {
        return ok({ glyphName: null });
      }

      var abRect = ab.artboardRect; // [left, top, right, bottom]
      var frame = glyphFrame(doc, abRect, upm);
      var advanceWidth = Math.round(frame.width / frame.scale);

      // Measure live artwork bounds on this artboard for real-time LSB / RSB
      var minX = 1e9;
      var maxX = -1e9;
      var hasArtwork = false;
      var drawn = itemsOn(doc, isUserDrawLayer);
      for (var di = 0; di < drawn.length; di++) {
        var igb = drawn[di].geometricBounds;
        if (!rectsIntersect(igb, abRect)) continue;
        minX = Math.min(minX, igb[0]);
        maxX = Math.max(maxX, igb[2]);
        hasArtwork = true;
      }

      var lsb = hasArtwork ? Math.round((minX - frame.x) / frame.scale) : null;
      var rsb = hasArtwork ? Math.round((frame.x + frame.width - maxX) / frame.scale) : null;

      return ok({
        glyphName: abName,
        advanceWidth: advanceWidth,
        lsb: lsb,
        rsb: rsb,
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

  pullArtboards: function (opts) {
    try {
      if (app.documents.length === 0) return fail("No active Illustrator document.");
      var doc = app.activeDocument;
      if (String(doc.name).indexOf("Ductus_Kerning") === 0) {
        return ok({ artboards: [] });
      }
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
      var pending = 0;
      var results = [];
      for (var ai = 0, artboardCount = doc.artboards.length; ai < artboardCount; ai++) {
        var ab = doc.artboards[ai];
        var name = String(ab.name || "").replace(/^\s+|\s+$/g, "");
        if (!name || name.indexOf("Artboard ") === 0 || isHelperName(name)) continue;

        var frame = reading.frames[ai];
        var own = reading.byArtboard[ai] || [];
        var key = keyOf([frame.x, frame.y, frame.width, frame.em, unitsPerEm]);
        for (var ci = 0; ci < own.length; ci++) key += own[ci].key;
        if (isHidden) {
          results.push({ glyphName: name, key: "", unchanged: true });
          continue;
        }
        if (known[name] === key) {
          results.push({ glyphName: name, key: key, unchanged: true });
          continue;
        }
        if (known[name] !== undefined && known[name] === TRUSTED) {
          results.push({ glyphName: name, key: key, unchanged: true });
          continue;
        }
        if (new Date().getTime() - started > budget) {
          pending++;
          results.push({ glyphName: name, key: "", pending: true });
          continue;
        }
        var paths = [];
        for (var oi = 0; oi < own.length; oi++) paths.push(pathItemToText(own[oi].item));
        // A letter that is not back on its artboard, because the user has undone that
        var away = reading.away[ai] || { x: 0, y: 0 };

        results.push({
          glyphName: name,
          key: key,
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
