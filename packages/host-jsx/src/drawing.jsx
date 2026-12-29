/** Outlines on the artboards. */

/** A path in `parent` for each contour. A single point is none. */
function addPaths(parent, contours, frame) {
  var paths = [];
  // The newest path comes first in Illustrator's lists, so the last contour is
  // drawn first: read again they have the order that other masters have, too
  for (var c = contours.length - 1; c >= 0; c--) {
    var nodes = contours[c].nodes || [];
    if (nodes.length < 2) continue;
    var path = parent.pathItems.add();
    for (var n = 0; n < nodes.length; n++) placePoint(path.pathPoints.add(), nodes[n], frame);
    path.closed = Boolean(contours[c].closed);
    paths.push(path);
  }
  return paths;
}

// One compound path, or in a color font one for each run of contours with the
// same color. Adds every item drawn to `all` when given, and gives back the one in front.
function drawContours(layer, contours, frame, fillColor, all) {
  var front = null;
  for (var end = contours.length; end > 0; ) {
    var fill = contours[end - 1].fill || "";
    var gradient = contours[end - 1].gradient;
    var paint = paintOf(contours[end - 1]);
    var start = end - 1;
    while (start > 0 && paintOf(contours[start - 1]) === paint) start--;
    var run = contours.slice(start, end);
    var drawn = (gradient && drawWithGradient(layer, run, frame, gradient)) || drawCompound(layer, run, frame, fill ? colorOf(fill) : fillColor);
    if (drawn && contours[end - 1].blend) setBlend(drawn, contours[end - 1].blend);
    if (drawn && all) all.push(drawn);
    front = drawn || front;
    end = start;
  }
  return front;
}

// Illustrator fits a gradient to the box of what it fills, and lets nobody say
// where it is. So the contours are drawn where the gradient is level and of a
// known length, filled there, and brought to their place with it.
var LEVEL_LENGTH = 100;

function drawWithGradient(layer, contours, frame, gradient) {
  function placed(point) {
    return [frame.x + point[0] * frame.scale, frame.y + point[1] * frame.scale];
  }
  var start = placed(gradient.start);
  var end = placed(gradient.end);
  var side = placed(gradient.side);
  var a = end[0] - start[0];
  var b = end[1] - start[1];
  var c = side[0] - start[0];
  var d = side[1] - start[1];
  var area = a * d - b * c;
  if (Math.abs(area) < 1e-4 || !gradient.stops || gradient.stops.length === 0) return null;
  function level(x, y) {
    var dx = frame.x + x * frame.scale - start[0];
    var dy = frame.y + y * frame.scale - start[1];
    return [(LEVEL_LENGTH * (dx * d - dy * c)) / area, (LEVEL_LENGTH * (dy * a - dx * b)) / area];
  }
  var turned = [];
  var reach = [0, 0];
  var box = null;
  for (var i = 0; i < contours.length; i++) {
    var nodes = [];
    for (var n = 0; n < (contours[i].nodes || []).length; n++) {
      var node = contours[i].nodes[n];
      var at = level(node.x, node.y);
      var into = level(node.inX, node.inY);
      var out = level(node.outX, node.outY);
      nodes.push({ x: at[0], y: at[1], inX: into[0], inY: into[1], outX: out[0], outY: out[1], smooth: node.smooth });
      box = box ? [Math.min(box[0], at[0]), Math.min(box[1], at[1]), Math.max(box[2], at[0]), Math.max(box[3], at[1])] : [at[0], at[1], at[0], at[1]];
    }
    turned.push({ closed: contours[i].closed, nodes: nodes });
  }
  var compound = drawCompound(layer, turned, { x: 0, y: 0, scale: 1 }, null);
  if (!compound) return null;
  var doc = fontDocument();
  var isRadial = gradient.type !== "linear";
  if (isRadial && (Math.abs(box[0] + box[2]) > 0.1 * (box[2] - box[0]) || Math.abs(box[1] + box[3]) > 0.1 * (box[3] - box[1]))) {
    // A radial one is in the middle of the box, which two single points put where the center is
    reach = [Math.max(-box[0], box[2]), Math.max(-box[1], box[3])];
    compound.pathItems.add().setEntirePath([[-reach[0], -reach[1]]]);
    compound.pathItems.add().setEntirePath([[reach[0], reach[1]]]);
  }
  var drawn = null;
  for (var p = 0; !drawn && p < compound.pathItems.length; p++) if (compound.pathItems[p].pathPoints.length > 1) drawn = compound.pathItems[p];
  if (!drawn) {
    compound.remove();
    return null;
  }
  var color = new GradientColor();
  color.gradient = gradientSwatch(doc, isRadial, [{ at: 0, color: [0, 0, 0, 255] }, { at: 1, color: [255, 255, 255, 255] }]);
  drawn.fillColor = color;
  var given = gradientEnds(drawn.fillColor);
  var length = Math.sqrt(Math.pow(given[1][0] - given[0][0], 2) + Math.pow(given[1][1] - given[0][1], 2)) / LEVEL_LENGTH;
  color = new GradientColor();
  // The colors of a sweeping gradient go once around, however large the circle is
  if (gradient.type === "sweep") length = 1;
  color.gradient = gradientSwatch(doc, isRadial, stopsWithin(gradient.stops, isRadial ? 0 : given[0][0] / LEVEL_LENGTH, Math.max(1e-3, length)));
  drawn.fillColor = color;
  var move = new Matrix();
  move.mValueA = a / LEVEL_LENGTH;
  move.mValueB = b / LEVEL_LENGTH;
  move.mValueC = c / LEVEL_LENGTH;
  move.mValueD = d / LEVEL_LENGTH;
  move.mValueTX = start[0];
  move.mValueTY = start[1];
  if (gradient.type === "sweep") compound.note = SWEEP;
  compound.transform(move, true, false, true, false, 1, Transformation.DOCUMENTORIGIN);
  return compound;
}

