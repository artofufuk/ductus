/**
 * The part of Ductus that runs inside Illustrator, as ExtendScript (ES3).
 *
 * It reads paths in the drawing schema that glyphometry uses (origin,
 * unitsPerPoint, yDown, paths[].pathPoints[]), draws metric guides, makes one
 * artboard per glyph, and writes contours back. The panel calls it through
 * evalScript; every method returns JSON, { ok, result } or { ok, error }.
 */

var DuctusHost = (function () {
  /** A key for artwork that the panel has drawn itself and need not read back. */
  var TRUSTED = "drawn";

  // The left and right edge of the artwork on each artboard when auto-fit last
  // looked. Artwork that stands out of its artboard on purpose, like the tail of a
  // Q or a mark, is only fitted when somebody draws on it.
  // Each document has its own: two fonts have letters of the same name.
  var fittedArtwork = {};
  var initialArtboardWidths = {};
  var initialArtboardLefts = {};
  var measuresByDocument = {};

  function useMeasuresOf(doc) {
    var key = "_" + documentKey(doc);
    var own = measuresByDocument[key];
    if (!own) own = measuresByDocument[key] = { fitted: {}, widths: {}, lefts: {} };
    fittedArtwork = own.fitted;
    initialArtboardWidths = own.widths;
    initialArtboardLefts = own.lefts;
  }

  var autoFitEnabled = true;

  /** JSON that is written already. */
  function Written(json) {
    this.json = json;
  }

  function stringify(val) {
    if (val === null || val === undefined) return "null";
    if (val instanceof Written) return val.json;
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
          .replace(/\r/g, "\\r")
          .replace(/[\x00-\x1f]/g, " ") +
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

  /** A short text that changes with the numbers; a hundredth of a point counts, what is lost in saving does not. */
  function keyOf(values) {
    var a = 7;
    var b = 11;
    for (var i = 0; i < values.length; i++) {
      var v = Math.round(Number(values[i] || 0) * 100);
      a = (a * 31 + v + 1e12) % 2147483647;
      b = (b * 37 + v + 1e12) % 2147483629;
    }
    return a.toString(36) + b.toString(36);
  }

  function ok(result) {
    return stringify({ ok: true, result: result });
  }

  function fail(error) {
    var line = error && typeof error === "object" && error.line ? " (line " + error.line + ")" : "";
    return stringify({ ok: false, error: String(error) + line });
  }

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

  function hexByte(value) {
    var text = Math.max(0, Math.min(255, Math.round(value))).toString(16);
    return text.length < 2 ? "0" + text : text;
  }

  // The fill of a path as "#rrggbb" for a color font, or "" for black, which is
  // the color of the text, and for patterns and gradients
  function fillOf(item) {
    if (!item.filled) return "";
    var color = item.fillColor;
    var tint = 1;
    if (color && color.typename === "SpotColor") {
      tint = color.tint / 100;
      color = color.spot.color;
    }
    if (!color) return "";
    var rgb;
    if (color.typename === "RGBColor") rgb = [color.red, color.green, color.blue];
    else if (color.typename === "GrayColor") rgb = [255 - color.gray * 2.55, 255 - color.gray * 2.55, 255 - color.gray * 2.55];
    else if (color.typename === "CMYKColor") {
      var paper = 1 - color.black / 100;
      rgb = [255 * (1 - color.cyan / 100) * paper, 255 * (1 - color.magenta / 100) * paper, 255 * (1 - color.yellow / 100) * paper];
    } else return "";
    for (var i = 0; i < 3; i++) rgb[i] = 255 - (255 - rgb[i]) * tint;
    // Rich and plain black, in either color mode
    if (rgb[0] < 45 && rgb[1] < 45 && rgb[2] < 45) return "";
    return "#" + hexByte(rgb[0]) + hexByte(rgb[1]) + hexByte(rgb[2]);
  }

  function colorOf(hex) {
    var color = new RGBColor();
    color.red = parseInt(hex.substr(1, 2), 16);
    color.green = parseInt(hex.substr(3, 2), 16);
    color.blue = parseInt(hex.substr(5, 2), 16);
    return color;
  }

  // The same as text and as one list of numbers: anchor, left and right handle and
  // 1 for a smooth point, seven for each. A large font has ten thousands of
  // points, and as many objects bring ExtendScript to a halt.
  function pathItemToText(item) {
    var points = item.pathPoints;
    var values = [];
    for (var k = 0, n = points.length; k < n; k++) {
      var pt = points[k];
      var anchor = pt.anchor;
      var left = pt.leftDirection;
      var right = pt.rightDirection;
      values.push(anchor[0], anchor[1], left[0], left[1], right[0], right[1], pt.pointType === PointType.SMOOTH ? 1 : 0);
    }
    var fill = fillOf(item);
    return '{"closed":' + (item.closed ? "true" : "false") + (fill ? ',"fill":"' + fill + '"' : "") + ',"points":[' + values.join(",") + "]}";
  }

  function rectsIntersect(a, b) {
    // Illustrator bounds: [left, top, right, bottom] where top > bottom
    return !(a[2] < b[0] || a[0] > b[2] || a[3] > b[1] || a[1] < b[3]);
  }

  // The metric guides of a document. Reading Illustrator's objects is slow, so
  // what looks at several artboards reads them once and passes them on.
  var METRIC_GUIDES = { baseline: true, xheight: true, capheight: true, ascender: true, descender: true };

  /** Of all artboards; `only` reads those of one name. */
  function readMetricGuides(doc, only) {
    var found = [];
    // There are five on every artboard, all on this layer: going through the
    // whole document instead takes seconds in a large font
    var layer = findLayerByName(doc, "Ductus_Metrics");
    var items = layer && layer.pathItems && layer.pathItems.length > 0 ? layer.pathItems : doc.pathItems;
    var count = items.length;
    for (var i = 0; i < count; i++) {
      var p = items[i];
      var name = String(p.name || "").toLowerCase();
      if (only ? name !== only : !METRIC_GUIDES[name]) continue;
      if (!p.guides || p.pathPoints.length < 1) continue;
      found.push({ name: name, bounds: p.geometricBounds, y: p.pathPoints[0].anchor[1] });
    }
    return found;
  }

  function findBaselineGuideY(doc, artboardRect, metricGuides) {
    var all = metricGuides || readMetricGuides(doc);
    var guides = {};
    for (var i = 0; i < all.length; i++) {
      if (artboardRect && !rectsIntersect(all[i].bounds, artboardRect)) continue;
      guides[all[i].name] = all[i].y;
    }
    return guides;
  }

  function isKerningDocument(doc) {
    return String(doc.name).indexOf("Ductus_Kerning") === 0;
  }

  // The document of the font: the active one, unless that is the kerning preview
  function fontDocument() {
    if (app.documents.length === 0) return null;
    var found = isKerningDocument(app.activeDocument) ? null : app.activeDocument;
    for (var i = 0; !found && i < app.documents.length; i++) {
      if (!isKerningDocument(app.documents[i])) found = app.documents[i];
    }
    if (found) useMeasuresOf(found);
    return found;
  }

  // What a document is known by: its path, or its name and number until it is
  // saved. The name alone is given again when a document is closed.
  function documentKey(doc) {
    try {
      if (doc.path && String(doc.path) !== "") return String(doc.fullName);
    } catch (_unsaved) {}
    var id = /xmpMM:DocumentID(?:="([^"]*)"|>([^<]*)<)/.exec(String(doc.XMPString || ""));
    return String(doc.name) + (id ? "#" + (id[1] || id[2]) : "");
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
    var survey = { paths: [], rects: [], indexes: {}, guides: readMetricGuides(doc, "baseline") };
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

  // Where the origin of the glyph is on its artboard, and how many points a unit has
  function glyphFrame(doc, artboardRect, unitsPerEm, descender, metricGuides) {
    var scale = Math.abs(artboardRect[1] - artboardRect[3]) / (unitsPerEm || 1000);
    var guides = findBaselineGuideY(doc, artboardRect, metricGuides);
    return {
      x: artboardRect[0],
      y: guides.baseline !== undefined ? guides.baseline : artboardRect[3] - (descender || 0) * scale,
      scale: scale
    };
  }

  function placePoint(point, node, frame) {
    point.anchor = [frame.x + node.x * frame.scale, frame.y + node.y * frame.scale];
    point.leftDirection = [frame.x + node.inX * frame.scale, frame.y + node.inY * frame.scale];
    point.rightDirection = [frame.x + node.outX * frame.scale, frame.y + node.outY * frame.scale];
    point.pointType = node.smooth ? PointType.SMOOTH : PointType.CORNER;
  }

  // A new artboard for a glyph after the last one, with its metric guides. Rows
  // start at the top left of the canvas and are filled up to a width.
  /** What the glyph on the last artboard needs to its right. */
  var roomAfterLast = 0;

  function addFontDocument(title) {
    roomAfterLast = 0;
    var preset = new DocumentPreset();
    preset.title = title;
    preset.width = 119;
    preset.height = 180;
    preset.colorMode = DocumentColorSpace.RGB;
    preset.units = RulerUnits.Points;
    try {
      preset.scaleFactor = 1;
    } catch (_sf) {}
    var doc = app.documents.addDocument("Print", preset);
    useMeasuresOf(doc);
    return doc;
  }

  /** Runs `action` with messages on, whatever a script before it has set. */
  function withAlerts(action) {
    var level = app.userInteractionLevel;
    try {
      app.userInteractionLevel = UserInteractionLevel.DISPLAYALERTS;
      return action();
    } catch (e) {
      return fail(e);
    } finally {
      app.userInteractionLevel = level;
    }
  }

  // `room` says how far artwork stands out of the em, in units: above and below
  // for the whole font, and left and right for this glyph.
  function addGlyphArtboard(doc, glyphName, metrics, advanceWidth, cellHeightPt, room) {
    var upm = metrics.unitsPerEm || 1000;
    var cellWidthPt = Math.max(8, cellHeightPt * (advanceWidth / upm));
    var gapX = 24;
    // Marks may stand above the artboard, which is one em high
    var overshoot = (metrics.ascender || 800) - (metrics.descender || -200) - upm;
    var gapY = 36 + Math.max(0, (overshoot * cellHeightPt) / upm);
    // Twice as much, so that artwork off its artboard is still nearest to that
    if (room) {
      gapY = Math.max(gapY, 36 + (2 * (room.above + room.below) * cellHeightPt) / upm);
      gapX += (2 * (room.left + roomAfterLast) * cellHeightPt) / upm;
      roomAfterLast = room.right;
    }
    var maxRowWidth = 2800;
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
    initialArtboardWidths[glyphName] = Math.abs(abRect[2] - abRect[0]);
    initialArtboardLefts[glyphName] = abRect[0];
    fittedArtwork[glyphName] = "";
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
    guideLayer.locked = true;
    return { index: abIndex, rect: abRect, baselineY: baselineY };
  }

  // Black: the document's current color may be white, on white artboards
  function ink() {
    var black = new RGBColor();
    black.red = 0;
    black.green = 0;
    black.blue = 0;
    return black;
  }

  // One compound path, so that counters stay open. Calls of other panels can run
  // in the middle of this one, and Illustrator then clears a compound path that
  // is still empty; that is noticed as an error, and the path is drawn again.
  // One compound path, or in a color font one for each run of contours with the
  // same color. Gives back the one in front.
  function drawContours(layer, contours, frame, fillColor) {
    var front = null;
    for (var end = contours.length; end > 0; ) {
      var fill = contours[end - 1].fill || "";
      var start = end - 1;
      while (start > 0 && (contours[start - 1].fill || "") === fill) start--;
      front = drawCompound(layer, contours.slice(start, end), frame, fill ? colorOf(fill) : fillColor) || front;
      end = start;
    }
    return front;
  }

  function drawCompound(layer, contours, frame, fillColor) {
    for (var attempt = 1; ; attempt++) {
      var compound = null;
      try {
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

  function hasSamePoints(paths, contours) {
    if (paths.length !== contours.length) return false;
    for (var i = 0; i < paths.length; i++) {
      if (paths[i].pathPoints.length !== contours[i].nodes.length) return false;
    }
    return true;
  }

  // Puts the outline of a glyph on its artboard. Paths whose points only moved
  // keep their appearance; else they are drawn again as one compound path.
  function replaceOutline(doc, glyph, opts, always, survey) {
    var rect = surveyedRect(survey, String(glyph.glyphName));
    if (!rect) return null;
    var frame = glyphFrame(doc, rect, opts.unitsPerEm, opts.descender, survey.guides);
    var paths = drawnPathsOn(rect, survey);
    var contours = glyph.contours || [];
    if (!always && hasSamePoints(paths, contours)) {
      for (var i = 0; i < paths.length; i++) {
        var points = paths[i].pathPoints;
        for (var k = 0; k < points.length; k++) placePoint(points[k], contours[i].nodes[k], frame);
      }
      delete fittedArtwork[String(glyph.glyphName)];
      return paths;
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
    for (var r = paths.length - 1; r >= 0; r--) paths[r].remove();
    var drawn = contours.length > 0 ? drawContours(layer, contours, frame, color) : null;
    delete fittedArtwork[String(glyph.glyphName)];
    return drawn ? [drawn] : [];
  }

  // Commands of Illustrator that would ask something would wait for an answer
  // that nobody sees, and the panel with them.
  function withoutAlerts(action) {
    var level = app.userInteractionLevel;
    app.userInteractionLevel = UserInteractionLevel.DONTDISPLAYALERTS;
    try {
      return action();
    } finally {
      app.userInteractionLevel = level;
    }
  }

  // Fonts for the reference character by range of code points. Illustrator's
  // default, Myriad Pro, shows an empty box for most scripts.
  var REFERENCE_FONTS = [
    [0x0530, 0x058f, ["Mshtakan", "NotoSansArmenian-Regular", "Sylfaen"]],
    [0x0590, 0x05ff, ["ArialHebrew", "ArialMT", "SegoeUI"]],
    [0x0600, 0x077f, ["GeezaPro", "ArialMT", "SegoeUI"]],
    [0xfb50, 0xfeff, ["GeezaPro", "ArialMT", "SegoeUI"]],
    [0x0900, 0x097f, ["KohinoorDevanagari-Regular", "NirmalaUI", "Mangal"]],
    [0x0e00, 0x0e7f, ["Thonburi", "LeelawadeeUI", "Tahoma"]],
    [0x10a0, 0x10ff, ["HelveticaNeue", "SegoeUI", "Sylfaen"]],
    [0x1100, 0x11ff, ["AppleSDGothicNeo-Regular", "MalgunGothic"]],
    [0xac00, 0xd7af, ["AppleSDGothicNeo-Regular", "MalgunGothic"]],
    [0x3040, 0x30ff, ["HiraKakuProN-W3", "HiraginoSans-W3", "YuGothic-Regular", "KozGoPr6N-Regular"]],
    [0x3400, 0x9fff, ["PingFangSC-Regular", "MicrosoftYaHei", "HiraKakuProN-W3", "KozGoPr6N-Regular"]],
    [0x2190, 0x27bf, ["ArialUnicodeMS", "AppleSymbols", "SegoeUISymbol"]]
  ];
  var DEFAULT_REFERENCE_FONTS = ["HelveticaNeue", "ArialMT"];
  var FALLBACK_REFERENCE_FONTS = ["ArialUnicodeMS", "SegoeUI", "ArialMT"];

  function firstFont(names) {
    for (var i = 0; i < names.length; i++) {
      try {
        return app.textFonts.getByName(names[i]);
      } catch (_missing) {}
    }
    return null;
  }

  function referenceFont(character) {
    var code = character.charCodeAt(0);
    var names = code < 0x0500 && !(code >= 0x0300 && code <= 0x036f) ? DEFAULT_REFERENCE_FONTS : [];
    for (var i = 0; i < REFERENCE_FONTS.length; i++) {
      if (code >= REFERENCE_FONTS[i][0] && code <= REFERENCE_FONTS[i][1]) names = REFERENCE_FONTS[i][2];
    }
    return firstFont(names) || firstFont(FALLBACK_REFERENCE_FONTS);
  }

  // The panel's data travels in the metadata of the document, encoded as a URI
  var DATA_NAMESPACE = "https://github.com/artofufuk/ductus/ns/1.0/";

  function readData(xmp) {
    var match = /ductus:font(?:="([^"]*)"|>([^<]*)<)/.exec(xmp);
    return match ? match[1] || match[2] || "" : "";
  }

  function withData(xmp, data) {
    var clean = xmp
      .replace(/<rdf:Description[^>]*>\s*<ductus:font>[^<]*<\/ductus:font>\s*<\/rdf:Description>/g, "")
      .replace(/<ductus:font>[^<]*<\/ductus:font>/g, "")
      // One space only: metadata ends in kilobytes of them, which \\s+ would try from every one
      .replace(/\sductus:font="[^"]*"/g, "");
    var entry =
      '<rdf:Description rdf:about="" xmlns:ductus="' + DATA_NAMESPACE + '"><ductus:font>' + data + "</ductus:font></rdf:Description>";
    return clean.replace("</rdf:RDF>", entry + "</rdf:RDF>");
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
        // A wider gap stays: artwork may stand in it
        if (targetLeft - curLeft > 1) {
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
      for (var pi = 0, pageItemCount = layer.pageItems.length; pi < pageItemCount; pi++) {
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
          for (var pi = 0, pageItemCount = layer.pageItems.length; pi < pageItemCount; pi++) {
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
        var hash = 7;
        // Depends on the order of the values, so that changes do not cancel out
        function mix(value) {
          hash = (hash * 31 + Math.round(value * 10) + 1e9) % 2147483647;
        }
        for (var ai = 0, artboardCount = doc.artboards.length; ai < artboardCount; ai++) {
          var ab = doc.artboards[ai];
          var abRect = ab.artboardRect;
          var abName = String(ab.name || "");
          for (var ci = 0; ci < abName.length; ci++) mix(abName.charCodeAt(ci));
          for (var ri = 0; ri < 4; ri++) mix(abRect[ri]);
        }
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
          for (var pi = 0, pageItemCount = layer.pageItems.length; pi < pageItemCount; pi++) {
            collectPathItems(layer.pageItems[pi], items);
          }
          itemCount += items.length;
          for (var k = 0; k < items.length; k++) {
            var it = items[k];
            var gb = it.geometricBounds;
            for (var gi = 0; gi < 4; gi++) mix(gb[gi]);
            mix(it.pathPoints.length);
            // A point or handle can move without changing the bounds
            mix(Number(it.length) || 0);
            mix(Number(it.area) || 0);
          }
        }
        parts.push(itemCount, hash);
        var open = [];
        for (var oi = 0; oi < app.documents.length; oi++) open.push(documentKey(app.documents[oi]));
        return ok({ sig: parts.join("|"), document: documentKey(doc), open: open });
      } catch (e) {
        return fail(e);
      }
    },

    // The outlines of glyphs that were changed in the panel
    replaceOutlines: function (opts) {
      try {
        var doc = fontDocument();
        if (!doc) return ok({ replaced: 0 });
        var glyphs = opts.glyphs || [];
        var survey = surveyDocument(doc);
        var replaced = 0;
        for (var i = 0; i < glyphs.length; i++) {
          if (replaceOutline(doc, glyphs[i], opts, false, survey)) replaced++;
        }
        return ok({ replaced: replaced });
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
        var survey = opts.isNew ? { paths: [], rects: [], indexes: {}, guides: [] } : surveyDocument(doc);
        var layer = getOrCreateLayer(doc, String(opts.layerName || "Master_Regular"));
        layer.locked = false;
        var resized = false;
        for (var i = 0; i < glyphs.length; i++) {
          var name = String(glyphs[i].glyphName);
          var rect = surveyedRect(survey, name);
          if (!rect) {
            var added = addGlyphArtboard(doc, name, metrics, glyphs[i].advanceWidth, 180, glyphs[i].room);
            var frame = { x: added.rect[0], y: added.baselineY, scale: 180 / metrics.unitsPerEm };
            drawContours(layer, glyphs[i].contours || [], frame, null);
            delete fittedArtwork[name];
            continue;
          }
          var width = Math.max(8, (Math.abs(rect[1] - rect[3]) * glyphs[i].advanceWidth) / metrics.unitsPerEm);
          if (Math.abs(rect[2] - rect[0] - width) > 0.01) {
            doc.artboards[survey.indexes["_" + name]].artboardRect = [rect[0], rect[1], rect[0] + width, rect[3]];
            initialArtboardWidths[name] = width;
            initialArtboardLefts[name] = rect[0];
            resized = true;
          }
          replaceOutline(doc, glyphs[i], frameOpts, false, survey);
        }
        if (resized) reflowRowsNoOverlap(doc, 24);
        if (opts.isLast) {
          doc.selection = null;
          app.executeMenuCommand("fitall");
        }
        return ok({ drawn: glyphs.length, artboards: doc.artboards.length });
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
        var survey = surveyDocument(doc);

        if (command === "simplify") {
          var picked = [];
          for (var s = 0; s < glyphs.length; s++) {
            var place = surveyedRect(survey, String(glyphs[s].glyphName));
            if (place) picked = picked.concat(drawnPathsOn(place, survey));
          }
          if (picked.length === 0) return ok({ changed: 0 });
          doc.selection = picked;
          app.executeMenuCommand("simplify menu item");
          return ok({ changed: glyphs.length });
        }

        return withoutAlerts(function () {
          for (var i = 0; i < glyphs.length; i++) {
            var rect = surveyedRect(survey, String(glyphs[i].glyphName));
            if (!rect) continue;
            if (command === "outlineStroke") {
              var stroked = [];
              var paths = drawnPathsOn(rect, survey);
              for (var p = 0; p < paths.length; p++) {
                if (paths[p].stroked && paths[p].strokeWidth > 0) stroked.push(paths[p]);
              }
              if (stroked.length === 0) continue;
              app.redraw();
              doc.selection = stroked;
              app.executeMenuCommand("OffsetPath v22");
            } else if (command === "unite") {
              if (!glyphs[i].contours || glyphs[i].contours.length === 0) continue;
              // Pathfinder takes groups only, and has to know which contours are counters
              var compound = (replaceOutline(doc, glyphs[i], opts, true, survey) || [])[0];
              if (!compound) continue;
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
            changed++;
          }
          doc.selection = null;
          app.redraw();
          return ok({ changed: changed });
        });
      } catch (e) {
        return fail(e);
      }
    },

    readFontData: function () {
      try {
        var doc = fontDocument();
        if (!doc) return ok({ document: "", data: "", artboards: [] });
        var names = [];
        for (var i = 0; i < doc.artboards.length; i++) names.push(String(doc.artboards[i].name || ""));
        return ok({ document: documentKey(doc), data: readData(doc.XMPString), artboards: names });
      } catch (e) {
        return fail(e);
      }
    },

    writeFontData: function (opts) {
      try {
        for (var i = 0; i < app.documents.length; i++) {
          var doc = app.documents[i];
          if (documentKey(doc) !== String(opts.document)) continue;
          doc.XMPString = withData(doc.XMPString, String(opts.data));
          return ok({ written: true });
        }
        return ok({ written: false });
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
          for (var pi = 0, pageItemCount = layer.pageItems.length; pi < pageItemCount; pi++) {
            collectPathItems(layer.pageItems[pi], candidatePaths);
          }
        }

        // Reading points takes most of the time, so artboards whose key the panel
        // knows are only named. The key changes with every edit of a path.
        var known = (opts && opts.known) || {};
        var candidateBounds = [];
        var candidateKeys = [];
        for (var bi = 0; bi < candidatePaths.length; bi++) {
          var candidate = candidatePaths[bi];
          var bounds = candidate.geometricBounds;
          candidateBounds.push(bounds);
          candidateKeys.push(
            keyOf([bounds[0], bounds[1], bounds[2], bounds[3], candidate.pathPoints.length, candidate.length, candidate.area, candidate.closed ? 1 : 0, parseInt(fillOf(candidate).substr(1) || "0", 16)])
          );
        }
        var metricGuides = readMetricGuides(doc, "baseline");
        var artboardRects = [];
        for (var ri = 0, rectCount = doc.artboards.length; ri < rectCount; ri++) artboardRects.push(doc.artboards[ri].artboardRect);
        var owners = adoptParts(candidatePaths, ownersOf(candidateBounds, artboardRects, NEAR));
        var pathsByArtboard = {};
        for (var wi = 0; wi < owners.length; wi++) {
          if (owners[wi] < 0) continue;
          if (!pathsByArtboard[owners[wi]]) pathsByArtboard[owners[wi]] = [];
          pathsByArtboard[owners[wi]].push(wi);
        }

        // The baseline of each artboard
        var guideBounds = [];
        for (var gi = 0; gi < metricGuides.length; gi++) guideBounds.push(metricGuides[gi].bounds);
        var guideOwners = ownersOf(guideBounds, artboardRects, 1);
        var baselines = {};
        for (var go = 0; go < guideOwners.length; go++) {
          if (guideOwners[go] >= 0) baselines[guideOwners[go]] = metricGuides[go].y;
        }

        // Illustrator stands still meanwhile, so a large font is read in parts: the
        // artboards that are left are `pending`, and have to be asked for again
        var started = new Date().getTime();
        var budget = (opts && opts.budgetMs) || 1e9;
        var pending = 0;
        var results = [];
        for (var ai = 0, artboardCount = doc.artboards.length; ai < artboardCount; ai++) {
          var ab = doc.artboards[ai];
          var name = String(ab.name || "").replace(/^\s+|\s+$/g, "");
          if (!name || name.indexOf("Artboard ") === 0 || name.charAt(0) === "_") continue;

          var abRect = artboardRects[ai]; // [left, top, right, bottom]
          var abWidthPt = Math.abs(abRect[2] - abRect[0]);
          var abHeightPt = Math.abs(abRect[1] - abRect[3]);
          var unitsPerPoint = abHeightPt > 0 ? unitsPerEm / abHeightPt : 1;

          var originX = abRect[0];
          var originY =
            baselines[ai] !== undefined
              ? baselines[ai]
              : abRect[3] - descender / unitsPerPoint;

          var own = pathsByArtboard[ai] || [];
          var key = keyOf([abRect[0], abRect[1], abRect[2], abRect[3], originY, unitsPerEm]);
          for (var ci = 0; ci < own.length; ci++) key += candidateKeys[own[ci]];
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
          for (var oi = 0; oi < own.length; oi++) paths.push(pathItemToText(candidatePaths[own[oi]]));

          results.push({
            glyphName: name,
            key: key,
            advanceWidthPt: abWidthPt,
            drawing: {
              origin: [originX, originY],
              unitsPerPoint: unitsPerPoint,
              yDown: false,
              paths: new Written("[" + paths.join(",") + "]")
            }
          });
        }

        return ok({ artboards: results, pending: pending });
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

    // A font that is opened gets a document of its own, as files do
    newDocument: function (opts) {
      try {
        var doc = addFontDocument(String(opts.title || "Font"));
        return ok({ document: documentKey(doc) });
      } catch (e) {
        return fail(e);
      }
    },

    // Illustrator's own message windows
    showAlert: function (opts) {
      return withAlerts(function () {
        alert(String(opts.message), String(opts.title), Boolean(opts.isError));
        return ok({});
      });
    },

    askUser: function (opts) {
      return withAlerts(function () {
        return ok({ yes: Boolean(confirm(String(opts.title) + "\n\n" + String(opts.message), false, String(opts.title))) });
      });
    },

    prepareDocument: function (opts) {
      try {
        var doc;
        var createdDoc = false;
        if (app.documents.length === 0) {
          doc = addFontDocument(opts && opts.familyName ? String(opts.familyName) + " (Ductus)" : "Ductus Font");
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
        var doc = fontDocument();
        if (doc) doc.activate();
        if (!doc) {
          doc = app.documents.add(DocumentColorSpace.RGB, 1000, 1000);
          useMeasuresOf(doc);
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

        var added = addGlyphArtboard(doc, glyphName, metrics, advanceWidth, cellHeightPt);
        var abIndex = added.index;
        var abRect = added.rect;
        var baselineY = added.baselineY;
        var scale = cellHeightPt / upm;

        // A faint reference character, centered on the artboard and standing on the baseline
        var ghostChar = (opts && opts.glyphChar) ? String(opts.glyphChar) : "";
        var abCenterX = (abRect[0] + abRect[2]) / 2;
        if (ghostChar && ghostChar !== " ") {
          try {
            var ghostLayer = getOrCreateLayer(doc, "Ductus_Ghost");
            ghostLayer.locked = false;
            var tf = ghostLayer.textFrames.add();
            tf.contents = ghostChar;
            var ghostFont = referenceFont(ghostChar);
            if (ghostFont) tf.textRange.characterAttributes.textFont = ghostFont;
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

          var drawn = drawContours(drawLayer, contours, { x: originX, y: baselineY, scale: scale }, null);
          if (drawn) drawn.name = "Glyph_" + glyphName;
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
        var doc = fontDocument();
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
            for (var pi = 0, pageItemCount = layer.pageItems.length; pi < pageItemCount; pi++) {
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
        var doc = fontDocument();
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

        // The top-level items of each artboard, those drawn or dragged beside it too
        var itemsByAb = [];
        for (var k0 = 0; k0 < count; k0++) itemsByAb.push([]);

        var fitItems = [];
        var fitBounds = [];
        for (var li = 0; li < doc.layers.length; li++) {
          var layer = doc.layers[li];
          if (!isUserDrawLayer(layer)) continue;
          for (var pi = 0, pageItemCount = layer.pageItems.length; pi < pageItemCount; pi++) {
            var item = layer.pageItems[pi];
            fitItems.push(item);
            fitBounds.push(item.geometricBounds);
          }
        }
        var fitOwners = ownersOf(fitBounds, rects, 160);
        for (var fi = 0; fi < fitItems.length; fi++) {
          if (fitOwners[fi] >= 0) itemsByAb[fitOwners[fi]].push(fitItems[fi]);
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
            initialArtboardWidths[name] = oldWidth;
          }
          if (initialArtboardLefts[name] === undefined) {
            initialArtboardLefts[name] = oldRect[0];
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
            var edges = Math.round(minX * 100) + " " + Math.round(maxX * 100);
            if (fittedArtwork[name] === undefined || fittedArtwork[name] === edges) {
              fittedArtwork[name] = edges;
              continue;
            }
            fittedArtwork[name] = edges;
            // A sidebearing narrower than the padding is one that somebody chose.
            if (minX < baseLeft - 0.5) newLeft = Math.floor(minX - padPt);
            if (maxX > baseRight + 0.5) newRight = Math.ceil(maxX + padPt);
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
        var guideGrey = new RGBColor();
        guideGrey.red = 170; guideGrey.green = 170; guideGrey.blue = 170;
        baseLine.strokeColor = guideGrey;

        var black = new RGBColor();
        black.red = 18; black.green = 18; black.blue = 18;
        var bandGrey = new RGBColor();
        bandGrey.red = 90; bandGrey.green = 90; bandGrey.blue = 90;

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
          vLine.strokeColor = guideGrey;
          vLine.opacity = 35;

          // The kerning of the selected pair, as a band with its value
          if (k === selectedIndex) {
            var bandW = Math.max(Math.abs(activeKernValue) * scale, 10);
            var band = layer.pathItems.rectangle(abRect[1] - 30, gx - bandW / 2, bandW, boardH - 60);
            band.stroked = false;
            band.filled = true;
            band.fillColor = bandGrey;
            band.opacity = 24;

            var lbl = layer.textFrames.add();
            lbl.contents = String(activeKernValue);
            lbl.textRange.characterAttributes.size = 13;
            lbl.textRange.characterAttributes.fillColor = bandGrey;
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

        // Another font would show other letters, or empty boxes
        if (!matchedFont) return ok({ foundFont: false, fontName: null });

        var ab = doc.artboards[doc.artboards.getActiveArtboardIndex()];
        var r = ab.artboardRect;
        var layer = getOrCreateLayer(doc, "Ductus_LiveType");
        layer.locked = false;
        doc.activeLayer = layer;

        var tf = layer.textFrames.add();
        tf.contents = sampleText;
        tf.textRange.characterAttributes.size = 48;
        tf.textRange.characterAttributes.textFont = matchedFont;
        tf.position = [r[0] + 24, r[1] - 48];
        doc.selection = [tf];

        return ok({ foundFont: true, fontName: matchedFont.name });
      } catch (e) {
        return fail(e);
      }
    },

    deleteGlyphArtboard: function (opts) {
      try {
        var doc = fontDocument();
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
