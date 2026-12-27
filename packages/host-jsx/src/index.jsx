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
  /** Where the box of each glyph was when auto-fit first saw it: it widens for artwork and comes back to that. */
  var initialWidths = {};
  var initialLefts = {};
  var guidesSeen = null;
  var measuresInUse = null;
  var measuresByDocument = {};

  function useMeasuresOf(doc) {
    var key = "_" + documentKey(doc);
    var own = measuresByDocument[key];
    if (!own) own = measuresByDocument[key] = { fitted: {}, widths: {}, lefts: {}, last: null, canvas: null };
    fittedArtwork = own.fitted;
    initialWidths = own.widths;
    initialLefts = own.lefts;
    measuresInUse = own;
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
    if (error && (error.message === TOO_MANY || error.message === NO_ROOM)) return stringify({ ok: false, error: error.message });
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

  // The parts of a compound path have one fill, which only the first says for sure
  function painted(item) {
    var parent = item.parent;
    if (!parent || parent.typename !== "CompoundPathItem") return item;
    for (var i = 0; i < parent.pathItems.length; i++) if (parent.pathItems[i].pathPoints.length > 1) return parent.pathItems[i];
    return item;
  }

  // The fill of a path as "#rrggbb" for a color font, or "" for black, which is
  // the color of the text, and for patterns and gradients
  function fillOf(part) {
    var item = painted(part);
    if (!item.filled) return "";
    var rgb = rgbOf(item.fillColor);
    // Rich and plain black, in either color mode
    if (!rgb || (rgb[0] < 45 && rgb[1] < 45 && rgb[2] < 45)) return "";
    return "#" + hexByte(rgb[0]) + hexByte(rgb[1]) + hexByte(rgb[2]);
  }

  // Red, green and blue of a color, or null for one that is not plain
  function rgbOf(color) {
    var tint = 1;
    if (color && color.typename === "SpotColor") {
      tint = color.tint / 100;
      color = color.spot.color;
    }
    if (!color) return null;
    var rgb;
    if (color.typename === "RGBColor") rgb = [color.red, color.green, color.blue];
    else if (color.typename === "GrayColor") rgb = [255 - color.gray * 2.55, 255 - color.gray * 2.55, 255 - color.gray * 2.55];
    else if (color.typename === "CMYKColor") {
      var paper = 1 - color.black / 100;
      rgb = [255 * (1 - color.cyan / 100) * paper, 255 * (1 - color.magenta / 100) * paper, 255 * (1 - color.yellow / 100) * paper];
    } else return null;
    for (var i = 0; i < 3; i++) rgb[i] = 255 - (255 - rgb[i]) * tint;
    return rgb;
  }

  // Where the gradient of a path begins, ends, and goes across, in the document
  function gradientEnds(color) {
    var angle = (color.angle * Math.PI) / 180;
    var origin = color.origin;
    var m = color.matrix;
    var x = Math.cos(angle) * color.length;
    var y = Math.sin(angle) * color.length;
    function at(px, py) {
      return [m.mValueA * px + m.mValueC * py + m.mValueTX, m.mValueB * px + m.mValueD * py + m.mValueTY];
    }
    return [at(origin[0], origin[1]), at(origin[0] + x, origin[1] + y), at(origin[0] - y, origin[1] + x)];
  }

  // Illustrator's modes of the Transparency panel by the names that fonts and CSS have
  var BLEND_MODES = {
    MULTIPLY: "multiply", SCREEN: "screen", OVERLAY: "overlay", DARKEN: "darken", LIGHTEN: "lighten", COLORDODGE: "color-dodge", COLORBURN: "color-burn", HARDLIGHT: "hard-light",
    SOFTLIGHT: "soft-light", DIFFERENCE: "difference", EXCLUSION: "exclusion", HUE: "hue", SATURATIONBLEND: "saturation", COLORBLEND: "color", LUMINOSITY: "luminosity"
  };

  // A path, or the compound path that it is a part of
  function wholeOf(item) {
    var parent = item.parent;
    return parent && parent.typename === "CompoundPathItem" ? parent : item;
  }

  function blendOf(item) {
    var mode = String(wholeOf(item).blendingMode || "").toUpperCase();
    return BLEND_MODES[mode.substr(mode.lastIndexOf(".") + 1)] || "";
  }

  function setBlend(item, blend) {
    for (var name in BLEND_MODES) if (BLEND_MODES.hasOwnProperty(name) && BLEND_MODES[name] === blend) item.blendingMode = BlendModes[name];
  }

  // Illustrator has no gradient that goes around a point. A radial one with this
  // word in the note of its path (Attributes) is one in the font.
  var SWEEP = "sweep";

  // The gradient of a path as JSON, or "" when it has none that a font can hold
  function gradientOf(part) {
    var item = painted(part);
    if (!item.filled) return "";
    var color = item.fillColor;
    if (!color || color.typename !== "GradientColor") return "";
    try {
      var kind = String(color.gradient.type).toUpperCase();
      var isRadial = kind.indexOf("RADIAL") >= 0;
      if (!isRadial && kind.indexOf("LINEAR") < 0) return "";
      var found = [];
      var list = color.gradient.gradientStops;
      for (var i = 0; i < list.length; i++) {
        var rgb = rgbOf(list[i].color) || [0, 0, 0];
        found.push({ at: list[i].rampPoint / 100, middle: list[i].midPoint, color: [rgb[0], rgb[1], rgb[2], (list[i].opacity === undefined ? 100 : list[i].opacity) * 2.55] });
      }
      found.sort(function (a, b) {
        return a.at - b.at;
      });
      var stops = [];
      function put(offset, color) {
        var alpha = Math.round(color[3]);
        stops.push('{"offset":' + Math.round(offset * 1e4) / 1e4 + ',"color":"#' + hexByte(color[0]) + hexByte(color[1]) + hexByte(color[2]) + (alpha >= 255 ? "" : hexByte(alpha)) + '"}');
      }
      for (var s = 0; s < found.length; s++) {
        put(found[s].at, found[s].color);
        var next = found[s + 1];
        // Where the two colors are mixed evenly, if that is not halfway
        if (next && Math.abs(found[s].middle - 50) > 0.5) {
          var even = [];
          for (var c = 0; c < 4; c++) even.push((found[s].color[c] + next.color[c]) / 2);
          put(found[s].at + ((next.at - found[s].at) * found[s].middle) / 100, even);
        }
      }
      var ends = gradientEnds(color);
      var focus = "";
      var isSweep = isRadial && String(wholeOf(part).note || "").toLowerCase().indexOf(SWEEP) >= 0;
      if (isRadial && !isSweep && color.hiliteLength > 0 && color.length > 0) {
        var turn = ((color.hiliteAngle - color.angle) * Math.PI) / 180;
        var far = Math.min(0.98, color.hiliteLength / color.length);
        focus = ',"focus":[' + Math.cos(turn) * far + "," + Math.sin(turn) * far + "]";
      }
      return '{"type":"' + (isSweep ? "sweep" : (isRadial ? "radial" : "linear")) + '","stops":[' + stops.join(",") + '],"start":[' + ends[0].join(",") + '],"end":[' + ends[1].join(",") + '],"side":[' + ends[2].join(",") + "]" + focus + "}";
    } catch (_unknown) {
      return "";
    }
  }

  function numberOf(text) {
    var number = 7;
    for (var i = 0; i < text.length; i++) number = (number * 31 + text.charCodeAt(i)) % 2147483647;
    return text === "" ? 0 : number;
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
    var gradient = gradientOf(item);
    var fill = gradient ? "" : fillOf(item);
    var blend = blendOf(item);
    return '{"closed":' + (item.closed ? "true" : "false") + (fill ? ',"fill":"' + fill + '"' : "") + (gradient ? ',"gradient":' + gradient : "") + (blend ? ',"blend":"' + blend + '"' : "") + ',"points":[' + values.join(",") + "]}";
  }

  function rectsIntersect(a, b) {
    // Illustrator bounds: [left, top, right, bottom] where top > bottom
    return !(a[2] < b[0] || a[0] > b[2] || a[3] > b[1] || a[1] < b[3]);
  }

  // An artboard shows a whole glyph, with whatever stands out of its metrics: the
  // tail of a comma, an accent on a capital, a mark that has no width. So its size
  // is not that of the glyph. What the glyph measures is on its baseline guide,
  // which reaches from edge to edge of the artboard: how high an em is, how far
  // the origin is from the left edge, and how wide the glyph is, all in points, as
  // "em=180;x=12;w=45". A guide without x and w has the artboard as the box of the
  // glyph, and one without em, from before, an artboard that is one em high.
  var METRIC_GUIDES = { baseline: true, xheight: true, capheight: true, ascender: true, descender: true, origin: true, advance: true };
  /** Between artwork that stands out and the edge of the artboard. */
  var MARGIN = 6;
  /** Illustrator has no narrower artboards. */
  var NARROWEST = 8;

  // The guides, as they were read first in this call: the user may undo or move
  // things between two calls. `layGuides` keeps the list up to date.
  function metricGuides(doc) {
    if (guidesSeen && guidesSeen.doc === doc) return guidesSeen.list;
    var layer = findLayerByName(doc, "Ductus_Metrics");
    // Documents from elsewhere may have guides on other layers
    var isOwnLayer = Boolean(layer && layer.pathItems && layer.pathItems.length > 0);
    var source = isOwnLayer ? layer.pathItems : doc.pathItems || [];
    var list = [];
    for (var i = 0, count = source.length; i < count; i++) {
      var item = source[i];
      var name = String(item.name || "").toLowerCase();
      if (!METRIC_GUIDES[name] || (!isOwnLayer && !item.guides)) continue;
      var guide = { item: item, name: name };
      if (name === "baseline") {
        measureGuide(guide);
        var note = String(item.note || "");
        var em = /em=([\d.]+)/.exec(note);
        var box = /x=(-?[\d.]+);w=([\d.]+)/.exec(note);
        if (em) guide.em = Number(em[1]);
        if (box) guide.box = { x: Number(box[1]), w: Number(box[2]) };
      }
      list.push(guide);
    }
    guidesSeen = { doc: doc, list: list, byBoard: null };
    return list;
  }

  /** Reading bounds is slow, and most calls need those of the baselines only. */
  function measureGuide(guide) {
    if (!guide.bounds) {
      guide.bounds = guide.item.geometricBounds;
      guide.y = guide.bounds[1];
    }
    return guide.bounds;
  }

  function forgetGuides() {
    guidesSeen = null;
  }

  function baselineOn(rect, guides) {
    for (var i = 0; i < guides.length; i++) {
      if (guides[i].name === "baseline" && rectsIntersect(guides[i].bounds, rect)) return guides[i];
    }
    return null;
  }

  // Where the glyph is on its artboard: its origin, its width, and how many points
  // a unit has. An edge that the user moved takes its side of the glyph along.
  function frameOn(rect, guide, unitsPerEm, descender) {
    var em = guide && guide.em ? guide.em : Math.abs(rect[1] - rect[3]);
    var scale = em / (unitsPerEm || 1000);
    var x = rect[0];
    var width = Math.abs(rect[2] - rect[0]);
    if (guide && guide.box) {
      x = rect[0] + guide.box.x;
      width = Math.max(0, guide.bounds[0] + guide.box.x + guide.box.w + rect[2] - guide.bounds[2] - x);
    }
    return {
      x: x,
      y: guide ? guide.y : rect[3] - (descender === undefined ? -200 : descender) * scale,
      width: width,
      scale: scale,
      em: em,
      isBoxed: Boolean(guide && guide.box)
    };
  }

  function glyphFrame(doc, rect, unitsPerEm, descender) {
    return frameOn(rect, baselineOn(rect, metricGuides(doc)), unitsPerEm, descender);
  }

  /** The frames of all artboards, in their order. */
  function allFrames(doc, rects, unitsPerEm, descender) {
    var guides = metricGuides(doc);
    var lines = [];
    var bounds = [];
    for (var i = 0; i < guides.length; i++) {
      if (guides[i].name !== "baseline") continue;
      lines.push(guides[i]);
      bounds.push(guides[i].bounds);
    }
    var owners = ownersOf(bounds, rects, 1);
    var byBoard = {};
    for (var g = 0; g < owners.length; g++) if (owners[g] >= 0) byBoard[owners[g]] = lines[g];
    var frames = [];
    for (var r = 0; r < rects.length; r++) frames.push(frameOn(rects[r], byBoard[r], unitsPerEm, descender));
    return frames;
  }

  /** `rect`, larger where the box of the glyph or its artwork stands out. `art` may be null. */
  function rectAround(rect, frame, art) {
    var left = frame.x;
    var right = frame.x + frame.width;
    var top = rect[1];
    var bottom = rect[3];
    if (art) {
      if (art[0] < left - 0.01) left = art[0] - MARGIN;
      if (art[2] > right + 0.01) right = art[2] + MARGIN;
      if (art[1] > top - 1) top = art[1] + MARGIN;
      if (art[3] < bottom + 1) bottom = art[3] - MARGIN;
    }
    if (right - left < NARROWEST) right = left + NARROWEST;
    return [left, top, right, bottom];
  }

  function isSameRect(a, b) {
    for (var i = 0; i < 4; i++) if (Math.abs(a[i] - b[i]) > 0.01) return false;
    return true;
  }

  /** Metric heights as points above the baseline. */
  function guideHeights(metrics, scale) {
    return {
      descender: (metrics.descender || -200) * scale,
      baseline: 0,
      xHeight: (metrics.xHeight || 520) * scale,
      capHeight: (metrics.capHeight || 720) * scale,
      ascender: (metrics.ascender || 800) * scale
    };
  }

  function placeGuide(layer, own, known, name, x0, y0, x1, y1) {
    var guide = known;
    if (!guide) {
      guide = { item: layer.pathItems.add(), name: name.toLowerCase() };
      guide.item.name = name;
      own.push(guide);
      if (guidesSeen) guidesSeen.list.push(guide);
    }
    guide.item.setEntirePath([[x0, y0], [x1, y1]]);
    guide.item.guides = true;
    guide.bounds = [x0, y1 > y0 ? y1 : y0, x1, y1 > y0 ? y0 : y1];
    guide.y = guide.bounds[1];
    return guide;
  }

  function dropGuide(own, guide) {
    guide.item.remove();
    var lists = guidesSeen ? [own, guidesSeen.list] : [own];
    for (var l = 0; l < lists.length; l++) {
      for (var i = lists[l].length - 1; i >= 0; i--) if (lists[l][i] === guide) lists[l].splice(i, 1);
    }
  }

  // Puts the guides of an artboard in place, which are `own`; those that are
  // missing are added. `heights` is left out when the metrics stay.
  // Earlier versions laid all guides of a glyph on its baseline
  function areStacked(byBoard) {
    for (var i in byBoard) {
      if (!byBoard.hasOwnProperty(i)) continue;
      var ys = {};
      for (var k = 0; k < byBoard[i].length; k++) {
        measureGuide(byBoard[i][k]);
        ys[byBoard[i][k].name] = byBoard[i][k].y;
      }
      if (ys.baseline !== undefined && ys.xheight !== undefined) return Math.abs(ys.baseline - ys.xheight) < 0.01;
    }
    return false;
  }

  function layGuides(layer, own, rect, frame, heights) {
    var byName = {};
    for (var i = 0; i < own.length; i++) byName[own[i].name] = own[i];
    var right = frame.x + frame.width;
    var isBoxed = Math.abs(frame.x - rect[0]) > 0.05 || Math.abs(right - rect[2]) > 0.05;
    var names = ["descender", "baseline", "xHeight", "capHeight", "ascender"];
    for (var n = 0; n < names.length; n++) {
      var known = byName[names[n].toLowerCase()];
      // Without its baseline guide the artboard would not say where the glyph is
      if (!known && !heights && names[n] !== "baseline") continue;
      var y = heights ? frame.y + heights[names[n]] : (names[n] === "baseline" ? frame.y : measureGuide(known) && known.y);
      var guide = placeGuide(layer, own, known, names[n], rect[0], y, rect[2], y);
      if (names[n] === "baseline") {
        guide.em = frame.em;
        guide.box = isBoxed ? { x: Math.round((frame.x - rect[0]) * 1000) / 1000, w: Math.round(frame.width * 1000) / 1000 } : undefined;
        guide.item.note = "em=" + frame.em + (guide.box ? ";x=" + guide.box.x + ";w=" + guide.box.w : "");
      }
    }
    // The sides of the glyph, where they are not those of the artboard
    var sides = { origin: frame.x, advance: right };
    for (var side in sides) {
      if (!sides.hasOwnProperty(side)) continue;
      var line = byName[side];
      if (isBoxed) placeGuide(layer, own, line, side, sides[side], rect[1], sides[side], rect[3]);
      else if (line) dropGuide(own, line);
    }
  }

  /** The guides of each artboard, by its index. */
  function guidesByBoard(doc, rects) {
    var guides = metricGuides(doc);
    if (guidesSeen.byBoard) return guidesSeen.byBoard;
    var bounds = [];
    for (var i = 0; i < guides.length; i++) bounds.push(measureGuide(guides[i]));
    var owners = ownersOf(bounds, rects, 1);
    var byBoard = (guidesSeen.byBoard = {});
    for (var g = 0; g < owners.length; g++) {
      if (owners[g] < 0) continue;
      if (!byBoard[owners[g]]) byBoard[owners[g]] = [];
      byBoard[owners[g]].push(guides[g]);
    }
    return byBoard;
  }

  function withGuideLayer(doc, action) {
    var layer = getOrCreateLayer(doc, "Ductus_Metrics");
    var wasLocked = layer.locked;
    layer.locked = false;
    try {
      return action(layer);
    } finally {
      layer.locked = wasLocked;
    }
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
    var name = String(doc.name);
    // The number is in the metadata, which for a large font are megabytes. As long
    // as nothing else has changed about the document it is the same one
    var state = app.documents.length + "|" + (doc.artboards ? doc.artboards.length : 0);
    var known = largeKeys["_" + name];
    if (known && known.state === state) return known.key;
    var xmp = String(doc.XMPString || "");
    var id = /xmpMM:DocumentID(?:="([^"]*)"|>([^<]*)<)/.exec(xmp.length > LONG_XMP ? xmp.substr(0, LONG_XMP) : xmp) || /xmpMM:DocumentID(?:="([^"]*)"|>([^<]*)<)/.exec(xmp);
    var key = name + (id ? "#" + (id[1] || id[2]) : "");
    if (xmp.length > LONG_XMP) largeKeys["_" + name] = { state: state, key: key };
    else delete largeKeys["_" + name];
    return key;
  }
  var LONG_XMP = 100000;
  var largeKeys = {};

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

  function placePoint(point, node, frame) {
    point.anchor = [frame.x + node.x * frame.scale, frame.y + node.y * frame.scale];
    point.leftDirection = [frame.x + node.inX * frame.scale, frame.y + node.inY * frame.scale];
    point.rightDirection = [frame.x + node.outX * frame.scale, frame.y + node.outY * frame.scale];
    point.pointType = node.smooth ? PointType.SMOOTH : PointType.CORNER;
  }

  function addFontDocument(title) {
    var preset = new DocumentPreset();
    preset.title = title;
    preset.width = 119;
    preset.height = 180;
    preset.colorMode = DocumentColorSpace.RGB;
    preset.units = RulerUnits.Points;
    try {
      preset.scaleFactor = 1;
    } catch (_sf) {}
    largeKeys = {};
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

  // Illustrator's canvas is a square of 16383 points. Artboards keep a little away
  // from its edge, and new rows end earlier, so that letters can become wider
  // without leaving their row.
  var CANVAS = 16383;
  var EDGE = 24;
  var GAP_X = 24;
  var GAP_Y = 36;
  /** Of an em, at the end of a row. */
  var ROW_SLACK = 0.5;
  /** Illustrator has no more in a document, since 2018. */
  var MOST_ARTBOARDS = 1000;
  var TOO_MANY = "This document has " + MOST_ARTBOARDS + " artboards, the most that Illustrator allows. Delete some, or open the font in a new document";
  var NO_ROOM = "There is no room for another artboard on the canvas of this document";

  // How far to the right and down artboards can go. Where the canvas lies depends
  // on where the first artboard of the document was made, and no property tells;
  // an artboard outside of it is refused, so one is tried at several places and
  // taken away again. Once for each document.
  function canvasOf(doc, rects) {
    if (measuresInUse.canvas) return measuresInUse.canvas;
    var box = unionOf(rects);
    // No further than this, wherever it lies
    var canvas = { left: box[2] - CANVAS, top: box[3] + CANVAS, right: box[0] + CANVAS, bottom: box[1] - CANVAS };
    var probe = null;
    function isInside(rect) {
      try {
        probe.artboardRect = rect;
        return isSameRect(probe.artboardRect, rect);
      } catch (_outside) {
        return false;
      }
    }
    // The last whole point between one that is inside and one that may not be
    function edgeBetween(inside, outside, rectAt) {
      if (isInside(rectAt(outside))) return outside;
      while (Math.abs(outside - inside) > 1) {
        var middle = Math.round((inside + outside) / 2);
        if (isInside(rectAt(middle))) inside = middle;
        else outside = middle;
      }
      return inside;
    }
    var active = doc.artboards.getActiveArtboardIndex();
    try {
      probe = doc.artboards.add([box[0], box[1], box[0] + 10, box[1] - 10]);
      canvas.right = edgeBetween(Math.floor(box[2]), Math.ceil(canvas.right), function (x) { return [x - 10, box[1], x, box[1] - 10]; });
      canvas.bottom = edgeBetween(Math.ceil(box[3]), Math.floor(canvas.bottom), function (y) { return [box[0], y + 10, box[0] + 10, y]; });
      canvas.left = canvas.right - CANVAS;
      canvas.top = canvas.bottom + CANVAS;
    } catch (_full) {
      // A document that takes no artboard needs no canvas either
    }
    if (probe) {
      probe.remove();
      doc.artboards.setActiveArtboardIndex(active);
    }
    measuresInUse.canvas = canvas;
    return canvas;
  }

  /** The first of `rects` that would be closer to `rect` than artboards may be, or null. */
  function neighborIn(rect, rects, skipped) {
    for (var i = 0; i < rects.length; i++) {
      var own = rects[i];
      if (i === skipped || !own) continue;
      // Most stand in the rows above, so that is asked first
      if (own[3] < rect[1] + 0.5 && own[1] > rect[3] - 0.5 && own[0] < rect[2] + GAP_X - 0.5 && own[2] > rect[0] - GAP_X + 0.5) return own;
    }
    return null;
  }

  // Where on a baseline an artboard finds room from `x` on: past those that stand
  // there already. Null when that is beyond `right`.
  function roomInRow(x, baseline, size, right, rects, skipped) {
    while (x + size.width <= right) {
      var other = neighborIn([x, baseline + size.above, x + size.width, baseline - size.below], rects, skipped);
      if (!other) return x;
      x = other[2] + GAP_X;
    }
    return null;
  }

  // The place of a new artboard, `size` being its width and its height above and
  // below the baseline: after `last` up to the right edge of the canvas, then
  // from the left on the row below, and so on. Below the last row the canvas may
  // end, and then any room is taken that is left, from the top. Null for none.
  function placeFor(size, last, rects, canvas, slack, skipped) {
    var right = canvas.right - EDGE;
    var rowRight = right - slack;
    var x = roomInRow(last.rect[2] + GAP_X, last.y, size, rowRight, rects, skipped);
    if (x !== null) return { x: x, y: last.y, isNewRow: false };
    var rowLeft = rects[0] ? rects[0][0] : last.rect[0];
    // One that is wider than a row goes to its edge
    var limit = Math.max(rowRight, Math.min(right, rowLeft + size.width));
    var baseline = last.rowBottom - GAP_Y - size.above;
    while (baseline - size.below >= canvas.bottom + EDGE) {
      x = roomInRow(rowLeft, baseline, size, limit, rects, skipped);
      if (x !== null) return { x: x, y: baseline, isNewRow: true };
      baseline -= GAP_Y + size.above + size.below;
    }
    var tops = [canvas.top - EDGE];
    for (var i = 0; i < rects.length; i++) if (rects[i] && i !== skipped) tops.push(rects[i][3] - GAP_Y);
    tops.sort(function (a, b) {
      return b - a;
    });
    for (var t = 0; t < tops.length; t++) {
      if (t > 0 && Math.abs(tops[t] - tops[t - 1]) < 1) continue;
      baseline = tops[t] - size.above;
      if (baseline - size.below < canvas.bottom + EDGE) break;
      x = roomInRow(canvas.left + EDGE, baseline, size, right, rects, skipped);
      if (x !== null) return { x: x, y: baseline, isNewRow: true };
    }
    return null;
  }

  /** The bottom of the row that `rect` stands in. */
  function rowBottomOf(rect, rects) {
    var bottom = rect[3];
    for (var i = 0; i < rects.length; i++) if (rects[i] && rects[i][3] < rect[1] && rects[i][1] > rect[3]) bottom = Math.min(bottom, rects[i][3]);
    return bottom;
  }

  // The last artboard, its row, and all rectangles. They are read once, and again
  // only when somebody else has added, moved or deleted one.
  function lastBoard(doc, fallbackBelow) {
    var known = measuresInUse.last;
    var count = doc.artboards.length;
    var rect = doc.artboards[count - 1].artboardRect;
    if (known && known.count === count && isSameRect(known.rect, rect)) return known;
    var rects = boardRects(doc);
    var line = baselineOn(rect, metricGuides(doc));
    known = { count: count, rect: rects[count - 1], y: line ? line.y : rect[3] + fallbackBelow, rowBottom: rowBottomOf(rect, rects), rects: rects };
    measuresInUse.last = known;
    return known;
  }

  // A new artboard for a glyph after the last one, with its metric guides. Rows
  // start at the top left of the canvas and go on to its right edge. `room` says
  // what the artwork needs, in units: above and below the baseline for the whole
  // font, and from the origin to the left and right for this glyph.
  function addGlyphArtboard(doc, glyphName, metrics, advanceWidth, em, room) {
    var upm = metrics.unitsPerEm || 1000;
    var descender = metrics.descender || -200;
    // Accents on capitals stand about a quarter of an em above them
    var highest = Math.max(metrics.ascender || 800, (metrics.capHeight || 720) + upm * 0.25, room ? Math.max(room.above, room.top) : 0);
    var lowest = Math.max(-descender, room ? Math.max(room.below, room.bottom) : 0);
    // A sign as long as a line would not fit on the canvas: it gets a smaller em
    var widest = Math.max(advanceWidth, room ? room.right : 0) - Math.min(0, room ? room.left : 0);
    var most = CANVAS - 500;
    em = Math.min(em, (most * upm) / Math.max(1, widest), (most * upm) / Math.max(1, highest + lowest));
    var scale = em / upm;
    var above = highest * scale;
    var below = lowest * scale;
    var width = Math.max(0, advanceWidth) * scale;
    // Relative to the origin of the glyph
    var left = room && room.left < 0 ? room.left * scale - MARGIN : 0;
    var right = room && room.right * scale > width + 0.01 ? room.right * scale + MARGIN : width;
    if (right - left < NARROWEST) right = left + NARROWEST;

    var ab;
    var rect;
    var index = 0;
    var known;
    if (doc.artboards.length === 1 && doc.artboards[0].name === "Artboard 1" && doc.pageItems.length === 0) {
      ab = doc.artboards[0];
      // How far out the canvas goes depends on the document, so try from the corner inwards
      var corners = [-7950, -7800, -7400, -6800, -5600, -3600, 0];
      for (var c = 0; c < corners.length; c++) {
        rect = [corners[c], -corners[c], corners[c] + right - left, -corners[c] - above - below];
        try {
          ab.artboardRect = rect;
          break;
        } catch (_boundsErr) {}
      }
      rect = ab.artboardRect;
      known = { rowBottom: rect[3], rects: [] };
    } else {
      if (doc.artboards.length >= MOST_ARTBOARDS) throw new Error(TOO_MANY);
      known = lastBoard(doc, -descender * scale);
      var size = { width: right - left, above: above, below: below };
      var place = placeFor(size, known, known.rects, canvasOf(doc, known.rects), ROW_SLACK * em);
      if (!place) throw new Error(NO_ROOM);
      try {
        ab = doc.artboards.add([place.x, place.y + above, place.x + right - left, place.y - below]);
      } catch (_refused) {
        throw new Error(NO_ROOM);
      }
      index = doc.artboards.length - 1;
      if (place.isNewRow) known.rowBottom = place.y - below;
    }
    ab.name = glyphName;
    rect = ab.artboardRect;
    var frame = { x: rect[0] - left, y: rect[1] - above, width: width, scale: scale, em: em };
    known.rects.push([rect[0], rect[1], rect[2], rect[3]]);
    measuresInUse.last = { count: doc.artboards.length, rect: rect, y: frame.y, rowBottom: Math.min(known.rowBottom, rect[3]), rects: known.rects };
    initialWidths[glyphName] = frame.width;
    initialLefts[glyphName] = frame.x;
    fittedArtwork[glyphName] = "";
    doc.artboards.setActiveArtboardIndex(index);
    withGuideLayer(doc, function (layer) {
      layGuides(layer, [], rect, frame, guideHeights(metrics, scale));
    });
    forgetGuides();
    return { index: index, rect: rect, frame: frame };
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

  function paintOf(contour) {
    return (contour.blend || "") + (contour.gradient ? stringify(contour.gradient) : contour.fill || "");
  }

  // The colors of a gradient from `from` on, over `length` of its line
  function stopsWithin(stops, from, length) {
    var sorted = stops.slice(0).sort(function (a, b) {
      return a.offset - b.offset;
    });
    function channels(color) {
      return [parseInt(color.substr(1, 2), 16), parseInt(color.substr(3, 2), 16), parseInt(color.substr(5, 2), 16), color.length > 7 ? parseInt(color.substr(7, 2), 16) : 255];
    }
    function colorAt(offset) {
      if (offset <= sorted[0].offset) return channels(sorted[0].color);
      for (var i = 1; i < sorted.length; i++) {
        if (offset > sorted[i].offset) continue;
        var a = channels(sorted[i - 1].color);
        var b = channels(sorted[i].color);
        var share = (offset - sorted[i - 1].offset) / Math.max(1e-6, sorted[i].offset - sorted[i - 1].offset);
        var mixed = [];
        for (var c = 0; c < 4; c++) mixed.push(a[c] + (b[c] - a[c]) * share);
        return mixed;
      }
      return channels(sorted[sorted.length - 1].color);
    }
    var found = [{ at: 0, color: colorAt(from) }];
    for (var s = 0; s < sorted.length; s++) {
      var at = (sorted[s].offset - from) / length;
      if (at > 0.001 && at < 0.999) found.push({ at: at, color: channels(sorted[s].color) });
    }
    found.push({ at: 1, color: colorAt(from + length) });
    // Illustrator adds the ends itself, so ends that say nothing new are left to it
    return found;
  }

  // A gradient of the document with these colors, made once
  function gradientSwatch(doc, isRadial, stops) {
    var name = "Ductus Gradient " + (isRadial ? "R" : "L") + numberOf(stringify(stops));
    for (var i = 0; i < doc.gradients.length; i++) if (doc.gradients[i].name === name) return doc.gradients[i];
    var gradient = doc.gradients.add();
    gradient.name = name;
    gradient.type = isRadial ? GradientType.RADIAL : GradientType.LINEAR;
    // All stops first: a new one takes the color of the first away again
    while (gradient.gradientStops.length < stops.length) gradient.gradientStops.add();
    for (var r = 0; r < stops.length; r++) gradient.gradientStops[r].rampPoint = stops[r].at * 100;
    for (var s = 0; s < stops.length; s++) {
      var stop = gradient.gradientStops[s];
      var color = new RGBColor();
      color.red = stops[s].color[0];
      color.green = stops[s].color[1];
      color.blue = stops[s].color[2];
      stop.color = color;
      stop.opacity = Math.min(100, stops[s].color[3] / 2.55);
      stop.midPoint = 50;
    }
    return gradient;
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

  function hasSamePoints(paths, contours) {
    if (paths.length !== contours.length) return false;
    for (var i = 0; i < paths.length; i++) {
      if (paths[i].pathPoints.length !== contours[i].nodes.length) return false;
    }
    return true;
  }

  function isInPlace(paths, contours, frame) {
    function isNear(point, x, y) {
      return Math.abs(point[0] - frame.x - x * frame.scale) < 0.01 && Math.abs(point[1] - frame.y - y * frame.scale) < 0.01;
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

  // Puts the outline of a glyph on its artboard. Paths whose points only moved
  // keep their appearance; else they are drawn again as one compound path.
  function replaceOutline(doc, glyph, opts, always, survey) {
    var rect = surveyedRect(survey, String(glyph.glyphName));
    if (!rect) return null;
    var frame = glyphFrame(doc, rect, opts.unitsPerEm, opts.descender);
    var paths = drawnPathsOn(rect, survey);
    var contours = glyph.contours || [];
    if (!always && hasSamePoints(paths, contours) && isInPlace(paths, contours, frame)) return paths;
    var hasGradient = false;
    for (var g = 0; g < paths.length; g++) if (gradientOf(paths[g])) hasGradient = true;
    // A gradient is fitted again when points move, and has to be drawn with them
    if (!always && !hasGradient && hasSamePoints(paths, contours)) {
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

  // Where the data is in the metadata, as [from, to], or null. Illustrator writes
  // it as an element or as an attribute. That of a large font is megabytes, on
  // which regular expressions take ExtendScript long.
  function dataPlace(xmp) {
    var marks = [["<ductus:font>", "<"], ['ductus:font="', '"']];
    for (var i = 0; i < marks.length; i++) {
      var from = xmp.indexOf(marks[i][0]);
      if (from < 0) continue;
      from += marks[i][0].length;
      var to = xmp.indexOf(marks[i][1], from);
      if (to >= 0) return [from, to];
    }
    return null;
  }

  function readData(xmp) {
    var place = dataPlace(xmp);
    return place ? xmp.substring(place[0], place[1]) : "";
  }

  function withData(xmp, data) {
    // What is there is taken out by its place, and the rest of its element or attribute after it
    for (var place = dataPlace(xmp); place; place = dataPlace(xmp)) {
      var before = xmp.substring(0, place[0]);
      var after = xmp.substring(place[1]);
      if (after.charAt(0) === '"') {
        xmp = before.replace(/\sductus:font="$/, "") + after.substring(1);
        continue;
      }
      before = before.substring(0, before.length - "<ductus:font>".length);
      after = after.substring("</ductus:font>".length);
      var open = before.lastIndexOf("<rdf:Description");
      var close = after.indexOf("</rdf:Description>");
      var isAlone = open >= 0 && close >= 0 && /^<rdf:Description[^>]*>\s*$/.test(before.substring(open)) && /^\s*$/.test(after.substring(0, close));
      xmp = isAlone ? before.substring(0, open) + after.substring(close + "</rdf:Description>".length) : before + after;
    }
    var at = xmp.lastIndexOf("</rdf:RDF>");
    if (at < 0) return xmp;
    var entry = '<rdf:Description rdf:about="" xmlns:ductus="' + DATA_NAMESPACE + '"><ductus:font>' + data + "</ductus:font></rdf:Description>";
    return xmp.substring(0, at) + entry + xmp.substring(at);
  }

  // The data of a large font comes and goes in pieces, none of which Illustrator
  // has to swallow whole as a script. Parts have a semicolon between them; the
  // first says whose they are.
  var PARTS = "zp:";
  var PIECE = 1e6;
  var stagedParts = null;
  var dataBeingRead = null;

  function documentWith(key) {
    for (var i = 0; i < app.documents.length; i++) if (documentKey(app.documents[i]) === key) return app.documents[i];
    return null;
  }

  /** Data has no characters that JSON writes in another way. */
  function writtenData(data) {
    return data.indexOf('"') < 0 && data.indexOf("\\") < 0 ? new Written('"' + data + '"') : data;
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
    return Boolean(layer && layer.visible && !layer.locked) && !isOurLayer(layer);
  }

  // Hidden layers have the letters of the other masters
  function isHiddenLayer(layer) {
    return !layer.visible && !layer.locked && !isOurLayer(layer);
  }

  function isOurLayer(layer) {
    var n = layer.name;
    return !(
      n !== "Ductus_Metrics" &&
      n !== "Ductus_Ghost" &&
      n !== "Ductus_Behind" &&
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
  // Gives an artboard another rectangle or its glyph another box, guides included.
  // `rects` are those of all artboards, and are kept up to date.
  function setArtboard(doc, index, rect, frame, rects) {
    var old = rects[index];
    var before = frameOn(old, baselineOn(old, metricGuides(doc)), 1000, -200);
    var isResized = !isSameRect(rect, old);
    if (!isResized && Math.abs(before.x - frame.x) < 0.01 && Math.abs(before.width - frame.width) < 0.01) return false;
    var boards = guidesByBoard(doc, rects);
    var own = boards[index] || (boards[index] = []);
    if (isResized) doc.artboards[index].artboardRect = rect;
    rects[index] = rect;
    withGuideLayer(doc, function (layer) {
      layGuides(layer, own, rect, frame);
    });
    return true;
  }

  // Moves artboards apart where they overlap or come too close, with everything on
  // them: to the right within a row, and whole rows down. Wider gaps stay. What
  // would leave the canvas on the right goes where a new artboard would.
  function reflowArtboards(doc, gapX) {
    var rects = boardRects(doc);
    var count = rects.length;
    if (count < 2) return false;
    var frames = allFrames(doc, rects, 1000, -200);

    // A row is what stands on one baseline
    var rows = [];
    for (var b = 0; b < count; b++) {
      var row = null;
      for (var r = 0; !row && r < rows.length; r++) if (Math.abs(rows[r].y - frames[b].y) <= 10) row = rows[r];
      if (!row) rows.push((row = { y: frames[b].y, top: -1e9, bottom: 1e9, boards: [] }));
      row.boards.push(b);
      row.top = Math.max(row.top, rects[b][1]);
      row.bottom = Math.min(row.bottom, rects[b][3]);
    }
    rows.sort(function (a, b) {
      return b.y - a.y;
    });

    var dx = [];
    var dy = [];
    var isMoved = false;
    var floor = null;
    for (var w = 0; w < rows.length; w++) {
      var down = floor !== null && rows[w].top > floor - 20 ? Math.round(floor - 24 - rows[w].top) : 0;
      floor = rows[w].bottom + down;
      var boards = rows[w].boards;
      boards.sort(function (a, b) {
        return rects[a][0] - rects[b][0];
      });
      var edge = null;
      for (var k = 0; k < boards.length; k++) {
        var board = boards[k];
        var push = edge !== null && edge + gapX - rects[board][0] > 1 ? Math.round(edge + gapX - rects[board][0]) : 0;
        dx[board] = push;
        dy[board] = down;
        if (push !== 0 || down !== 0) isMoved = true;
        edge = rects[board][2] + push;
      }
    }
    if (!isMoved) return false;

    var canvas = canvasOf(doc, rects);
    var moved = [];
    var homeless = [];
    for (var v = 0; v < count; v++) {
      var to = [rects[v][0] + dx[v], rects[v][1] + dy[v], rects[v][2] + dx[v], rects[v][3] + dy[v]];
      // One that stood out there already stays
      var isOut = dx[v] > 0 && to[2] > canvas.right - EDGE && rects[v][2] <= canvas.right - EDGE;
      moved.push(isOut ? null : to);
      if (isOut) homeless.push(v);
    }
    for (var e = 0; e < homeless.length; e++) {
      var out = homeless[e];
      var end = lowestIn(moved, frames, dy);
      var need = { width: rects[out][2] - rects[out][0], above: rects[out][1] - frames[out].y, below: frames[out].y - rects[out][3] };
      var home = end && placeFor(need, end, moved, canvas, 0, out);
      dx[out] = home ? home.x - rects[out][0] : 0;
      dy[out] = home ? home.y - frames[out].y : 0;
      moved[out] = [rects[out][0] + dx[out], rects[out][1] + dy[out], rects[out][2] + dx[out], rects[out][3] + dy[out]];
      frames[out] = { y: frames[out].y };
    }

    // Who belongs where, before anything moves
    var drawn = drawnItems(doc);
    var things = [{ items: drawn.items, owners: ownersOf(drawn.bounds, rects, 160) }];
    // What is hidden cannot be moved, so it is shown meanwhile
    var hidden = [];
    for (var hl = 0; hl < doc.layers.length; hl++) if (isHiddenLayer(doc.layers[hl])) hidden.push(doc.layers[hl]);
    var others = itemsOn(doc, isHiddenLayer);
    if (others.items.length > 0) things.push({ items: others.items, owners: ownersOf(others.bounds, rects, 160) });
    for (var hs = 0; hs < hidden.length; hs++) hidden[hs].visible = true;
    var guides = metricGuides(doc);
    var guideItems = [];
    var guideBounds = [];
    for (var g = 0; g < guides.length; g++) {
      guideItems.push(guides[g].item);
      guideBounds.push(measureGuide(guides[g]));
    }
    things.push({ items: guideItems, owners: ownersOf(guideBounds, rects, 1), layer: findLayerByName(doc, "Ductus_Metrics") });
    var own = ["Ductus_Ghost", "Ductus_Behind"];
    for (var o = 0; o < own.length; o++) {
      var ghosts = findLayerByName(doc, own[o]);
      if (!ghosts) continue;
      var ghostItems = [];
      var ghostBounds = [];
      for (var h = 0; h < ghosts.pageItems.length; h++) {
        ghostItems.push(ghosts.pageItems[h]);
        ghostBounds.push(ghosts.pageItems[h].geometricBounds);
      }
      things.push({ items: ghostItems, owners: ownersOf(ghostBounds, rects, 40), layer: ghosts });
    }

    for (var m = 0; m < count; m++) {
      if (dx[m] === 0 && dy[m] === 0) continue;
      var old = rects[m];
      try {
        doc.artboards[m].artboardRect = [old[0] + dx[m], old[1] + dy[m], old[2] + dx[m], old[3] + dy[m]];
        var name = boardName(doc.artboards[m]);
        if (initialLefts[name] !== undefined) initialLefts[name] += dx[m];
        // The artwork moves, it does not change
        delete fittedArtwork[name];
      } catch (_canvasErr) {
        // Past the end of the canvas: it stays, and so does what is on it
        dx[m] = 0;
        dy[m] = 0;
      }
    }
    for (var t = 0; t < things.length; t++) {
      var wasLocked = things[t].layer ? things[t].layer.locked : false;
      if (things[t].layer) things[t].layer.locked = false;
      for (var n = 0; n < things[t].items.length; n++) {
        var owner = things[t].owners[n];
        if (owner >= 0 && (dx[owner] !== 0 || dy[owner] !== 0)) things[t].items[n].translate(dx[owner], dy[owner]);
      }
      if (things[t].layer) things[t].layer.locked = wasLocked;
    }
    for (var hh = 0; hh < hidden.length; hh++) hidden[hh].visible = false;
    forgetGuides();
    return true;
  }

  // Where the letters end: the artboard furthest to the right in the lowest row
  function lowestIn(rects, frames, dy) {
    var found = -1;
    for (var i = 0; i < rects.length; i++) {
      if (!rects[i]) continue;
      var down = found < 0 ? -1e9 : frames[i].y + dy[i] - frames[found].y - dy[found];
      if (down < -10 || (down <= 10 && rects[i][0] > rects[found][0])) found = i;
    }
    if (found < 0) return null;
    return { rect: rects[found], y: frames[found].y + dy[found], rowBottom: rowBottomOf(rects[found], rects) };
  }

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
    var reading = { paths: [], keys: [], byArtboard: {}, rects: boardRects(doc), frames: null, isHidden: false };
    for (var li = 0; li < doc.layers.length; li++) {
      var layer = doc.layers[li];
      if (shown && layer.name === shown && !layer.visible) reading.isHidden = true;
      if (!layer.visible || (layer.locked && layer.name !== shown) || others["_" + layer.name] || (isOurLayer(layer) && layer.name !== "Ductus_Behind")) continue;
      for (var pi = 0, count = layer.pageItems.length; pi < count; pi++) collectPathItems(layer.pageItems[pi], reading.paths);
    }
    // Reading points takes most of the time, so artboards whose key the panel
    // knows are only named
    var bounds = [];
    for (var i = 0; i < reading.paths.length; i++) {
      var path = reading.paths[i];
      var b = path.geometricBounds;
      bounds.push(b);
      reading.keys.push(
        keyOf([b[0], b[1], b[2], b[3], path.pathPoints.length, path.length, path.area, path.closed ? 1 : 0, parseInt(fillOf(path).substr(1) || "0", 16), numberOf(gradientOf(path) + blendOf(path))])
      );
    }
    var owners = adoptParts(reading.paths, ownersOf(bounds, reading.rects, NEAR));
    for (var w = 0; w < owners.length; w++) {
      if (owners[w] < 0) continue;
      if (!reading.byArtboard[owners[w]]) reading.byArtboard[owners[w]] = [];
      reading.byArtboard[owners[w]].push(w);
    }
    reading.frames = allFrames(doc, reading.rects, unitsPerEm, descender);
    return reading;
  }

  var host = {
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
          guidesFound: (function () {
            var found = {};
            var guides = metricGuides(doc);
            for (var g = 0; g < guides.length; g++) if (rectsIntersect(measureGuide(guides[g]), abRect)) found[guides[g].name] = guides[g].y;
            return found;
          })()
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
        var drawn = drawnItems(doc);
        for (var di = 0; di < drawn.bounds.length; di++) {
          var igb = drawn.bounds[di];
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

    // Brings the letters of one master to the front and hides those of the others.
    // Answers with the further layers that the user drew the last one on: they are
    // hidden with it, and have to be named again as `more` when it comes back.
    showMaster: function (opts) {
      try {
        var doc = fontDocument();
        if (!doc) return fail("No open Illustrator document.");
        var wanted = String(opts.layerName);
        var more = {};
        var of = opts.more || [];
        for (var m = 0; m < of.length; m++) more["_" + of[m]] = true;
        var masters = {};
        var names = opts.masterLayers || [];
        for (var n = 0; n < names.length; n++) masters["_" + names[n]] = true;
        var layer = getOrCreateLayer(doc, wanted);
        layer.visible = true;
        layer.locked = false;
        doc.activeLayer = layer;
        var hidden = [];
        for (var i = 0; i < doc.layers.length; i++) {
          var other = doc.layers[i];
          if (other.name === wanted) continue;
          if (more["_" + other.name]) {
            other.visible = true;
          } else if (masters["_" + other.name]) {
            other.visible = false;
          } else if (isUserDrawLayer(other)) {
            var paths = [];
            for (var p = 0; p < other.pageItems.length && paths.length === 0; p++) collectPathItems(other.pageItems[p], paths);
            if (paths.length === 0) continue;
            hidden.push(String(other.name));
            other.visible = false;
          }
        }
        doc.selection = null;
        fittedArtwork = {};
        return ok({ hidden: hidden });
      } catch (e) {
        return fail(e);
      }
    },

    // Letters of other masters, faint and behind those that are drawn. They cannot
    // be selected and are not printed. They come in parts, the first of which
    // clears what was there.
    showBehind: function (opts) {
      try {
        var doc = fontDocument();
        if (!doc) return ok({ shown: 0 });
        var glyphs = opts.glyphs || [];
        var layer = findLayerByName(doc, "Ductus_Behind");
        if (!layer && glyphs.length === 0) return ok({ shown: 0 });
        var active = doc.activeLayer;
        layer = layer || getOrCreateLayer(doc, "Ductus_Behind");
        layer.visible = true;
        layer.locked = false;
        if (opts.isFirst) {
          while (layer.pageItems.length > 0) layer.pageItems[0].remove();
          layer.zOrder(ZOrderMethod.SENDTOBACK);
          layer.printable = false;
        }
        var rects = boardRects(doc);
        for (var i = 0; i < glyphs.length; i++) {
          var index = boardNamed(doc, String(glyphs[i].glyphName));
          if (index < 0) continue;
          var frame = glyphFrame(doc, rects[index], opts.unitsPerEm, opts.descender);
          var plain = [];
          for (var c = 0; c < glyphs[i].contours.length; c++) plain.push({ closed: glyphs[i].contours[c].closed, nodes: glyphs[i].contours[c].nodes });
          var drawn = drawCompound(layer, plain, frame, null);
          if (drawn) drawn.opacity = 14;
        }
        layer.locked = true;
        if (glyphs.length === 0) layer.remove();
        if (active && active.name !== "Ductus_Behind") doc.activeLayer = active;
        return ok({ shown: glyphs.length });
      } catch (e) {
        return fail(e);
      }
    },

    // The layer of a master that was deleted
    removeMasterLayer: function (opts) {
      try {
        var doc = fontDocument();
        var layer = doc ? findLayerByName(doc, String(opts.layerName)) : null;
        // A document has at least one layer
        if (!layer || doc.layers.length < 2) return ok({ removed: false });
        layer.visible = true;
        layer.locked = false;
        layer.remove();
        return ok({ removed: true });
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
        var survey = opts.isNew ? { paths: [], rects: [], indexes: {} } : surveyDocument(doc);
        var layerName = String(opts.layerName || "Master_Regular");
        var layer = getOrCreateLayer(doc, layerName);
        layer.locked = false;
        var resized = false;
        // Those that found no place, and why. They stay in the font
        var left = [];
        var reason = "";
        for (var i = 0; i < glyphs.length; i++) {
          var name = String(glyphs[i].glyphName);
          var rect = surveyedRect(survey, name);
          if (!rect) {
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
            drawContours(layer, glyphs[i].contours || [], added.frame, null);
            delete fittedArtwork[name];
            continue;
          }
          // A letter that the panel does not have may be on the layer all the same
          if (glyphs[i].contours) replaceOutline(doc, glyphs[i], frameOpts, false, survey);
          var box = glyphFrame(doc, rect, metrics.unitsPerEm, metrics.descender);
          box.width = glyphs[i].advanceWidth * box.scale;
          var room = glyphs[i].room;
          var art = room ? [box.x + room.left * box.scale, box.y + room.top * box.scale, box.x + room.right * box.scale, box.y - room.bottom * box.scale] : null;
          if (setArtboard(doc, survey.indexes["_" + name], rectAround(rect, box, art), box, survey.rects)) resized = true;
          initialWidths[name] = box.width;
          initialLefts[name] = box.x;
        }
        if (resized) reflowArtboards(doc, 24);
        if (opts.isLast) {
          doc.selection = null;
          app.executeMenuCommand("fitall");
        }
        return ok({ drawn: glyphs.length - left.length, artboards: doc.artboards.length, left: left, reason: reason });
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

    // What the document keeps for the panel. More than a million characters come
    // in pieces, the next of which is asked for by where it begins.
    readFontData: function (opts) {
      try {
        if (opts && opts.from && dataBeingRead) {
          var next = dataBeingRead.substr(opts.from, PIECE);
          if (opts.from + PIECE >= dataBeingRead.length) dataBeingRead = null;
          return ok({ data: writtenData(next) });
        }
        dataBeingRead = null;
        var doc = fontDocument();
        if (!doc) return ok({ document: "", data: "", artboards: [] });
        if (opts && opts.isNameOnly) return ok({ document: documentKey(doc), data: "", artboards: [] });
        var names = [];
        for (var i = 0; i < doc.artboards.length; i++) names.push(String(doc.artboards[i].name || ""));
        var data = readData(String(doc.XMPString));
        if (data.length <= PIECE) return ok({ document: documentKey(doc), data: writtenData(data), artboards: names });
        dataBeingRead = data;
        return ok({ document: documentKey(doc), data: writtenData(data.substr(0, PIECE)), length: data.length, artboards: names });
      } catch (e) {
        return fail(e);
      }
    },

    writeFontData: function (opts) {
      try {
        var doc = documentWith(String(opts.document));
        if (!doc) return ok({ written: false });
        doc.XMPString = withData(String(doc.XMPString), String(opts.data));
        return ok({ written: true });
      } catch (e) {
        return fail(e);
      }
    },

    // Some parts of the data, to be put in when the last of them has come. `from`
    // is the stamp of the data that the others are in, null when all are here.
    writeFontParts: function (opts) {
      try {
        if (opts.isFirst) stagedParts = { stamp: opts.stamp, texts: {} };
        if (!stagedParts || stagedParts.stamp !== opts.stamp) return ok({ answer: "again" });
        for (var i = 0; i < opts.parts.length; i++) stagedParts.texts[opts.parts[i].index] = opts.parts[i].text;
        if (!opts.isLast) return ok({ answer: "staged" });
        var texts = stagedParts.texts;
        stagedParts = null;
        var doc = documentWith(String(opts.document));
        if (!doc) return ok({ answer: "gone" });
        var xmp = String(doc.XMPString);
        var known = [];
        if (opts.from !== null) {
          var data = readData(xmp);
          if (data.indexOf(PARTS + opts.from + ";") !== 0) return ok({ answer: "again" });
          known = data.split(";");
        }
        var all = [PARTS + opts.stamp];
        for (var p = 0; p < opts.count; p++) {
          var text = texts[p] === undefined ? known[p + 1] : texts[p];
          if (text === undefined) return ok({ answer: "again" });
          all.push(text);
        }
        doc.XMPString = withData(xmp, all.join(";"));
        return ok({ answer: "written" });
      } catch (e) {
        stagedParts = null;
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
          for (var ci = 0; ci < own.length; ci++) key += reading.keys[own[ci]];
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
          for (var oi = 0; oi < own.length; oi++) paths.push(pathItemToText(reading.paths[own[oi]]));

          results.push({
            glyphName: name,
            key: key,
            advanceWidthPt: frame.width,
            drawing: {
              origin: [frame.x, frame.y],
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
    },

    createGlyphArtboards: function (opts) {
      try {
        if (app.documents.length === 0) return fail("No active Illustrator document.");
        var doc = fontDocument();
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
        var created = 0;
        for (var i = 0; i < glyphs.length; i++) {
          var name = String(glyphs[i]);
          if (boardNamed(doc, name) >= 0) continue;
          addGlyphArtboard(doc, name, metrics, Math.round((metrics.unitsPerEm || 1000) * 0.6), (opts && opts.cellSizePt) || 180);
          created++;
        }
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
        var advanceWidth = opts && opts.advanceWidth !== undefined ? Number(opts.advanceWidth) : Math.round(upm * 0.6);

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

        var added = addGlyphArtboard(doc, glyphName, metrics, advanceWidth, cellHeightPt, opts && opts.room);
        var abIndex = added.index;
        var abRect = added.rect;
        var baselineY = added.frame.y;
        var scale = added.frame.scale;

        // A faint reference character to draw over, centered on the artboard and on its baseline
        var ghostChar = opts && opts.glyphChar && !(opts.contours && opts.contours.length > 0) ? String(opts.glyphChar) : "";
        var abCenterX = (abRect[0] + abRect[2]) / 2;
        if (ghostChar && ghostChar !== " ") {
          // With text, Illustrator would wait in the background until it comes to the front, and the panel with it
          var alerts = app.userInteractionLevel;
          try {
            app.userInteractionLevel = UserInteractionLevel.DONTDISPLAYALERTS;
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
            // Its own baseline comes to that of the glyph: a comma and a p reach below it, an accent stands high.
            // Only outlines have the bounds of the drawn shape
            var textBaseline = tf.anchor[1];
            var outlined = tf.createOutline();
            var gb = outlined.geometricBounds; // [left, top, right, bottom]
            var gW = gb[2] - gb[0];
            var targetLeft = abCenterX - gW / 2;
            var dx = targetLeft - gb[0];
            var dy = baselineY - textBaseline;
            outlined.translate(dx, dy);
            ghostLayer.locked = true;
          } catch (_gErr) {
            try { getOrCreateLayer(doc, "Ductus_Ghost").locked = true; } catch (_gErr2) {}
          } finally {
            app.userInteractionLevel = alerts;
          }
        }

        // Leave a layer active that can be drawn on
        var drawLayerName = (opts && opts.layerName) ? String(opts.layerName) : "Master_Regular";
        var drawLayer = getOrCreateLayer(doc, drawLayerName);
        drawLayer.locked = false;
        doc.activeLayer = drawLayer;

        // Contours that the glyph already has, where they are: its sidebearings stay
        var contours = (opts && opts.contours) || [];
        if (contours.length > 0) {
          var drawn = drawContours(drawLayer, contours, added.frame, null);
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
        var index = doc ? boardNamed(doc, String((opts && opts.glyphName) || "")) : -1;
        if (index < 0) return ok({ updated: false });

        var rects = boardRects(doc);
        var frame = glyphFrame(doc, rects[index], (opts && opts.unitsPerEm) || 1000);
        var shift = Number((opts && opts.deltaLsb) || 0) * frame.scale;
        var drawn = drawnItems(doc);
        var owners = ownersOf(drawn.bounds, rects, NEAR);
        var own = [];
        for (var i = 0; i < drawn.items.length; i++) {
          if (owners[i] !== index) continue;
          var b = drawn.bounds[i];
          if (shift !== 0) drawn.items[i].translate(shift, 0);
          own.push([b[0] + shift, b[1], b[2] + shift, b[3]]);
        }
        frame.width = Math.max(0, Number((opts && opts.advanceWidth) || 0)) * frame.scale;
        setArtboard(doc, index, rectAround(rects[index], frame, unionOf(own)), frame, rects);
        var name = boardName(doc.artboards[index]);
        initialWidths[name] = frame.width;
        initialLefts[name] = frame.x;
        delete fittedArtwork[name];
        reflowArtboards(doc, 24);
        return ok({ updated: true, widthPt: frame.width });
      } catch (e) {
        return fail(e);
      }
    },

    // Artboards follow what is drawn. One whose glyph has its metrics, because it
    // came with a font, grows around artwork that stands out and leaves them alone.
    // On others the glyph itself becomes wider with the artwork, and narrower again
    // when that is back in the box it had.
    autoFitArtboards: function (opts) {
      try {
        if (!autoFitEnabled) return ok({ resized: 0 });
        var doc = fontDocument();
        if (!doc || doc.artboards.length === 0) return ok({ resized: 0 });
        var padPt = opts && opts.padPt ? Number(opts.padPt) : 10;
        var gapX = opts && opts.gapX ? Number(opts.gapX) : 24;

        var rects = boardRects(doc);
        var frames = allFrames(doc, rects, opts && opts.unitsPerEm, opts && opts.descender);
        var drawn = drawnItems(doc);
        var owners = ownersOf(drawn.bounds, rects, 160);
        var boundsByBoard = [];
        for (var k = 0; k < rects.length; k++) boundsByBoard.push([]);
        for (var d = 0; d < owners.length; d++) if (owners[d] >= 0) boundsByBoard[owners[d]].push(drawn.bounds[d]);

        var resized = 0;
        for (var a = 0; a < rects.length; a++) {
          var name = boardName(doc.artboards[a]);
          if (!name || name.indexOf("Artboard ") === 0) continue;
          var frame = frames[a];
          if (initialWidths[name] === undefined) initialWidths[name] = frame.width;
          if (initialLefts[name] === undefined) initialLefts[name] = frame.x;
          var art = unionOf(boundsByBoard[a]);
          if (!art) continue;

          var edges = Math.round(art[0] * 100) + " " + Math.round(art[2] * 100);
          var isDrawnOn = fittedArtwork[name] !== undefined && fittedArtwork[name] !== edges;
          fittedArtwork[name] = edges;
          if (isDrawnOn && !frame.isBoxed) {
            var left = initialLefts[name];
            var right = left + initialWidths[name];
            // A sidebearing narrower than the padding is one that somebody chose
            if (art[0] < left - 0.5) left = Math.floor(art[0] - padPt);
            if (art[2] > right + 0.5) right = Math.ceil(art[2] + padPt);
            frame.x = left;
            frame.width = right - left;
          }
          try {
            if (setArtboard(doc, a, rectAround(rects[a], frame, art), frame, rects)) resized++;
          } catch (_canvasErr) {
            // Past the end of the canvas: the artboard stays as it is
          }
        }
        if (resized > 0) reflowArtboards(doc, gapX);
        return ok({ resized: resized });
      } catch (e) {
        return fail(e);
      }
    },

    // New vertical metrics, on every artboard
    syncGuides: function (metrics) {
      try {
        var doc = fontDocument();
        if (!doc) return fail("No active Illustrator document.");
        var rects = boardRects(doc);
        var frames = allFrames(doc, rects, metrics.unitsPerEm, metrics.descender);
        var guides = guidesByBoard(doc, rects);
        if (metrics.onlyStacked && !areStacked(guides)) return ok({});
        var heights = {};
        var isTaller = false;
        withGuideLayer(doc, function (layer) {
          for (var i = 0; i < rects.length; i++) {
            var name = boardName(doc.artboards[i]);
            if (!name || name.indexOf("Artboard ") === 0) continue;
            var frame = frames[i];
            heights = guideHeights(metrics, frame.scale);
            var rect = [rects[i][0], Math.max(rects[i][1], frame.y + heights.ascender), rects[i][2], Math.min(rects[i][3], frame.y + heights.descender)];
            if (!isSameRect(rect, rects[i])) {
              doc.artboards[i].artboardRect = rect;
              isTaller = true;
            }
            layGuides(layer, guides[i] || (guides[i] = []), rect, frame, heights);
            rects[i] = rect;
          }
        });
        if (isTaller) reflowArtboards(doc, 24);
        return ok(heights);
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
        forgetGuides();
        measuresInUse.last = null;
        return ok({ deleted: true, glyphName: glyphName });
      } catch (e) {
        return fail(e);
      }
    }
  };

  // Every call starts afresh, for the document that is in front then
  function asCall(method) {
    return function (opts) {
      forgetGuides();
      return method(opts);
    };
  }
  for (var each in host) if (host.hasOwnProperty(each)) host[each] = asCall(host[each]);
  return host;
})();
