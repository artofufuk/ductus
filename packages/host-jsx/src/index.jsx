/**
 * The part of Ductus that runs inside Illustrator, as ExtendScript (ES3).
 *
 * It reads paths in the drawing schema that glyphometry uses (origin,
 * unitsPerPoint, yDown, paths[].pathPoints[]), draws metric guides, makes one
 * artboard per glyph, and writes contours back. The panel calls it through
 * evalScript; every method returns JSON, { ok, result } or { ok, error }.
 */

var DuctusHost = (function () {
  var initialArtboardWidths = {};
  var initialArtboardLefts = {};
  var autoFitEnabled = true;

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

  function isUserDrawLayer(layer) {
    if (!layer || !layer.visible || layer.locked) return false;
    var n = layer.name;
    return (
      n !== "Ductus_Metrics" &&
      n !== "Ductus_Ghost" &&
      n !== "Ductus_Preview" &&
      n !== "Ductus_Kerning" &&
      n !== "Ductus_LiveType"
    );
  }

  function overlapArea(a, b) {
    // Bounds: [left, top, right, bottom] where top > bottom
    var ox = Math.min(a[2], b[2]) - Math.max(a[0], b[0]);
    var oy = Math.min(a[1], b[1]) - Math.max(a[3], b[3]);
    if (ox <= 0 || oy <= 0) return 0;
    return ox * oy;
  }

  function findLayerByName(doc, name) {
    for (var i = 0; i < doc.layers.length; i++) {
      if (doc.layers[i].name === name) return doc.layers[i];
    }
    return null;
  }

  function updateArtboardSpacingLabel(guideLayer, abName, abRect, lsb, rsb, advanceWidth) {
    if (!guideLayer || !abName || !abRect) return;
    try {
      var labelName = "Ductus_SB_" + abName;
      var tf = null;
      for (var i = 0; i < guideLayer.textFrames.length; i++) {
        if (guideLayer.textFrames[i].name === labelName) {
          tf = guideLayer.textFrames[i];
          break;
        }
      }
      var text =
        lsb !== null && lsb !== undefined && rsb !== null && rsb !== undefined
          ? "LSB " + lsb + "   W " + advanceWidth + "   RSB " + rsb
          : "W " + advanceWidth;
      var cx = (abRect[0] + abRect[2]) / 2;
      var yPos = abRect[3] - 11;
      if (!tf) {
        tf = guideLayer.textFrames.pointText([cx, yPos]);
        tf.name = labelName;
        var c = new RGBColor();
        c.red = 138;
        c.green = 138;
        c.blue = 138;
        tf.textRange.characterAttributes.fillColor = c;
        tf.textRange.characterAttributes.size = 7.5;
        try {
          tf.textRange.paragraphAttributes.justification = Justification.CENTER;
        } catch (_jErr) {}
      } else {
        tf.position = [cx, yPos];
      }
      tf.contents = text;
      // Re-center after setting contents so text stays dead-center under the artboard
      try {
        var gb = tf.geometricBounds;
        var curCx = (gb[0] + gb[2]) / 2;
        if (Math.abs(curCx - cx) > 0.5) {
          tf.translate(cx - curCx, 0);
        }
      } catch (_cErr) {}
    } catch (_lblErr) {}
  }

  // Ensures no two artboards on the same row overlap or get closer than gapX.
  // Collects each artboard's artwork, metric guides, and ghost outlines before
  // moving anything so items are never shifted twice.
  function reflowRowsNoOverlap(doc, gapX) {
    var count = doc.artboards.length;
    if (count < 2) return false;

    var rects = [];
    for (var i = 0; i < count; i++) {
      var r = doc.artboards[i].artboardRect;
      rects.push([r[0], r[1], r[2], r[3]]);
    }

    // Group artboard indices by row (top coordinate within 10pt)
    var rows = [];
    for (var ri = 0; ri < count; ri++) {
      var top = rects[ri][1];
      var placed = false;
      for (var rj = 0; rj < rows.length; rj++) {
        if (Math.abs(rows[rj].top - top) <= 10) {
          rows[rj].indices.push(ri);
          placed = true;
          break;
        }
      }
      if (!placed) {
        rows.push({ top: top, indices: [ri] });
      }
    }

    // Compute required horizontal shift for each artboard
    var shifts = [];
    for (var si = 0; si < count; si++) shifts.push(0);
    var anyShift = false;

    for (var rk = 0; rk < rows.length; rk++) {
      var idxs = rows[rk].indices;
      if (idxs.length < 2) continue;
      idxs.sort(function (a, b) {
        return rects[a][0] - rects[b][0];
      });
      var prevRight = rects[idxs[0]][2];
      for (var k = 1; k < idxs.length; k++) {
        var idx = idxs[k];
        var targetLeft = prevRight + gapX;
        var curLeft = rects[idx][0];
        var curRight = rects[idx][2];
        if (Math.abs(curLeft - targetLeft) > 1) {
          var dx = Math.round(targetLeft - curLeft);
          shifts[idx] = dx;
          anyShift = true;
          prevRight = curRight + dx;
        } else {
          prevRight = curRight;
        }
      }
    }

    if (!anyShift) return false;

    // Assign each movable top-level pageItem to its best-matching artboard BEFORE moving
    var ownedDraw = [];
    var ownedGuides = [];
    var ownedGhosts = [];
    for (var oi = 0; oi < count; oi++) {
      ownedDraw.push([]);
      ownedGuides.push([]);
      ownedGhosts.push([]);
    }

    function bestArtboardForBounds(gb) {
      var bestIdx = -1;
      var bestArea = 0;
      for (var ai = 0; ai < count; ai++) {
        var area = overlapArea(gb, rects[ai]);
        if (area > bestArea) {
          bestArea = area;
          bestIdx = ai;
        }
      }
      return bestIdx;
    }

    for (var li = 0; li < doc.layers.length; li++) {
      var layer = doc.layers[li];
      if (!isUserDrawLayer(layer)) continue;
      for (var pi = 0; pi < layer.pageItems.length; pi++) {
        var item = layer.pageItems[pi];
        var owner = bestArtboardForBounds(item.geometricBounds);
        if (owner >= 0 && shifts[owner] !== 0) {
          ownedDraw[owner].push(item);
        }
      }
    }

    var guideLayer = findLayerByName(doc, "Ductus_Metrics");
    if (guideLayer) {
      var wasGuideLocked = guideLayer.locked;
      guideLayer.locked = false;
      for (var gi = 0; gi < guideLayer.pathItems.length; gi++) {
        var gp = guideLayer.pathItems[gi];
        var gOwner = bestArtboardForBounds(gp.geometricBounds);
        if (gOwner >= 0 && shifts[gOwner] !== 0) {
          ownedGuides[gOwner].push(gp);
        }
      }
      for (var ga = 0; ga < count; ga++) {
        if (shifts[ga] === 0) continue;
        for (var g2 = 0; g2 < ownedGuides[ga].length; g2++) {
          ownedGuides[ga][g2].translate(shifts[ga], 0);
        }
      }
      guideLayer.locked = wasGuideLocked;
    }

    var ghostLayer = findLayerByName(doc, "Ductus_Ghost");
    if (ghostLayer) {
      var wasGhostLocked = ghostLayer.locked;
      ghostLayer.locked = false;
      for (var ghi = 0; ghi < ghostLayer.pageItems.length; ghi++) {
        var ghp = ghostLayer.pageItems[ghi];
        var ghOwner = bestArtboardForBounds(ghp.geometricBounds);
        if (ghOwner >= 0 && shifts[ghOwner] !== 0) {
          ownedGhosts[ghOwner].push(ghp);
        }
      }
      for (var gha = 0; gha < count; gha++) {
        if (shifts[gha] === 0) continue;
        for (var gh2 = 0; gh2 < ownedGhosts[gha].length; gh2++) {
          ownedGhosts[gha][gh2].translate(shifts[gha], 0);
        }
      }
      ghostLayer.locked = wasGhostLocked;
    }

    for (var da = 0; da < count; da++) {
      if (shifts[da] === 0) continue;
      var oldR = rects[da];
      var shiftedRect = [
        oldR[0] + shifts[da],
        oldR[1],
        oldR[2] + shifts[da],
        oldR[3]
      ];
      try {
        doc.artboards[da].artboardRect = shiftedRect;
        var abNameShift = String(doc.artboards[da].name || "").replace(/^\s+|\s+$/g, "");
        if (abNameShift && initialArtboardLefts[abNameShift] !== undefined) {
          initialArtboardLefts[abNameShift] += shifts[da];
        }
        for (var d2 = 0; d2 < ownedDraw[da].length; d2++) {
          ownedDraw[da][d2].translate(shifts[da], 0);
        }
      } catch (_reflowBoundsErr) {
        // Ignore if shifting would exceed Illustrator's 16383pt canvas limit
      }
    }

    return true;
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

    setAutoFit: function (opts) {
      autoFitEnabled = Boolean(opts && opts.enabled);
      return ok({ enabled: autoFitEnabled });
    },

    previewVariableGlyph: function (opts) {
      try {
        var doc = null;
        for (var d0 = 0; d0 < app.documents.length; d0++) {
          if (String(app.documents[d0].name).indexOf("Ductus_Kerning") !== 0) {
            doc = app.documents[d0];
            break;
          }
        }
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

        var abRect = targetAb.artboardRect;
        var abH = Math.abs(abRect[1] - abRect[3]);
        var upm = (opts && opts.unitsPerEm) || 1000;
        var descender = (opts && opts.descender !== undefined) ? opts.descender : -200;
        var scale = abH / upm;
        var guides = findBaselineGuideY(doc, abRect);
        var originX = abRect[0];
        var baselineY =
          guides.baseline !== undefined ? guides.baseline : abRect[3] - descender * scale;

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
                var dx = cx < r2[0] ? r2[0] - cx : cx > r2[2] ? cx - r2[2] : 0;
                var dy = cy > r2[1] ? cy - r2[1] : cy < r2[3] ? r2[3] - cy : 0;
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
                  if (!vn || vn.indexOf("Artboard ") === 0 || vn.charAt(0) === "_") continue;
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
        if (!abName || abName.indexOf("Artboard ") === 0 || abName.charAt(0) === "_") {
          return ok({ glyphName: null });
        }

        var abRect = ab.artboardRect; // [left, top, right, bottom]
        var abW = Math.abs(abRect[2] - abRect[0]);
        var abH = Math.abs(abRect[1] - abRect[3]);
        var upp = abH > 0 ? upm / abH : 1;
        var advanceWidth = Math.round(abW * upp);

        // Measure live artwork bounds on this artboard for real-time LSB / RSB
        var minX = 1e9;
        var maxX = -1e9;
        var hasArtwork = false;
        for (var li = 0; li < doc.layers.length; li++) {
          var layer = doc.layers[li];
          if (!isUserDrawLayer(layer)) continue;
          for (var pi = 0; pi < layer.pageItems.length; pi++) {
            var item = layer.pageItems[pi];
            var igb = item.geometricBounds;
            if (overlapArea(igb, abRect) > 0) {
              if (igb[0] < minX) minX = igb[0];
              if (igb[2] > maxX) maxX = igb[2];
              hasArtwork = true;
            }
          }
        }

        var lsb = hasArtwork ? Math.round((minX - abRect[0]) * upp) : null;
        var rsb = hasArtwork ? Math.round((abRect[2] - maxX) * upp) : null;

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
        // The kerning preview is a document of its own and never the font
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
            layer.name === "Ductus_Preview" ||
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

        // Paths on every visible, unlocked layer except the ones Ductus draws on
        var candidatePaths = [];
        for (var li = 0; li < doc.layers.length; li++) {
          var layer = doc.layers[li];
          if (!layer.visible || layer.locked) continue;
          if (
            layer.name === "Ductus_Metrics" ||
            layer.name === "Ductus_Ghost" ||
            layer.name === "Ductus_Preview" ||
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

    prepareDocument: function (opts) {
      try {
        var doc;
        var createdDoc = false;
        if (app.documents.length === 0) {
          var preset = new DocumentPreset();
          preset.title = (opts && opts.familyName) ? String(opts.familyName) + " (Ductus)" : "Ductus Font";
          preset.width = 119;
          preset.height = 180;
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
        var cellHeightPt = (opts && opts.cellHeightPt) || (opts && opts.cellSizePt) || 180;
        var upm = metrics.unitsPerEm || 1000;
        var advanceWidth = (opts && opts.advanceWidth) ? Number(opts.advanceWidth) : Math.round(upm * 0.6);
        var cellWidthPt = Math.max(40, Math.round(cellHeightPt * (advanceWidth / upm)));
        var gapX = 24;
        var gapY = 36;
        var maxRowWidth = 2800;

        // Go to the artboard of this glyph if there is one
        for (var i = 0; i < doc.artboards.length; i++) {
          if (doc.artboards[i].name === glyphName) {
            doc.artboards.setActiveArtboardIndex(i);
            try {
              app.executeMenuCommand("fitin");
              var v0 = doc.views[0];
              if (v0) {
                var r0 = doc.artboards[i].artboardRect;
                v0.zoom = v0.zoom * 0.76;
                v0.centerPoint = [(r0[0] + r0[2]) / 2, (r0[1] + r0[3]) / 2 - Math.abs(r0[1] - r0[3]) * 0.14];
              }
            } catch (_e) {}
            return ok({ action: "focused", glyphName: glyphName, index: i });
          }
        }

        // Row-packed vertical-rectangle artboards starting from the top-left of the canvas
        var reused = false;
        var ab;
        var abRect;
        if (
          doc.artboards.length === 1 &&
          doc.artboards[0].name === "Artboard 1" &&
          doc.pageItems.length === 0
        ) {
          ab = doc.artboards[0];
          // How far out the canvas goes depends on the document, so try from the corner inwards
          var candidates = [-7950, -7800, -7400, -6800, -5600, -3600, 0];
          var placed = false;
          for (var ci0 = 0; ci0 < candidates.length; ci0++) {
            var cx = candidates[ci0];
            var cy = -cx;
            try {
              ab.artboardRect = [cx, cy, cx + cellWidthPt, cy - cellHeightPt];
              placed = true;
              break;
            } catch (_boundsErr) {}
          }
          if (!placed) {
            ab.artboardRect = [0, 0, cellWidthPt, -cellHeightPt];
          }
          ab.name = glyphName;
          abRect = ab.artboardRect;
          reused = true;
        } else {
          var baseRect = doc.artboards[0].artboardRect; // [left, top, right, bottom]
          var baseLeft = baseRect[0];
          var lastRect = doc.artboards[doc.artboards.length - 1].artboardRect;
          var left = lastRect[2] + gapX;
          var top = lastRect[1];
          if (left + cellWidthPt > baseLeft + maxRowWidth) {
            left = baseLeft;
            top = lastRect[3] - gapY;
          }
          abRect = [left, top, left + cellWidthPt, top - cellHeightPt];
          ab = doc.artboards.add(abRect);
          ab.name = glyphName;
        }

        var abIndex = doc.artboards.length - 1;
        if (reused) abIndex = 0;
        initialArtboardWidths[glyphName] = Math.round(Math.abs(abRect[2] - abRect[0]));
        initialArtboardLefts[glyphName] = Math.round(abRect[0]);
        doc.artboards.setActiveArtboardIndex(abIndex);

        // Metric guides, on a locked layer
        var scale = cellHeightPt / upm;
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
        updateArtboardSpacingLabel(guideLayer, glyphName, abRect, null, null, Math.round(advanceWidth));
        guideLayer.locked = true;

        // A faint reference character, centered on the artboard and standing on the baseline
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
            // Only outlines have the bounds of the drawn shape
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

        // Leave a layer active that can be drawn on
        var drawLayerName = (opts && opts.layerName) ? String(opts.layerName) : "Master_Regular";
        var drawLayer = getOrCreateLayer(doc, drawLayerName);
        drawLayer.locked = false;
        doc.activeLayer = drawLayer;

        // Contours the glyph already has, centered on the artboard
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

        try {
          app.executeMenuCommand("fitin");
          var v1 = doc.views[0];
          if (v1) {
            v1.zoom = v1.zoom * 0.76;
            v1.centerPoint = [(abRect[0] + abRect[2]) / 2, (abRect[1] + abRect[3]) / 2 - Math.abs(abRect[1] - abRect[3]) * 0.14];
          }
        } catch (_e2) {}
        return ok({ action: "created", glyphName: glyphName, index: abIndex });
      } catch (e) {
        return fail(e);
      }
    },

    updateGlyphArtboardMetrics: function (opts) {
      try {
        var doc = null;
        for (var d0 = 0; d0 < app.documents.length; d0++) {
          if (String(app.documents[d0].name).indexOf("Ductus_Kerning") !== 0) {
            doc = app.documents[d0];
            break;
          }
        }
        if (!doc) return ok({ updated: false });

        var glyphName = String((opts && opts.glyphName) || "");
        var upm = (opts && opts.unitsPerEm) || 1000;
        var advanceWidth = Number((opts && opts.advanceWidth) || 0);
        var deltaLsb = Number((opts && opts.deltaLsb) || 0);

        var targetAb = null;
        for (var i = 0; i < doc.artboards.length; i++) {
          if (doc.artboards[i].name === glyphName) {
            targetAb = doc.artboards[i];
            break;
          }
        }
        if (!targetAb) return ok({ updated: false });

        var oldRect = targetAb.artboardRect; // [left, top, right, bottom]
        var abHeightPt = Math.abs(oldRect[1] - oldRect[3]);
        var scale = abHeightPt / upm;
        var newWidthPt = Math.max(24, Math.round(advanceWidth * scale));
        var newRect = [oldRect[0], oldRect[1], oldRect[0] + newWidthPt, oldRect[3]];

        // Shift artwork horizontally when LSB changed
        if (deltaLsb !== 0) {
          var dxPt = deltaLsb * scale;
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
              var item = layer.pageItems[pi];
              if (rectsIntersect(item.geometricBounds, oldRect)) {
                item.translate(dxPt, 0);
              }
            }
          }
        }

        targetAb.artboardRect = newRect;

        // Resize metric guides inside this artboard to match the new width
        var guideLayer = getOrCreateLayer(doc, "Ductus_Metrics");
        guideLayer.locked = false;
        for (var gi = 0; gi < guideLayer.pathItems.length; gi++) {
          var gp = guideLayer.pathItems[gi];
          if (!gp.guides || gp.pathPoints.length < 2) continue;
          if (rectsIntersect(gp.geometricBounds, oldRect)) {
            var gy = gp.pathPoints[0].anchor[1];
            gp.setEntirePath([
              [newRect[0], gy],
              [newRect[2], gy]
            ]);
          }
        }
        guideLayer.locked = true;

        reflowRowsNoOverlap(doc, 24);
        return ok({ updated: true, widthPt: newWidthPt });
      } catch (e) {
        return fail(e);
      }
    },

    autoFitArtboards: function (opts) {
      try {
        if (!autoFitEnabled) return ok({ resized: 0 });
        var doc = null;
        for (var d0 = 0; d0 < app.documents.length; d0++) {
          if (String(app.documents[d0].name).indexOf("Ductus_Kerning") !== 0) {
            doc = app.documents[d0];
            break;
          }
        }
        if (!doc) return ok({ resized: 0 });

        var padPt = (opts && opts.padPt) ? Number(opts.padPt) : 10;
        var gapX = (opts && opts.gapX) ? Number(opts.gapX) : 24;
        var count = doc.artboards.length;
        if (count === 0) return ok({ resized: 0 });

        var rects = [];
        for (var i = 0; i < count; i++) {
          var r = doc.artboards[i].artboardRect;
          rects.push([r[0], r[1], r[2], r[3]]);
        }

        // Assign each top-level user drawing item to its primary artboard
        // (largest overlap, or nearest artboard within 160pt when drawn/dragged outside)
        var itemsByAb = [];
        for (var k0 = 0; k0 < count; k0++) itemsByAb.push([]);

        function distToRect(gb, r) {
          var cx = (gb[0] + gb[2]) / 2;
          var cy = (gb[1] + gb[3]) / 2;
          var dx = cx < r[0] ? r[0] - cx : cx > r[2] ? cx - r[2] : 0;
          var dy = cy > r[1] ? cy - r[1] : cy < r[3] ? r[3] - cy : 0;
          return Math.sqrt(dx * dx + dy * dy);
        }

        for (var li = 0; li < doc.layers.length; li++) {
          var layer = doc.layers[li];
          if (!isUserDrawLayer(layer)) continue;
          for (var pi = 0; pi < layer.pageItems.length; pi++) {
            var item = layer.pageItems[pi];
            var gb = item.geometricBounds; // [left, top, right, bottom]
            var bestIdx = -1;
            var bestArea = 0;
            for (var ai = 0; ai < count; ai++) {
              var area = overlapArea(gb, rects[ai]);
              if (area > bestArea) {
                bestArea = area;
                bestIdx = ai;
              }
            }
            if (bestIdx < 0) {
              var bestDist = 160;
              for (var aj = 0; aj < count; aj++) {
                var d = distToRect(gb, rects[aj]);
                if (d < bestDist) {
                  bestDist = d;
                  bestIdx = aj;
                }
              }
            }
            if (bestIdx >= 0) {
              itemsByAb[bestIdx].push(item);
            }
          }
        }

        var guideLayer = findLayerByName(doc, "Ductus_Metrics");
        var wasGuideLocked = guideLayer ? guideLayer.locked : true;
        if (guideLayer) guideLayer.locked = false;

        var resized = 0;
        for (var a = 0; a < count; a++) {
          var ab = doc.artboards[a];
          var name = String(ab.name || "").replace(/^\s+|\s+$/g, "");
          if (!name || name.indexOf("Artboard ") === 0 || name.charAt(0) === "_") continue;

          var oldRect = rects[a];
          var oldWidth = Math.abs(oldRect[2] - oldRect[0]);
          if (initialArtboardWidths[name] === undefined) {
            initialArtboardWidths[name] = Math.round(oldWidth);
          }
          if (initialArtboardLefts[name] === undefined) {
            initialArtboardLefts[name] = Math.round(oldRect[0]);
          }

          var baseLeft = initialArtboardLefts[name];
          var origW = initialArtboardWidths[name];
          var baseRight = baseLeft + origW;
          var items = itemsByAb[a];
          var newLeft = baseLeft;
          var newRight = baseRight;

          if (items.length > 0) {
            var minX = 1e9;
            var maxX = -1e9;
            for (var j = 0; j < items.length; j++) {
              var b = items[j].geometricBounds;
              if (b[0] < minX) minX = b[0];
              if (b[2] > maxX) maxX = b[2];
            }

            // Stay completely steady at international standard bounds [baseLeft, baseRight]
            // while artwork fits inside; expand smoothly past them and shrink smoothly
            // back step-by-step down to [baseLeft, baseRight] when pulled back in.
            var wantLeft = Math.floor(minX - padPt);
            var wantRight = Math.ceil(maxX + padPt);
            newLeft = wantLeft < baseLeft ? wantLeft : baseLeft;
            newRight = wantRight > baseRight ? wantRight : baseRight;
          }

          var changed =
            Math.abs(newLeft - oldRect[0]) > 1 || Math.abs(newRight - oldRect[2]) > 1;

          if (changed) {
            var newRect = [newLeft, oldRect[1], newRight, oldRect[3]];
            var appliedRect = false;
            try {
              ab.artboardRect = newRect;
              appliedRect = true;
            } catch (_edgeErr) {
              // If left-expanding hits Illustrator's canvas edge, keep left fixed and shift artwork right
              if (newLeft < oldRect[0]) {
                var pushRight = oldRect[0] - newLeft;
                var fallbackRect = [oldRect[0], oldRect[1], newRight + pushRight, oldRect[3]];
                try {
                  ab.artboardRect = fallbackRect;
                  for (var s0 = 0; s0 < items.length; s0++) {
                    items[s0].translate(pushRight, 0);
                  }
                  newRect = fallbackRect;
                  appliedRect = true;
                } catch (_edgeErr2) {}
              }
            }
            if (appliedRect) {
              if (guideLayer) {
                for (var gi = 0; gi < guideLayer.pathItems.length; gi++) {
                  var gp = guideLayer.pathItems[gi];
                  if (!gp.guides || gp.pathPoints.length < 2) continue;
                  var gy = gp.pathPoints[0].anchor[1];
                  var gx0 = gp.pathPoints[0].anchor[0];
                  var gx1 = gp.pathPoints[1].anchor[0];
                  if (
                    gy <= oldRect[1] + 2 &&
                    gy >= oldRect[3] - 2 &&
                    Math.max(gx0, gx1) >= oldRect[0] - 2 &&
                    Math.min(gx0, gx1) <= oldRect[2] + 2
                  ) {
                    gp.setEntirePath([
                      [newRect[0], gy],
                      [newRect[2], gy]
                    ]);
                  }
                }
              }
              rects[a] = newRect;
              resized++;
            }
          }

          if (guideLayer) {
            var curR = rects[a];
            var curH = Math.abs(curR[1] - curR[3]);
            var curW = Math.abs(curR[2] - curR[0]);
            var curUpp = curH > 0 ? 1000 / curH : 1;
            var curAdv = Math.round(curW * curUpp);
            var curLsb = null;
            var curRsb = null;
            if (items.length > 0) {
              var mMin = 1e9;
              var mMax = -1e9;
              for (var mi = 0; mi < items.length; mi++) {
                var mb = items[mi].geometricBounds;
                if (mb[0] < mMin) mMin = mb[0];
                if (mb[2] > mMax) mMax = mb[2];
              }
              curLsb = Math.round((mMin - curR[0]) * curUpp);
              curRsb = Math.round((curR[2] - mMax) * curUpp);
            }
            updateArtboardSpacingLabel(guideLayer, name, curR, curLsb, curRsb, curAdv);
          }
        }

        if (guideLayer) guideLayer.locked = wasGuideLocked;

        if (resized > 0) {
          reflowRowsNoOverlap(doc, gapX);
        }
        return ok({ resized: resized });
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

        // Kerning is shown in a document of its own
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

        // Baseline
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

          // Where the glyph starts
          var vLine = layer.pathItems.add();
          vLine.setEntirePath([[gx, abRect[1] - 24], [gx, abRect[3] + 24]]);
          vLine.filled = false;
          vLine.stroked = true;
          vLine.strokeWidth = 0.5;
          vLine.strokeColor = cyan;
          vLine.opacity = 35;

          // The kerning of the selected pair, as a band with its value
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
    },

    deleteGlyphArtboard: function (opts) {
      try {
        var doc = null;
        for (var d0 = 0; d0 < app.documents.length; d0++) {
          if (String(app.documents[d0].name).indexOf("Ductus_Kerning") !== 0) {
            doc = app.documents[d0];
            break;
          }
        }
        if (!doc) return ok({ deleted: false });

        var glyphName = String((opts && opts.glyphName) || "");
        if (!glyphName) return ok({ deleted: false });

        var targetIdx = -1;
        for (var i = 0; i < doc.artboards.length; i++) {
          if (doc.artboards[i].name === glyphName) {
            targetIdx = i;
            break;
          }
        }
        if (targetIdx < 0) return ok({ deleted: false });

        var abRect = doc.artboards[targetIdx].artboardRect; // [L, T, R, B]
        var L = abRect[0] - 4;
        var T = abRect[1] + 4;
        var R = abRect[2] + 4;
        var B = abRect[3] - 4;

        // Remove items inside this artboard across layers (including guides & ghost)
        for (var li = 0; li < doc.layers.length; li++) {
          var lyr = doc.layers[li];
          var wasLocked = lyr.locked;
          try {
            lyr.locked = false;
            for (var pi = lyr.pageItems.length - 1; pi >= 0; pi--) {
              var item = lyr.pageItems[pi];
              var gb = item.geometricBounds;
              if (!gb) continue;
              var cx = (gb[0] + gb[2]) / 2;
              var cy = (gb[1] + gb[3]) / 2;
              if (cx >= L && cx <= R && cy <= T && cy >= B) {
                try { item.remove(); } catch (_rm) {}
              }
            }
          } catch (_le) {}
          try { lyr.locked = wasLocked; } catch (_lk) {}
        }

        if (doc.artboards.length > 1) {
          doc.artboards[targetIdx].remove();
        } else {
          doc.artboards[targetIdx].name = "Artboard 1";
        }
        return ok({ deleted: true, glyphName: glyphName });
      } catch (e) {
        return fail(e);
      }
    }
  };
})();