// A layer that Illustrator no longer knows gives an error when it is drawn on, or
// takes the whole program down, so it is looked up again before another attempt.
// One compound path, so that counters stay open. Calls of other panels can run
// in the middle of this one, and Illustrator then clears a compound path that
// is still empty; that is noticed as an error, and the path is drawn again.
function drawCompound(layer, contours, frame, fillColor) {
  var layerName = String(layer.name);
  for (var attempt = 1; ; attempt++) {
    var compound = null;
    try {
      if (attempt > 1) layer = findLayerByName(fontDocument(), layerName) || layer;
      compound = layer.compoundPathItems.add();
      var paths = addPaths(compound, contours, frame);
      for (var i = 0; i < paths.length; i++) {
        paths[i].evenodd = false;
        paths[i].filled = true;
        paths[i].stroked = false;
        paths[i].fillColor = fillColor || ink();
      }
      if (paths.length > 0) return compound;
      compound.remove();
      return null;
    } catch (e) {
      try {
        if (compound) compound.remove();
      } catch (_gone) {}
      if (attempt === 5) throw e;
    }
  }
}

/** True when an item and every parent group or layer up to the document can be edited. */
function isItemEditable(item) {
  if (!item) return true;
  if (item.locked || item.editable === false) return false;
  for (var p = item.parent; p && p.typename !== "Document"; p = p.parent) {
    if (p.locked || p.editable === false) return false;
  }
  return true;
}

/** Before anything of a letter is touched: with the first of three paths changed and the second one locked it would be neither old nor new. */
function assertEditable(paths, glyphName) {
  for (var i = 0; i < paths.length; i++) if (!isItemEditable(paths[i])) throw new Error(String(glyphName) + " is locked");
}

