/** Paths of Illustrator, as data and as text. */

function collectPathItems(item, out) {
  if (!item) return;
  try {
    if (item.guides || item.clipping || item.hidden) return;
  } catch (_empty) {
    return; // a compound path without paths has no answer, only an error
  }
  if (item.typename === "PathItem") {
    if (item.pathPoints && item.pathPoints.length >= 2) {
      out.push(item);
    }
  } else if (item.typename === "CompoundPathItem") {
    for (var i = 0; i < item.pathItems.length; i++) {
      collectPathItems(item.pathItems[i], out);
    }
  } else if (item.typename === "GroupItem") {
    for (var j = 0; j < item.pageItems.length; j++) {
      collectPathItems(item.pageItems[j], out);
    }
  }
}

function pathItemToData(item) {
  var pts = [];
  for (var k = 0; k < item.pathPoints.length; k++) {
    var pt = item.pathPoints[k];
    // Each of these asks Illustrator, so none is asked for twice
    var anchor = pt.anchor;
    var left = pt.leftDirection;
    var right = pt.rightDirection;
    pts.push({
      anchor: [anchor[0], anchor[1]],
      leftDirection: [left[0], left[1]],
      rightDirection: [right[0], right[1]],
      pointType: pt.pointType === PointType.SMOOTH ? "smooth" : "corner"
    });
  }
  return {
    closed: Boolean(item.closed),
    pathPoints: pts
  };
}

// The same as text and as one list of numbers: anchor, left and right handle and
// 1 for a smooth point, seven for each. A large font has ten thousands of
// points, and as many objects bring ExtendScript to a halt.
function finiteNumber(value) {
  return typeof value === "number" && isFinite(value) ? value : 0;
}

function pathItemToText(item, look) {
  var points = item.pathPoints;
  var values = [];
  for (var k = 0, n = points.length; k < n; k++) {
    var pt = points[k];
    var anchor = pt.anchor;
    var left = pt.leftDirection;
    var right = pt.rightDirection;
    values.push(finiteNumber(anchor[0]), finiteNumber(anchor[1]), finiteNumber(left[0]), finiteNumber(left[1]), finiteNumber(right[0]), finiteNumber(right[1]), pt.pointType === PointType.SMOOTH ? 1 : 0);
  }
  var gradient = look.gradient;
  var fill = gradient ? "" : look.fill;
  var blend = look.blend;
  return '{"closed":' + (item.closed ? "true" : "false") + (fill ? ',"fill":"' + fill + '"' : "") + (gradient ? ',"gradient":' + gradient : "") + (blend ? ',"blend":"' + blend + '"' : "") + ',"points":[' + values.join(",") + "]}";
}

function placePoint(point, node, frame) {
  point.anchor = [frame.x + node.x * frame.scale, frame.y + node.y * frame.scale];
  point.leftDirection = [frame.x + node.inX * frame.scale, frame.y + node.inY * frame.scale];
  point.rightDirection = [frame.x + node.outX * frame.scale, frame.y + node.outY * frame.scale];
  point.pointType = node.smooth ? PointType.SMOOTH : PointType.CORNER;
}

function hasSamePoints(paths, contours) {
  if (paths.length !== contours.length) return false;
  for (var i = 0; i < paths.length; i++) {
    if (paths[i].pathPoints.length !== contours[i].nodes.length) return false;
  }
  return true;
}

/** Whether paths look as contours say: open or closed, their colors, and how these mix. */
function hasSameAppearance(doc, paths, contours) {
  for (var i = 0; i < paths.length; i++) {
    var path = paths[i];
    var contour = contours[i];
    if (Boolean(path.closed) !== Boolean(contour.closed)) return false;
    if (blendOf(path) !== (contour.blend || "")) return false;
    var gradient = gradientOf(path);
    if (Boolean(gradient) !== Boolean(contour.gradient)) return false;
    if (contour.gradient) {
      if (gradient.indexOf('{"type":"' + contour.gradient.type + '"') !== 0) return false;
    } else if (!isSameFill(doc, fillOf(path), String(contour.fill || "").toLowerCase())) return false;
  }
  return true;
}

/** Whether paths are where contours are, or `shift` points to the right of there. */
function isInPlace(paths, contours, frame, shift) {
  function isNear(point, x, y) {
    return Math.abs(point[0] - shift - frame.x - x * frame.scale) < 0.01 && Math.abs(point[1] - frame.y - y * frame.scale) < 0.01;
  }
  for (var i = 0; i < paths.length; i++) {
    var points = paths[i].pathPoints;
    for (var k = 0; k < points.length; k++) {
      var node = contours[i].nodes[k];
      if (!isNear(points[k].anchor, node.x, node.y) || !isNear(points[k].leftDirection, node.inX, node.inY) || !isNear(points[k].rightDirection, node.outX, node.outY)) return false;
    }
  }
  return true;
}

