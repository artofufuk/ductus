/** Colors, gradients and blend modes, as text that the panel reads. */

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
  if (!rgb || isBlack(rgb)) return "";
  return "#" + hexByte(rgb[0]) + hexByte(rgb[1]) + hexByte(rgb[2]);
}

/** Rich and plain black, in either color mode. */
function isBlack(rgb) {
  return rgb[0] < 45 && rgb[1] < 45 && rgb[2] < 45;
}

/** Whether a path that has the fill `drawn` was drawn with `wanted`, "#rrggbb" or "". */
function isSameFill(doc, drawn, wanted) {
  if (wanted !== "" && isBlack([parseInt(wanted.substr(1, 2), 16), parseInt(wanted.substr(3, 2), 16), parseInt(wanted.substr(5, 2), 16)])) wanted = "";
  // In a CMYK document Illustrator makes another color of each, so that only black can be told from the others
  if (String(doc.documentColorSpace).toUpperCase().indexOf("CMYK") >= 0) return (drawn === "") === (wanted === "");
  return drawn === wanted;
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
    function safePair(pair) {
      return finiteNumber(pair[0]) + "," + finiteNumber(pair[1]);
    }
    if (isRadial && !isSweep && color.hiliteLength > 0 && color.length > 0) {
      var turn = ((color.hiliteAngle - color.angle) * Math.PI) / 180;
      var far = Math.min(0.98, color.hiliteLength / color.length);
      focus = ',"focus":[' + safePair([Math.cos(turn) * far, Math.sin(turn) * far]) + "]";
    }
    return '{"type":"' + (isSweep ? "sweep" : (isRadial ? "radial" : "linear")) + '","stops":[' + stops.join(",") + '],"start":[' + safePair(ends[0]) + '],"end":[' + safePair(ends[1]) + '],"side":[' + safePair(ends[2]) + "]" + focus + "}";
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

// Black: the document's current color may be white, on white artboards
function ink() {
  var black = new RGBColor();
  black.red = 0;
  black.green = 0;
  black.blue = 0;
  return black;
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