// Puts the outline of a glyph on its artboard. Paths whose points only moved
// keep their appearance; else they are drawn again as one compound path, which
// is added to `drawn` for takeUp(). The box of the glyph is `art.frames[index]`.
function replaceOutline(doc, art, index, glyph, opts, drawn, always) {
  var frame = art.frames[index];
  var leaves = pathsOf(art, index);
  var paths = [];
  for (var l = 0; l < leaves.length; l++) paths.push(leaves[l].item);
  var contours = glyph.contours || [];
  var hasSame = !always && hasSamePoints(paths, contours) && hasSameAppearance(doc, paths, contours);
  // Of a locked letter the width can change all the same
  if (hasSame && isInPlace(paths, contours, frame, 0)) return;
  assertEditable(paths, glyph.glyphName);
  if (hasSame) {
    var hasGradient = false;
    for (var g = 0; g < paths.length; g++) if (gradientOf(paths[g])) hasGradient = true;
    // A gradient is fitted again when points move, and has to be drawn with them
    if (!hasGradient) {
      movePoints(leaves, contours, frame);
      delete fittedArtwork[String(glyph.glyphName)];
      return;
    }
  }
  var color = null;
  // What has a color of its own says so; the rest stays as the first black path is
  for (var f = 0; !color && f < paths.length; f++) {
    if (paths[f].filled && fillOf(paths[f]) === "") color = paths[f].fillColor;
  }
  var layer = paths.length > 0 ? paths[0].layer : null;
  if (!layer) {
    layer = getOrCreateLayer(doc, String(opts.layerName || "Master_Regular"));
    if (!isItemEditable(layer.parent)) throw new Error(String(glyph.glyphName) + " is locked");
    layer.locked = false;
  }
  for (var r = paths.length - 1; r >= 0; r--) {
    paths[r].remove();
    leaves[r].isGone = true;
  }
  var allDrawn = [];
  if (contours.length > 0) drawContours(layer, contours, frame, color, allDrawn);
  for (var di = 0; di < allDrawn.length; di++) drawn.push({ layer: String(layer.name), item: allDrawn[di], owner: index });
  delete fittedArtwork[String(glyph.glyphName)];
}

/** Changes what the user has drawn for a glyph meanwhile in the way in which the panel has changed the glyph: `map` is [a, b, c, d, x, y], in units. */
function moveDrawing(art, index, map, glyphName) {
  var frame = art.frames[index];
  function moved(point) {
    var at = mapped(map, [(point[0] - frame.x) / frame.scale, (point[1] - frame.y) / frame.scale]);
    return [frame.x + at[0] * frame.scale, frame.y + at[1] * frame.scale];
  }
  var leaves = pathsOf(art, index);
  var paths = [];
  for (var p = 0; p < leaves.length; p++) paths.push(leaves[p].item);
  assertEditable(paths, glyphName);
  for (var i = 0; i < leaves.length; i++) {
    if (isMove(map)) leaves[i].item.translate(map[4] * frame.scale, map[5] * frame.scale);
    else {
      var points = leaves[i].item.pathPoints;
      for (var k = 0; k < points.length; k++) {
        var to = [moved(points[k].anchor), moved(points[k].leftDirection), moved(points[k].rightDirection)];
        points[k].anchor = to[0];
        points[k].leftDirection = to[1];
        points[k].rightDirection = to[2];
      }
    }
    leaves[i].bounds = leaves[i].item.geometricBounds;
    leaves[i].spots = null;
  }
}

/** Moves the points of paths to those of contours that have as many. */
function movePoints(leaves, contours, frame) {
  // What was only moved to the side, as by another sidebearing, is moved as a whole
  var first = leaves[0].item.pathPoints[0].anchor[0] - frame.x - contours[0].nodes[0].x * frame.scale;
  var paths = [];
  for (var l = 0; l < leaves.length; l++) paths.push(leaves[l].item);
  var isShifted = Math.abs(first) > 0.01 && isInPlace(paths, contours, frame, first);
  for (var i = 0; i < leaves.length; i++) {
    if (isShifted) leaves[i].item.translate(-first, 0);
    else {
      var points = leaves[i].item.pathPoints;
      for (var k = 0; k < points.length; k++) placePoint(points[k], contours[i].nodes[k], frame);
    }
    leaves[i].bounds = leaves[i].item.geometricBounds;
    leaves[i].spots = null;
  }
}

