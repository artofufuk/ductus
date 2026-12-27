/** Outlines on the artboards. */

// One compound path, so that counters stay open. Calls of other panels can run
// in the middle of this one, and Illustrator then clears a compound path that
// is still empty; that is noticed as an error, and the path is drawn again.
// One compound path, or in a color font one for each run of contours with the
// same color. Gives back the one in front.
function drawContours(layer, contours, frame, fillColor) {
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
function drawCompound(layer, contours, frame, fillColor) {
  var layerName = String(layer.name);
  for (var attempt = 1; ; attempt++) {
    var compound = null;
    try {
      if (attempt > 1) layer = findLayerByName(fontDocument(), layerName) || layer;
      compound = layer.compoundPathItems.add();
      var count = 0;
      // The newest path comes first in Illustrator's lists, so the last contour is
      // drawn first: read again they have the order that other masters have, too
      for (var c = contours.length - 1; c >= 0; c--) {
        var nodes = contours[c].nodes || [];
        if (nodes.length < 2) continue;
        var path = compound.pathItems.add();
        count++;
        for (var n = 0; n < nodes.length; n++) placePoint(path.pathPoints.add(), nodes[n], frame);
        path.closed = Boolean(contours[c].closed);
        path.evenodd = false;
        path.filled = true;
        path.stroked = false;
        path.fillColor = fillColor || ink();
      }
      if (count > 0) return compound;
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

// Puts the outline of a glyph on its artboard. Paths whose points only moved
// keep their appearance; else they are drawn again as one compound path, which
// is added to `drawn` for takeUp(). The box of the glyph is `art.frames[index]`.
function replaceOutline(doc, art, index, glyph, opts, drawn, always) {
  var frame = art.frames[index];
  var leaves = pathsOf(art, index);
  var paths = [];
  for (var l = 0; l < leaves.length; l++) paths.push(leaves[l].item);
  var contours = glyph.contours || [];
  if (!always && hasSamePoints(paths, contours)) {
    if (isInPlace(paths, contours, frame, 0)) return;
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
    layer.locked = false;
  }
  for (var r = paths.length - 1; r >= 0; r--) {
    paths[r].remove();
    leaves[r].isGone = true;
  }
  var item = contours.length > 0 ? drawContours(layer, contours, frame, color) : null;
  if (item) drawn.push({ layer: String(layer.name), item: item, owner: index });
  delete fittedArtwork[String(glyph.glyphName)];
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
  setGlyphWidth(doc, art, index, frame.x, Math.max(0, Number(glyph.advanceWidth)) * frame.scale, bounds);
  return !isSameRect(before, art.rects[index]);
}

expose({
  previewVariableGlyph: function (opts) {
    try {
      var doc = fontDocument();
      if (!doc) return ok({ rendered: 0 });

      var previewLayer = findLayerByName(doc, "Ductus_Preview");
      var contours = (opts && opts.contours) || [];
      if (contours.length === 0) {
        if (previewLayer) {
          previewLayer.locked = false;
          while (previewLayer.pageItems.length > 0) {
            previewLayer.pageItems[0].remove();
          }
          previewLayer.locked = true;
        }
        return ok({ rendered: 0 });
      }

      var glyphName = String((opts && opts.glyphName) || "");
      var targetAb = null;
      for (var i = 0; i < doc.artboards.length; i++) {
        if (doc.artboards[i].name === glyphName) {
          targetAb = doc.artboards[i];
          break;
        }
      }
      if (!targetAb && doc.artboards.length > 0) {
        targetAb = doc.artboards[doc.artboards.getActiveArtboardIndex()];
      }
      if (!targetAb) return ok({ rendered: 0 });

      if (!previewLayer) {
        previewLayer = getOrCreateLayer(doc, "Ductus_Preview");
      }
      previewLayer.locked = false;
      while (previewLayer.pageItems.length > 0) {
        previewLayer.pageItems[0].remove();
      }

      var frame = glyphFrame(doc, targetAb.artboardRect, opts.unitsPerEm, opts.descender);
      var scale = frame.scale;
      var originX = frame.x;
      var baselineY = frame.y;

      var previewColor = new RGBColor();
      previewColor.red = 75;
      previewColor.green = 156;
      previewColor.blue = 245;

      var group = previewLayer.groupItems.add();
      group.name = "VariablePreview_" + glyphName;
      var rendered = 0;
      for (var ci = 0; ci < contours.length; ci++) {
        var contour = contours[ci];
        var nodes = contour.nodes || [];
        if (nodes.length < 2) continue;
        var pathItem = group.pathItems.add();
        pathItem.closed = Boolean(contour.closed);
        pathItem.filled = false;
        pathItem.stroked = true;
        pathItem.strokeColor = previewColor;
        pathItem.strokeWidth = 1.25;
        for (var ni = 0; ni < nodes.length; ni++) {
          var n = nodes[ni];
          var pp = pathItem.pathPoints.add();
          pp.anchor = [originX + n.x * scale, baselineY + n.y * scale];
          pp.leftDirection = [originX + n.inX * scale, baselineY + n.inY * scale];
          pp.rightDirection = [originX + n.outX * scale, baselineY + n.outY * scale];
          pp.pointType = n.smooth ? PointType.SMOOTH : PointType.CORNER;
        }
        rendered++;
      }
      previewLayer.locked = true;
      return ok({ rendered: rendered });
    } catch (e) {
      return fail(e);
    }
  },

  // Glyphs that were changed in the panel: their outlines, and their widths where
  // these are given
  replaceOutlines: function (opts) {
    try {
      var doc = fontDocument();
      if (!doc) return ok({ replaced: 0 });
      var glyphs = opts.glyphs || [];
      var art = settledArtwork(doc, opts.unitsPerEm, opts.descender);
      var indexes = boardsByName(doc);
      var drawn = [];
      var replaced = 0;
      var isResized = false;
      for (var i = 0; i < glyphs.length; i++) {
        var index = indexes["_" + glyphs[i].glyphName];
        if (index === undefined) continue;
        if (glyphs[i].contours) replaceOutline(doc, art, index, glyphs[i], opts, drawn);
        if (glyphs[i].advanceWidth !== undefined && fitGlyph(doc, art, index, glyphs[i])) isResized = true;
        replaced++;
      }
      finishDrawing(doc, art, drawn, isResized);
      return ok({ replaced: replaced, isCrowded: art.isCrowded });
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
          var item = drawContours(layer, glyphs[i].contours || [], added.frame, null);
          if (item) noteDrawing(name + "\n1", [item]);
          delete fittedArtwork[name];
          continue;
        }
        // A letter that the panel does not have may be on the layer all the same
        if (glyphs[i].contours) replaceOutline(doc, art, index, glyphs[i], frameOpts, drawn);
        if (fitGlyph(doc, art, index, glyphs[i])) isResized = true;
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

  pushGlyph: function (payload) {
    try {
      if (app.documents.length === 0) return fail("No active Illustrator document.");
      var doc = app.activeDocument;
      var ab = doc.artboards[doc.artboards.getActiveArtboardIndex()];
      var abRect = ab.artboardRect;
      var frame = glyphFrame(doc, abRect, payload.unitsPerEm, payload.descender);
      var scale = frame.scale;
      var originX = frame.x;
      var originY = frame.y;

      var targetLayer = doc.activeLayer;
      if (payload.layerName) {
        targetLayer = getOrCreateLayer(doc, String(payload.layerName));
        targetLayer.locked = false;
      }

      var group = targetLayer.groupItems.add();
      group.name = "Glyph_" + (payload.name || "Untitled");

      var contours = payload.contours || [];
      for (var ci = 0; ci < contours.length; ci++) {
        var contour = contours[ci];
        var nodes = contour.nodes || [];
        if (nodes.length < 2) continue;

        var pathItem = group.pathItems.add();
        pathItem.closed = Boolean(contour.closed);
        pathItem.filled = true;
        pathItem.stroked = false;

        for (var ni = 0; ni < nodes.length; ni++) {
          var n = nodes[ni];
          var pp = pathItem.pathPoints.add();
          pp.anchor = [originX + n.x * scale, originY + n.y * scale];
          pp.leftDirection = [originX + n.inX * scale, originY + n.inY * scale];
          pp.rightDirection = [originX + n.outX * scale, originY + n.outY * scale];
          pp.pointType = n.smooth ? PointType.SMOOTH : PointType.CORNER;
        }
      }

      return ok({ createdContours: contours.length, groupName: group.name });
    } catch (e) {
      return fail(e);
    }
  }
});