expose({
  pullSelection: function (opts) {
    try {
      if (app.documents.length === 0) return fail("No active Illustrator document.");
      var doc = app.activeDocument;
      if (!doc.selection || doc.selection.length === 0) {
        return fail("Select one or more vector paths in Illustrator first.");
      }

      var unitsPerEm = opts && opts.unitsPerEm ? opts.unitsPerEm : 1000;
      var descender = opts && opts.descender !== undefined ? opts.descender : -200;
      var ab = doc.artboards[doc.artboards.getActiveArtboardIndex()];
      var abRect = ab.artboardRect;
      var frame = glyphFrame(doc, abRect, unitsPerEm, descender);

      var pathItems = [];
      for (var i = 0; i < doc.selection.length; i++) {
        collectPathItems(doc.selection[i], pathItems);
      }
      if (pathItems.length === 0) {
        return fail("No vector path items found in current selection.");
      }

      var paths = [];
      for (var pIdx = 0; pIdx < pathItems.length; pIdx++) {
        paths.push(pathItemToData(pathItems[pIdx]));
      }

      return ok({
        origin: [frame.x, frame.y],
        unitsPerPoint: 1 / frame.scale,
        yDown: false,
        paths: paths
      });
    } catch (e) {
      return fail(e);
    }
  },

  // Illustrator's own path commands, on the artboards of the glyphs given:
  // Pathfinder > Add, Object > Path > Outline Stroke, Object > Path > Simplify
  runPathCommand: function (opts) {
    try {
      var doc = fontDocument();
      if (!doc) return ok({ changed: 0 });
      doc.activate();
      var command = String(opts.command);
      var glyphs = opts.glyphs || [];
      var changed = 0;
      var unread = 0;
      var art = settledArtwork(doc, opts.unitsPerEm, opts.descender);
      var indexes = boardsByName(doc);
      function pathsNamed(name) {
        var index = indexes["_" + name];
        var leaves = index === undefined ? [] : pathsOf(art, index);
        var paths = [];
        for (var i = 0; i < leaves.length; i++) paths.push(leaves[i].item);
        return paths;
      }

      if (command === "simplify") {
        var picked = [];
        for (var s = 0; s < glyphs.length; s++) picked = picked.concat(pathsNamed(glyphs[s].glyphName));
        if (picked.length === 0) return ok({ changed: 0 });
        doc.selection = picked;
        app.executeMenuCommand("simplify menu item");
        return ok({ changed: glyphs.length });
      }

      return withoutAlerts(function () {
        var refused = [];
        var reason = "";
        for (var i = 0; i < glyphs.length; i++) {
          var index = indexes["_" + glyphs[i].glyphName];
          if (index === undefined) continue;
          try {
            if (command === "outlineStroke") {
              var stroked = [];
              var paths = pathsNamed(glyphs[i].glyphName);
              for (var p = 0; p < paths.length; p++) {
                if (paths[p].stroked && paths[p].strokeWidth > 0) stroked.push(paths[p]);
              }
              if (stroked.length === 0) continue;
              assertEditable(stroked, glyphs[i].glyphName);
              app.redraw();
              doc.selection = stroked;
              app.executeMenuCommand("OffsetPath v22");
            } else if (command === "unite") {
              if (!glyphs[i].contours || glyphs[i].contours.length === 0) continue;
              // The panel does not have the last strokes yet, and would bring back the letter without them
              if (isUnread(art.ids[index])) {
                unread++;
                continue;
              }
              // Pathfinder takes groups only, and has to know which contours are counters
              var drawn = [];
              replaceOutline(doc, art, index, glyphs[i], opts, drawn, true);
              if (drawn.length === 0) continue;
              var compound = drawn[0].item;
              app.redraw();
              doc.selection = [compound];
              app.executeMenuCommand("group");
              app.redraw();
              app.executeMenuCommand("Live Pathfinder Add");
              app.redraw();
              app.executeMenuCommand("expandStyle");
              app.redraw();
              app.executeMenuCommand("ungroup");
            }
            // What the command has made is selected
            noteDrawing(art.ids[index], doc.selection || []);
            changed++;
          } catch (letterError) {
            refused.push(String(glyphs[i].glyphName));
            if (!reason) reason = String(letterError && letterError.message ? letterError.message : letterError);
          }
        }
        doc.selection = null;
        app.redraw();
        var result = { changed: changed, unread: unread };
        if (refused.length > 0) {
          result.refused = refused;
          result.reason = reason;
        }
        return ok(result);
      });
    } catch (e) {
      return fail(e);
    }
  }
});
