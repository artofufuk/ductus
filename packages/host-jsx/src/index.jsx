/**
 * Ductus: Adobe Illustrator ExtendScript (ES3) Host Bridge
 *
 * Extracts vector geometry in the exact drawing schema accepted by
 * artofufuk/glyphometry (origin, unitsPerPoint, yDown, paths[].pathPoints[]),
 * manages metric guide layers, batch-imports named glyph artboards, creates
 * glyph artboard grids, and writes UPM glyph contours back to Illustrator.
 */

var DuctusHost = (function () {
  function stringify(val) {
    if (typeof JSON !== "undefined" && JSON.stringify) {
      return JSON.stringify(val);
    }
    if (val === null || val === undefined) return "null";
    var t = typeof val;
    if (t === "number") return isFinite(val) ? String(val) : "null";
    if (t === "boolean") return val ? "true" : "false";
    if (t === "string") {
      return (
        '"' +
        val
          .replace(/\\/g, "\\\\")
          .replace(/"/g, '\\"')
          .replace(/\n/g, "\\n")
          .replace(/\r/g, "\\r") +
        '"'
      );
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
    if (!item || item.guides || item.clipping || item.hidden) return;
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
      pts.push({
        anchor: [pt.anchor[0], pt.anchor[1]],
        leftDirection: [pt.leftDirection[0], pt.leftDirection[1]],
        rightDirection: [pt.rightDirection[0], pt.rightDirection[1]],
        pointType: pt.pointType === PointType.SMOOTH ? "smooth" : "corner"
      });
    }
    return {
      closed: Boolean(item.closed),
      pathPoints: pts
    };
  }

  function rectsIntersect(a, b) {
    // Illustrator bounds: [left, top, right, bottom] where top > bottom
    return !(a[2] < b[0] || a[0] > b[2] || a[3] > b[1] || a[1] < b[3]);
  }

  function findBaselineGuideY(doc, artboardRect) {
    var guides = {};
    for (var i = 0; i < doc.pathItems.length; i++) {
      var p = doc.pathItems[i];
      if (!p.guides || p.pathPoints.length < 1) continue;
      if (artboardRect && !rectsIntersect(p.geometricBounds, artboardRect)) {
        continue;
      }
      var name = (p.name || "").toLowerCase();
      if (
        name === "baseline" ||
        name === "xheight" ||
        name === "capheight" ||
        name === "ascender" ||
        name === "descender"
      ) {
        guides[name] = p.pathPoints[0].anchor[1];
      }
    }
    return guides;
  }

  function getOrCreateLayer(doc, layerName) {
    for (var i = 0; i < doc.layers.length; i++) {
      if (doc.layers[i].name === layerName) {
        return doc.layers[i];
      }
    }
    var layer = doc.layers.add();
    layer.name = layerName;
    return layer;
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
        var abRect = ab.artboardRect;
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
          guidesFound: findBaselineGuideY(doc, abRect)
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

        var unitsPerEm = opts && opts.unitsPerEm ? opts.unitsPerEm : 1000;
        var descender = opts && opts.descender !== undefined ? opts.descender : -200;
        var ab = doc.artboards[doc.artboards.getActiveArtboardIndex()];
        var abRect = ab.artboardRect;
        var abHeightPt = Math.abs(abRect[1] - abRect[3]);
        var unitsPerPoint = abHeightPt > 0 ? unitsPerEm / abHeightPt : 1;

        var guides = findBaselineGuideY(doc, abRect);
        var originX = abRect[0];
        var originY =
          guides.baseline !== undefined
            ? guides.baseline
            : abRect[3] - descender / unitsPerPoint;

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
          origin: [originX, originY],
          unitsPerPoint: unitsPerPoint,
          yDown: false,
          paths: paths
        });
      } catch (e) {
        return fail(e);
      }
    },

    getDocumentSignature: function () {
      try {
        if (app.documents.length === 0) return ok({ sig: "empty" });
        var doc = app.activeDocument;
        // Ignore the dedicated Kerning preview document so it never overwrites the font document
        if (String(doc.name).indexOf("Ductus_Kerning") === 0) {
          return ok({ sig: "" });
        }
        var parts = [doc.name, doc.artboards.length];
        var itemCount = 0;
        var sum = 0;
        for (var li = 0; li < doc.layers.length; li++) {
          var layer = doc.layers[li];
          if (!layer.visible || layer.locked) continue;
          if (
            layer.name === "Ductus_Metrics" ||
            layer.name === "Ductus_Ghost" ||
            layer.name === "Ductus_Kerning" ||
            layer.name === "Ductus_LiveType"
          ) {
            continue;
          }
          var items = [];
          for (var pi = 0; pi < layer.pageItems.length; pi++) {
            collectPathItems(layer.pageItems[pi], items);
          }
          itemCount += items.length;
          for (var k = 0; k < items.length; k++) {
            var it = items[k];
            var gb = it.geometricBounds;
            sum +=
              Math.round(gb[0] * 10) +
              Math.round(gb[1] * 10) +
              Math.round(gb[2] * 10) +
              Math.round(gb[3] * 10) +
              it.pathPoints.length * 31;
          }
        }
        parts.push(itemCount, sum);
        return ok({ sig: parts.join("|") });
      } catch (e) {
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
        var unitsPerEm = opts && opts.unitsPerEm ? opts.unitsPerEm : 1000;
        var descender = opts && opts.descender !== undefined ? opts.descender : -200;

        // Collect vector paths from ALL visible, unlocked drawing layers (ignoring Ductus system layers)
        var candidatePaths = [];
        for (var li = 0; li < doc.layers.length; li++) {
          var layer = doc.layers[li];
          if (!layer.visible || layer.locked) continue;
          if (
            layer.name === "Ductus_Metrics" ||
            layer.name === "Ductus_Ghost" ||
            layer.name === "Ductus_Kerning" ||
            layer.name === "Ductus_LiveType"
          ) {
            continue;
          }
          for (var pi = 0; pi < layer.pageItems.length; pi++) {
            collectPathItems(layer.pageItems[pi], candidatePaths);
          }
        }

        var results = [];
        for (var ai = 0; ai < doc.artboards.length; ai++) {
          var ab = doc.artboards[ai];
          var name = String(ab.name || "").replace(/^\s+|\s+$/g, "");
          if (!name || name.indexOf("Artboard ") === 0 || name.charAt(0) === "_") continue;

          var abRect = ab.artboardRect; // [left, top, right, bottom]
          var abWidthPt = Math.abs(abRect[2] - abRect[0]);
          var abHeightPt = Math.abs(abRect[1] - abRect[3]);
          var unitsPerPoint = abHeightPt > 0 ? unitsPerEm / abHeightPt : 1;

          var guides = findBaselineGuideY(doc, abRect);
          var originX = abRect[0];
          var originY =
            guides.baseline !== undefined
              ? guides.baseline
              : abRect[3] - descender / unitsPerPoint;

          var paths = [];
          for (var ci = 0; ci < candidatePaths.length; ci++) {
            var item = candidatePaths[ci];
            if (rectsIntersect(item.geometricBounds, abRect)) {
              paths.push(pathItemToData(item));
            }
          }

          results.push({
            glyphName: name,
            advanceWidthPt: abWidthPt,
            drawing: {
              origin: [originX, originY],
              unitsPerPoint: unitsPerPoint,
              yDown: false,
              paths: paths
            }
          });
        }

        return ok({ artboards: results });
      } catch (e) {
        return fail(e);
      }
    },

    createGlyphArtboards: function (opts) {
      try {
        if (app.documents.length === 0) return fail("No active Illustrator document.");
        var doc = app.activeDocument;
        var glyphs = (opts && opts.glyphs) || [];
        if (glyphs.length === 0) return fail("No glyph names provided.");

        var metrics = (opts && opts.metrics) || {
          unitsPerEm: 1000,
          ascender: 800,
          capHeight: 720,
          xHeight: 520,
          baseline: 0,
          descender: -200
        };
        var cellSizePt = (opts && opts.cellSizePt) || 200;
        var columns = (opts && opts.columns) || 8;
        var gapPt = Math.round(cellSizePt * 0.25);
        var scale = cellSizePt / (metrics.unitsPerEm || 1000);

        var guideLayer = getOrCreateLayer(doc, "Ductus_Metrics");
        guideLayer.locked = false;

        var existingNames = {};
        for (var ei = 0; ei < doc.artboards.length; ei++) {
          existingNames[doc.artboards[ei].name] = true;
        }

        var created = 0;
        for (var i = 0; i < glyphs.length; i++) {
          var gName = String(glyphs[i]);
          if (existingNames[gName]) continue;

          var col = i % columns;
          var row = Math.floor(i / columns);
          var left = col * (cellSizePt + gapPt);
          var top = -row * (cellSizePt + gapPt);
          var right = left + cellSizePt;
          var bottom = top - cellSizePt;

          var ab = doc.artboards.add([left, top, right, bottom]);
          ab.name = gName;

          var baselineY = bottom - (metrics.descender || -200) * scale;
          var guideDefs = {
            descender: baselineY + (metrics.descender || -200) * scale,
            baseline: baselineY,
            xHeight: baselineY + (metrics.xHeight || 520) * scale,
            capHeight: baselineY + (metrics.capHeight || 720) * scale,
            ascender: baselineY + (metrics.ascender || 800) * scale
          };

          for (var key in guideDefs) {
            if (!guideDefs.hasOwnProperty(key)) continue;
            var line = guideLayer.pathItems.add();
            line.name = key;
            line.setEntirePath([
              [left, guideDefs[key]],
              [right, guideDefs[key]]
            ]);
            line.guides = true;
          }
          created++;
        }

        guideLayer.locked = true;
        return ok({ created: created });
      } catch (e) {
        return fail(e);
      }
    },

    initMegaBoard: function (opts) {
      try {
        var doc;
        var createdDoc = false;
        if (app.documents.length === 0) {
          // Create a large canvas font workspace document (10000 x 10000 pt Mega Board)
          var preset = new DocumentPreset();
          preset.title = (opts && opts.familyName) ? String(opts.familyName) + " (Ductus)" : "Ductus Font";
          preset.width = 240;
          preset.height = 240;
          preset.colorMode = DocumentColorSpace.RGB;
          preset.units = RulerUnits.Points;
          try {
            preset.scaleFactor = 1;
          } catch (_sf) {}
          doc = app.documents.addDocument("Print", preset);
          createdDoc = true;
        } else {
          doc = app.activeDocument;
        }

        var guideLayer = getOrCreateLayer(doc, "Ductus_Metrics");
        guideLayer.locked = true;
        var drawLayerName = (opts && opts.layerName) ? String(opts.layerName) : "Master_Regular";
        var drawLayer = getOrCreateLayer(doc, drawLayerName);
        drawLayer.locked = false;
        doc.activeLayer = drawLayer;

        return ok({
          createdDoc: createdDoc,
          documentName: doc.name,
          artboardCount: doc.artboards.length
        });
      } catch (e) {
        return fail(e);
      }
    },

    openOrCreateGlyphArtboard: function (opts) {
      try {
        var doc = null;
        for (var d0 = 0; d0 < app.documents.length; d0++) {
          if (String(app.documents[d0].name).indexOf("Ductus_Kerning") !== 0) {
            doc = app.documents[d0];
            doc.activate();
            break;
          }
        }
        if (!doc) {
          doc = app.documents.add(DocumentColorSpace.RGB, 1000, 1000);
        }

        var glyphName = String((opts && opts.glyphName) || "A");
        var metrics = (opts && opts.metrics) || {
          unitsPerEm: 1000,
          ascender: 800,
          capHeight: 720,
          xHeight: 520,
          baseline: 0,
          descender: -200
        };
        var cellSizePt = (opts && opts.cellSizePt) || 240;
        var gapPt = Math.round(cellSizePt * 0.25);
        var columns = 10;

        // 1. Check if an artboard for this glyph already exists
        for (var i = 0; i < doc.artboards.length; i++) {
          if (doc.artboards[i].name === glyphName) {
            doc.artboards.setActiveArtboardIndex(i);
            try { app.executeMenuCommand("fitin"); } catch (_e) {}
            return ok({ action: "focused", glyphName: glyphName, index: i });
          }
        }

        // 2. Anchor the Mega Board grid to the true top-left corner of Illustrator's canvas
        var reused = false;
        var ab;
        var abRect;
        if (
          doc.artboards.length === 1 &&
          doc.artboards[0].name === "Artboard 1" &&
          doc.pageItems.length === 0
        ) {
          ab = doc.artboards[0];
          // Probe from true top-left corner (-7950, +7950) inward so it lands right at the red-marked corner
          var candidates = [-7950, -7800, -7400, -6800, -5600, -3600, 0];
          var placed = false;
          for (var ci0 = 0; ci0 < candidates.length; ci0++) {
            var cx = candidates[ci0];
            var cy = -cx;
            try {
              ab.artboardRect = [cx, cy, cx + cellSizePt, cy - cellSizePt];
              placed = true;
              break;
            } catch (_boundsErr) {}
          }
          if (!placed) {
            ab.artboardRect = [0, 0, cellSizePt, -cellSizePt];
          }
          ab.name = glyphName;
          abRect = ab.artboardRect;
          reused = true;
        } else {
          var baseRect = doc.artboards[0].artboardRect; // [left, top, right, bottom]
          var baseLeft = baseRect[0];
          var baseTop = baseRect[1];
          var idx = doc.artboards.length;
          var col = idx % columns;
          var row = Math.floor(idx / columns);
          var left = baseLeft + col * (cellSizePt + gapPt);
          var top = baseTop - row * (cellSizePt + gapPt);
          abRect = [left, top, left + cellSizePt, top - cellSizePt];
          ab = doc.artboards.add(abRect);
          ab.name = glyphName;
        }

        var abIndex = doc.artboards.length - 1;
        if (reused) abIndex = 0;
        doc.artboards.setActiveArtboardIndex(abIndex);

        // 3. Draw metric guides on locked Ductus_Metrics layer
        var scale = cellSizePt / (metrics.unitsPerEm || 1000);
        var guideLayer = getOrCreateLayer(doc, "Ductus_Metrics");
        guideLayer.locked = false;

        var baselineY = abRect[3] - (metrics.descender || -200) * scale;
        var guideDefs = {
          descender: baselineY + (metrics.descender || -200) * scale,
          baseline: baselineY,
          xHeight: baselineY + (metrics.xHeight || 520) * scale,
          capHeight: baselineY + (metrics.capHeight || 720) * scale,
          ascender: baselineY + (metrics.ascender || 800) * scale
        };

        for (var key in guideDefs) {
          if (!guideDefs.hasOwnProperty(key)) continue;
          var line = guideLayer.pathItems.add();
          line.name = key;
          line.setEntirePath([
            [abRect[0], guideDefs[key]],
            [abRect[2], guideDefs[key]]
          ]);
          line.guides = true;
        }
        guideLayer.locked = true;

        // 3b. Draw translucent reference ghost character centered horizontally and locked to baseline
        var ghostChar = (opts && opts.glyphChar) ? String(opts.glyphChar) : "";
        var abCenterX = (abRect[0] + abRect[2]) / 2;
        if (ghostChar && ghostChar !== " ") {
          try {
            var ghostLayer = getOrCreateLayer(doc, "Ductus_Ghost");
            ghostLayer.locked = false;
            var tf = ghostLayer.textFrames.add();
            tf.contents = ghostChar;
            var capPt = (metrics.capHeight || 720) * scale;
            tf.textRange.characterAttributes.size = Math.round(capPt * 1.38);
            var ghostColor = new RGBColor();
            ghostColor.red = 140;
            ghostColor.green = 140;
            ghostColor.blue = 140;
            tf.textRange.characterAttributes.fillColor = ghostColor;
            tf.opacity = 16;
            // Convert to outline on ghost layer so geometricBounds align pixel-exact to baseline & center
            var outlined = tf.createOutline();
            var gb = outlined.geometricBounds; // [left, top, right, bottom]
            var gW = gb[2] - gb[0];
            var targetLeft = abCenterX - gW / 2;
            var dx = targetLeft - gb[0];
            var dy = baselineY - gb[3];
            outlined.translate(dx, dy);
            ghostLayer.locked = true;
          } catch (_gErr) {
            try { getOrCreateLayer(doc, "Ductus_Ghost").locked = true; } catch (_gErr2) {}
          }
        }

        // 4. Ensure an unlocked drawing layer is active
        var drawLayerName = (opts && opts.layerName) ? String(opts.layerName) : "Master_Regular";
        var drawLayer = getOrCreateLayer(doc, drawLayerName);
        drawLayer.locked = false;
        doc.activeLayer = drawLayer;

        // 5. If existing contours were passed, center them horizontally on the exact same artboard center
        var contours = (opts && opts.contours) || [];
        if (contours.length > 0) {
          var minX = 1e9;
          var maxX = -1e9;
          for (var c0 = 0; c0 < contours.length; c0++) {
            var ns0 = contours[c0].nodes || [];
            for (var n0 = 0; n0 < ns0.length; n0++) {
              if (ns0[n0].x < minX) minX = ns0[n0].x;
              if (ns0[n0].x > maxX) maxX = ns0[n0].x;
            }
          }
          var glyphMidX = minX <= maxX ? ((minX + maxX) / 2) * scale : 0;
          var originX = abCenterX - glyphMidX;

          var group = drawLayer.groupItems.add();
          group.name = "Glyph_" + glyphName;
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
              pp.anchor = [originX + n.x * scale, baselineY + n.y * scale];
              pp.leftDirection = [originX + n.inX * scale, baselineY + n.inY * scale];
              pp.rightDirection = [originX + n.outX * scale, baselineY + n.outY * scale];
              pp.pointType = n.smooth ? PointType.SMOOTH : PointType.CORNER;
            }
          }
        }

        try { app.executeMenuCommand("fitin"); } catch (_e2) {}
        return ok({ action: "created", glyphName: glyphName, index: abIndex });
      } catch (e) {
        return fail(e);
      }
    },

    syncGuides: function (metrics) {
      try {
        if (app.documents.length === 0) return fail("No active Illustrator document.");
        var doc = app.activeDocument;
        var ab = doc.artboards[doc.artboards.getActiveArtboardIndex()];
        var abRect = ab.artboardRect;
        var left = abRect[0];
        var right = abRect[2];
        var bottom = abRect[3];
        var abHeightPt = Math.abs(abRect[1] - abRect[3]);
        var scale = abHeightPt / (metrics.unitsPerEm || 1000);

        var guideLayer = getOrCreateLayer(doc, "Ductus_Metrics");
        guideLayer.locked = false;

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
          line.setEntirePath([
            [left - 40, defs[key]],
            [right + 40, defs[key]]
          ]);
          line.guides = true;
        }

        guideLayer.locked = true;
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
        var descender = payload.descender !== undefined ? payload.descender : -200;
        var scale = abHeightPt / upm;

        var guides = findBaselineGuideY(doc, abRect);
        var originX = abRect[0];
        var originY =
          guides.baseline !== undefined ? guides.baseline : abRect[3] - descender * scale;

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
    },

    renderKerningArtboard: function (payload) {
      try {
        var upm = (payload && payload.unitsPerEm) || 1000;
        var items = (payload && payload.items) || [];
        var selectedIndex = (payload && payload.selectedIndex !== undefined) ? payload.selectedIndex : -1;
        var activeKernValue = (payload && payload.activeKernValue !== undefined) ? payload.activeKernValue : 0;

        var scale = 180 / upm;
        var totalRunPt = 0;
        for (var t0 = 0; t0 < items.length; t0++) {
          var endX = (items[t0].x + (items[t0].advance || 600)) * scale;
          if (endX > totalRunPt) totalRunPt = endX;
        }
        var boardW = Math.max(920, Math.round(totalRunPt + 140));
        var boardH = 320;

        // Find or create a SEPARATE Illustrator document/window for Kerning
        var kernDoc = null;
        for (var di = 0; di < app.documents.length; di++) {
          if (String(app.documents[di].name).indexOf("Ductus_Kerning") === 0) {
            kernDoc = app.documents[di];
            break;
          }
        }
        if (!kernDoc) {
          var preset = new DocumentPreset();
          preset.title = "Ductus_Kerning";
          preset.width = boardW;
          preset.height = boardH;
          preset.colorMode = DocumentColorSpace.RGB;
          preset.units = RulerUnits.Points;
          kernDoc = app.documents.addDocument("Print", preset);
        } else {
          kernDoc.activate();
        }

        var ab = kernDoc.artboards[0];
        ab.name = "Kerning";
        ab.artboardRect = [0, boardH, boardW, 0];
        var abRect = ab.artboardRect;

        var layer = getOrCreateLayer(kernDoc, "Ductus_Kerning");
        layer.locked = false;
        while (layer.pageItems.length > 0) {
          layer.pageItems[0].remove();
        }

        var baselineY = abRect[3] + 85;
        var startX = abRect[0] + 60;

        // Baseline rule
        var baseLine = layer.pathItems.add();
        baseLine.setEntirePath([[abRect[0] + 20, baselineY], [abRect[2] - 20, baselineY]]);
        baseLine.filled = false;
        baseLine.stroked = true;
        baseLine.strokeWidth = 0.75;
        var cyan = new RGBColor();
        cyan.red = 75; cyan.green = 156; cyan.blue = 245;
        baseLine.strokeColor = cyan;

        var black = new RGBColor();
        black.red = 18; black.green = 18; black.blue = 18;
        var pink = new RGBColor();
        pink.red = 230; pink.green = 90; pink.blue = 80;

        for (var k = 0; k < items.length; k++) {
          var it = items[k];
          var gx = startX + it.x * scale;
          var advPt = (it.advance || 600) * scale;

          // Subtle vertical advance guide line
          var vLine = layer.pathItems.add();
          vLine.setEntirePath([[gx, abRect[1] - 24], [gx, abRect[3] + 24]]);
          vLine.filled = false;
          vLine.stroked = true;
          vLine.strokeWidth = 0.5;
          vLine.strokeColor = cyan;
          vLine.opacity = 35;

          // Active kerning pair band + numeric label directly on the artboard
          if (k === selectedIndex) {
            var bandW = Math.max(Math.abs(activeKernValue) * scale, 10);
            var band = layer.pathItems.rectangle(abRect[1] - 30, gx - bandW / 2, bandW, boardH - 60);
            band.stroked = false;
            band.filled = true;
            band.fillColor = pink;
            band.opacity = 24;

            var lbl = layer.textFrames.add();
            lbl.contents = String(activeKernValue);
            lbl.textRange.characterAttributes.size = 13;
            lbl.textRange.characterAttributes.fillColor = pink;
            lbl.position = [gx - 10, baselineY - 18];
          }

          // Draw glyph contours
          var contours = it.contours || [];
          if (contours.length > 0) {
            var grp = layer.groupItems.add();
            for (var ci = 0; ci < contours.length; ci++) {
              var nodes = contours[ci].nodes || [];
              if (nodes.length < 2) continue;
              var pi = grp.pathItems.add();
              pi.closed = Boolean(contours[ci].closed);
              pi.filled = true;
              pi.fillColor = black;
              pi.stroked = false;
              for (var ni = 0; ni < nodes.length; ni++) {
                var n = nodes[ni];
                var pp = pi.pathPoints.add();
                pp.anchor = [gx + n.x * scale, baselineY + n.y * scale];
                pp.leftDirection = [gx + n.inX * scale, baselineY + n.inY * scale];
                pp.rightDirection = [gx + n.outX * scale, baselineY + n.outY * scale];
                pp.pointType = n.smooth ? PointType.SMOOTH : PointType.CORNER;
              }
            }
          }
        }

        try { app.executeMenuCommand("fitin"); } catch (_f) {}
        return ok({ rendered: items.length, artboard: "_Kerning" });
      } catch (e) {
        return fail(e);
      }
    },

    insertLiveTypeSample: function (payload) {
      try {
        if (app.documents.length === 0) return fail("No active Illustrator document.");
        var doc = app.activeDocument;
        var psName = String((payload && payload.postscriptName) || "");
        var familyName = String((payload && payload.familyName) || "");
        var sampleText = String((payload && payload.text) || "AVO HOT");

        var matchedFont = null;
        try {
          matchedFont = app.textFonts.getByName(psName);
        } catch (_e1) {
          for (var i = 0; i < app.textFonts.length; i++) {
            var f = app.textFonts[i];
            if (f.name === psName || f.family === familyName) {
              matchedFont = f;
              break;
            }
          }
        }

        var ab = doc.artboards[doc.artboards.getActiveArtboardIndex()];
        var r = ab.artboardRect;
        var layer = getOrCreateLayer(doc, "Ductus_LiveType");
        layer.locked = false;
        doc.activeLayer = layer;

        var tf = layer.textFrames.add();
        tf.contents = sampleText;
        tf.textRange.characterAttributes.size = 48;
        if (matchedFont) {
          tf.textRange.characterAttributes.textFont = matchedFont;
        }
        tf.position = [r[0] + 24, r[1] - 48];
        doc.selection = [tf];

        return ok({
          foundFont: Boolean(matchedFont),
          fontName: matchedFont ? matchedFont.name : null
        });
      } catch (e) {
        return fail(e);
      }
    }
  };
})();
