/** Text: reference characters and the live sample. */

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
