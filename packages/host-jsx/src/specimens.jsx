/** Text: reference characters, the kerning document and the live sample. */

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

expose({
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
  }
});