/** Finishes work on `art`, the artwork of the document: artboards make room for each other, and what was drawn is remembered. */
function finishDrawing(doc, art, drawn, isResized) {
  takeUp(art, drawn);
  if (isResized) reflowArtboards(doc, GAP, art);
  keepArtwork(art);
}

/** Gives the glyph of an artboard the width it has in the font, in units, and room for its outline. True when the artboard has another size. */
function fitGlyph(doc, art, index, glyph) {
  var frame = art.frames[index];
  var room = glyph.room;
  var bounds = [];
  if (room) bounds.push([frame.x + room.left * frame.scale, frame.y + room.top * frame.scale, frame.x + room.right * frame.scale, frame.y - room.bottom * frame.scale]);
  var before = art.rects[index];
  setGlyphWidth(doc, art, index, frame.x, Math.max(0, Number(glyph.advanceWidth)) * frame.scale, glyph.isMoved ? null : bounds);
  return !isSameRect(before, art.rects[index]);
}

expose({
  previewVariableGlyph: function (opts) {
    try {
      var doc = fontDocument();
      if (!doc) return ok({ rendered: 0 });

      var previewLayer = findLayerByName(doc, "Ductus_Preview");
      var contours = (opts && opts.contours) || [];
      if (previewLayer) {
        previewLayer.locked = false;
        while (previewLayer.pageItems.length > 0) previewLayer.pageItems[0].remove();
        previewLayer.locked = true;
      }
      if (contours.length === 0) return ok({ rendered: 0 });

      var glyphName = String((opts && opts.glyphName) || "");
      var index = boardNamed(doc, glyphName);
      if (index < 0) index = doc.artboards.getActiveArtboardIndex();
      if (!previewLayer) previewLayer = getOrCreateLayer(doc, "Ductus_Preview");
      previewLayer.locked = false;

      var frame = glyphFrame(doc, doc.artboards[index].artboardRect, opts.unitsPerEm, opts.descender);
      var group = previewLayer.groupItems.add();
      group.name = "VariablePreview_" + glyphName;
      var paths = addPaths(group, contours, frame);
      for (var i = 0; i < paths.length; i++) {
        paths[i].filled = false;
        paths[i].stroked = true;
        paths[i].strokeColor = colorOf("#4b9cf5");
        paths[i].strokeWidth = 1.25;
      }
      previewLayer.locked = true;
      return ok({ rendered: paths.length });
    } catch (e) {
      return fail(e);
    }
  },

  // Glyphs that were changed in the panel: their outlines, and their widths where
  // these are given. One that the user has drawn on, which the panel does not know
  // yet, stays that drawing: it is changed in the same way, by the `move` of the
  // glyph, or left alone where no such move says it all
  replaceOutlines: function (opts) {
    try {
      return withShownDocument(function (doc) {
        if (!doc) return ok({ replaced: 0 });
        var glyphs = opts.glyphs || [];
        var art = settledArtwork(doc, opts.unitsPerEm, opts.descender);
        var indexes = boardsByName(doc);
        var drawn = [];
        var replaced = 0;
        var isResized = false;
        var refused = [];
        var refusedReason = "";
        for (var i = 0; i < glyphs.length; i++) {
          var index = indexes["_" + glyphs[i].glyphName];
          if (index === undefined) continue;
          var glyph = glyphs[i];
          try {
            if (glyph.contours && glyph.move !== undefined && isUnread(art.ids[index])) {
              if (!glyph.move) continue;
              moveDrawing(art, index, glyph.move, glyph.glyphName);
              glyph = { glyphName: glyph.glyphName, advanceWidth: glyph.advanceWidth, isMoved: true };
            } else if (glyph.contours) replaceOutline(doc, art, index, glyph, opts, drawn);
            if (glyph.advanceWidth !== undefined && fitGlyph(doc, art, index, glyph)) isResized = true;
            replaced++;
          } catch (letterError) {
            refused.push(String(glyph.glyphName));
            if (!refusedReason) refusedReason = String(letterError && letterError.message ? letterError.message : letterError);
          }
        }
        finishDrawing(doc, art, drawn, isResized);
        var result = { replaced: replaced, isCrowded: art.isCrowded };
        if (refused.length > 0) {
          result.refused = refused;
          result.reason = refusedReason;
        }
        return ok(result);
      });
    } catch (e) {
      return fail(e);
    }
  },

  // Glyphs of a font that was made elsewhere, each on its artboard and as wide
  // as it says. Artboards that are missing are added.
  drawGlyphs: function (opts) {
    try {
      var doc = fontDocument();
      if (!doc) return fail("No open Illustrator document.");
      var metrics = opts.metrics;
      var glyphs = opts.glyphs || [];
      var frameOpts = { unitsPerEm: metrics.unitsPerEm, descender: metrics.descender, layerName: opts.layerName };
      // In a document made for this font there is nothing to look for yet
      var art = opts.isNew ? null : settledArtwork(doc, metrics.unitsPerEm, metrics.descender);
      var indexes = opts.isNew ? {} : boardsByName(doc);
      var drawn = [];
      var layerName = String(opts.layerName || "Master_Regular");
      var layer = getOrCreateLayer(doc, layerName);
      layer.locked = false;
      var isResized = false;
      // Those that found no place, and why. They stay in the font
      var left = [];
      var reason = "";
      for (var i = 0; i < glyphs.length; i++) {
        var name = String(glyphs[i].glyphName);
        var index = indexes["_" + name];
        if (index === undefined) {
          var added = null;
          try {
            added = addGlyphArtboard(doc, name, metrics, glyphs[i].advanceWidth, 180, glyphs[i].room);
          } catch (noPlace) {
            if (noPlace.message !== TOO_MANY && noPlace.message !== NO_ROOM) throw noPlace;
            left.push(name);
            reason = noPlace.message;
            continue;
          }
          // The first artboards and guides of a document can put new layers in the place of those that were there
          layer = getOrCreateLayer(doc, layerName);
          layer.locked = false;
          var allDrawn = [];
          drawContours(layer, glyphs[i].contours || [], added.frame, null, allDrawn);
          if (allDrawn.length > 0) noteDrawing(name + "\n1", allDrawn);
          delete fittedArtwork[name];
          continue;
        }
        // A letter that the panel does not have may be on the layer all the same
        try {
          if (glyphs[i].contours) {
            replaceOutline(doc, art, index, glyphs[i], frameOpts, drawn);
            noteRead(art.ids[index]);
          }
          if (fitGlyph(doc, art, index, glyphs[i])) isResized = true;
        } catch (lockedError) {
          left.push(name);
          if (!reason) reason = String(lockedError && lockedError.message ? lockedError.message : lockedError);
        }
      }
      if (art) {
        // Artboards that were added stand after the others and are in nobody's way
        finishDrawing(doc, art, drawn, isResized);
      }
      if (opts.isLast) {
        doc.selection = null;
        app.executeMenuCommand("fitall");
      }
      return ok({ drawn: glyphs.length - left.length, artboards: doc.artboards.length, left: left, reason: reason });
    } catch (e) {
      return fail(e);
    }
  },

  /** Draws a glyph on the active artboard, for an MCP client. */
  pushGlyph: function (payload) {
    try {
      if (app.documents.length === 0) return fail("No active Illustrator document.");
      var doc = app.activeDocument;
      var rect = doc.artboards[doc.artboards.getActiveArtboardIndex()].artboardRect;
      var layer = payload.layerName ? getOrCreateLayer(doc, String(payload.layerName)) : doc.activeLayer;
      if (payload.layerName) layer.locked = false;
      var group = layer.groupItems.add();
      group.name = "Glyph_" + (payload.name || "Untitled");
      var contours = payload.contours || [];
      var paths = addPaths(group, contours, glyphFrame(doc, rect, payload.unitsPerEm, payload.descender));
      for (var i = 0; i < paths.length; i++) {
        paths[i].filled = true;
        paths[i].stroked = false;
      }
      return ok({ createdContours: contours.length, groupName: group.name });
    } catch (e) {
      return fail(e);
    }
  }
});
