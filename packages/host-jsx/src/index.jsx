/**
 * Glyphometry Studio — Adobe Illustrator ExtendScript (ES3) Host Bridge
 *
 * Extracts vector geometry in the exact `drawing` schema accepted by
 * artofufuk/glyphometry (`origin`, `unitsPerPoint`, `yDown`, `paths[].pathPoints[]`),
 * manages metric guide layers, and writes UPM glyph contours back to Illustrator.
 */

var GlyphometryHost = (function () {
  function stringify(val) {
    if (typeof JSON !== "undefined" && JSON.stringify) {
      return JSON.stringify(val);
    }
    if (val === null || val === undefined) return "null";
    var t = typeof val;
    if (t === "number") return isFinite(val) ? String(val) : "null";
    if (t === "boolean") return val ? "true" : "false";
    if (t === "string") {
      return '"' + val.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n").replace(/\r/g, "\\r") + '"';
    }
    if (val instanceof Array) {
      var arr = [];
      for (var i = 0; i < val.length; i++) arr.push(stringify(val[i]));
      return "[" + arr.join(",") + "]";
    }
    var pairs = [];
    for (var k in val) {
      if (val.hasOwnProperty(k) && val[k] !== undefined) {
        pairs.push(stringify(k) + ":" + stringify(val[k]));
      }
    }
    return "{" + pairs.join(",") + "}";
  }

  function ok(result) {
    return stringify({ ok: true, result: result });
  }

  function fail(message) {
    return stringify({ ok: false, error: String(message) });
  }

  function collectPathItems(item, out) {
    if (!item || item.guides || item.clipping) return;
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

  function findBaselineGuideY(doc) {
    var guides = {};
    for (var i = 0; i < doc.pathItems.length; i++) {
      var p = doc.pathItems[i];
      if (!p.guides) continue;
      var name = (p.name || "").toLowerCase();
      if (name === "baseline" || name === "xheight" || name === "capheight" || name === "ascender" || name === "descender") {
        if (p.pathPoints.length >= 1) {
          guides[name] = p.pathPoints[0].anchor[1];
        }
      }
    }
    return guides;
  }

  return {
    getStatus: function () {
      try {
        if (app.documents.length === 0) {
          return ok({
            connected: true,
            appVersion: app.version,
            selectionCount: 0,
            layers: [],
            guidesFound: {}
          });
        }
        var doc = app.activeDocument;
        var abIndex = doc.artboards.getActiveArtboardIndex();
        var ab = doc.artboards[abIndex];
        var abRect = ab.artboardRect; // [left, top, right, bottom]
        var layerNames = [];
        for (var i = 0; i < doc.layers.length; i++) {
          layerNames.push(doc.layers[i].name);
        }
        return ok({
          connected: true,
          appVersion: app.version,
          documentName: doc.name,
          artboardName: ab.name,
          artboardBounds: [abRect[0], abRect[1], abRect[2], abRect[3]],
          selectionCount: doc.selection ? doc.selection.length : 0,
          layers: layerNames,
          guidesFound: findBaselineGuideY(doc)
        });
      } catch (e) {
        return fail(e);
      }
    },

    pullSelection: function (opts) {
      try {
        if (app.documents.length === 0) return fail("No active Illustrator document.");
        var doc = app.activeDocument;
        if (!doc.selection || doc.selection.length === 0) {
          return fail("Select one or more vector paths in Illustrator first.");
        }

        var unitsPerEm = (opts && opts.unitsPerEm) ? opts.unitsPerEm : 1000;
        var ab = doc.artboards[doc.artboards.getActiveArtboardIndex()];
        var abRect = ab.artboardRect; // [left, top, right, bottom]
        var abHeightPt = Math.abs(abRect[1] - abRect[3]);
        var unitsPerPoint = abHeightPt > 0 ? unitsPerEm / abHeightPt : 1;

        var guides = findBaselineGuideY(doc);
        var originX = abRect[0];
        var originY = (guides.baseline !== undefined) ? guides.baseline : abRect[3];

        var pathItems = [];
        for (var i = 0; i < doc.selection.length; i++) {
          collectPathItems(doc.selection[i], pathItems);
        }
        if (pathItems.length === 0) {
          return fail("No vector path items found in current selection.");
        }

        var paths = [];
        for (var pIdx = 0; pIdx < pathItems.length; pIdx++) {
          var item = pathItems[pIdx];
          var pts = [];
          for (var k = 0; k < item.pathPoints.length; k++) {
            var pt = item.pathPoints[k];
            pts.push({
              anchor: [pt.anchor[0], pt.anchor[1]],
              leftDirection: [pt.leftDirection[0], pt.leftDirection[1]],
              rightDirection: [pt.rightDirection[0], pt.rightDirection[1]],
              pointType: pt.pointType === PointType.SMOOTH ? "smooth" : "corner"
            });
          }
          paths.push({
            closed: Boolean(item.closed),
            pathPoints: pts
          });
        }

        // Illustrator coordinates are y-up in document space (yDown: false)
        return ok({
          origin: [originX, originY],
          unitsPerPoint: unitsPerPoint,
          yDown: false,
          paths: paths
        });
      } catch (e) {
        return fail(e);
      }
    },

    syncGuides: function (metrics) {
      try {
        if (app.documents.length === 0) return fail("No active Illustrator document.");
        var doc = app.activeDocument;
        var ab = doc.artboards[doc.artboards.getActiveArtboardIndex()];
        var abRect = ab.artboardRect; // [left, top, right, bottom]
        var left = abRect[0];
        var right = abRect[2];
        var bottom = abRect[3];
        var abHeightPt = Math.abs(abRect[1] - abRect[3]);
        var scale = abHeightPt / (metrics.unitsPerEm || 1000);

        var layerName = "Glyphometry_Metrics";
        var guideLayer = null;
        for (var i = 0; i < doc.layers.length; i++) {
          if (doc.layers[i].name === layerName) {
            guideLayer = doc.layers[i];
            break;
          }
        }
        if (!guideLayer) {
          guideLayer = doc.layers.add();
          guideLayer.name = layerName;
        }
        guideLayer.locked = false;

        // Clear existing metric guides on this layer
        while (guideLayer.pathItems.length > 0) {
          guideLayer.pathItems[0].remove();
        }

        var baselineY = bottom - (metrics.descender || -200) * scale;
        var defs = {
          descender: baselineY + (metrics.descender || -200) * scale,
          baseline: baselineY,
          xHeight: baselineY + (metrics.xHeight || 520) * scale,
          capHeight: baselineY + (metrics.capHeight || 720) * scale,
          ascender: baselineY + (metrics.ascender || 800) * scale
        };

        for (var key in defs) {
          if (!defs.hasOwnProperty(key)) continue;
          var line = guideLayer.pathItems.add();
          line.name = key;
          line.setEntirePath([[left - 40, defs[key]], [right + 40, defs[key]]]);
          line.guides = true;
        }

        return ok(defs);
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
        var abHeightPt = Math.abs(abRect[1] - abRect[3]);
        var upm = payload.unitsPerEm || 1000;
        var scale = abHeightPt / upm;

        var guides = findBaselineGuideY(doc);
        var originX = abRect[0];
        var originY = (guides.baseline !== undefined) ? guides.baseline : abRect[3];

        var group = doc.activeLayer.groupItems.add();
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
  };
})();
