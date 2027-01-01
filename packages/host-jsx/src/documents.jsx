/** The document of the font, and what is remembered about it between two calls. */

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
  if (!own) {
    forgetClosedDocuments();
    own = measuresByDocument[key] = { fitted: {}, widths: {}, lefts: {}, last: null, canvas: null };
  }
  measuresInUse = own;
  useMeasures(own);
}

/** Drops the measures of documents that are no longer open. Illustrator runs for days, and those of a large font are megabytes. */
function forgetClosedDocuments() {
  var open = {};
  try {
    for (var i = 0; i < app.documents.length; i++) open["_" + documentKey(app.documents[i])] = true;
  } catch (_busy) {
    return;
  }
  for (var key in measuresByDocument) if (measuresByDocument.hasOwnProperty(key) && !open[key]) delete measuresByDocument[key];
}

/** Goes over to other measures of the document in use, as it had them when it looked like now. */
function useMeasures(measures) {
  measuresInUse.fitted = fittedArtwork = measures.fitted;
  measuresInUse.widths = initialWidths = measures.widths;
  measuresInUse.lefts = initialLefts = measures.lefts;
}

function copyOfMeasures() {
  function copyOf(values) {
    var copy = {};
    for (var name in values) if (values.hasOwnProperty(name)) copy[name] = values[name];
    return copy;
  }
  return { fitted: copyOf(fittedArtwork), widths: copyOf(initialWidths), lefts: copyOf(initialLefts) };
}

var autoFitEnabled = true;

function isKerningDocument(doc) {
  return String(doc.name).indexOf("Ductus_Kerning") === 0;
}

/** The document whose font the panels show, by its key, and the keys of all that were open when they took it over. */
var shown = { key: "", open: [] };

function noteShown(doc) {
  shown = { key: documentKey(doc), open: [] };
  for (var i = 0; i < app.documents.length; i++) shown.open.push(documentKey(app.documents[i]));
}

// Runs `action` with the document whose font the panels show. Somebody may have
// gone on to another one before an edit is drawn, which has letters of the same
// names: then the first one comes to the front for it. Null when it was closed.
function withShownDocument(action) {
  var doc = fontDocument();
  if (!doc || !shown.key || documentKey(doc) === shown.key) return action(doc);
  var own = documentWith(shown.key);
  if (!own) {
    // Saved under another name it is still the same
    var isRenamed = shown.open.length === app.documents.length;
    for (var i = 0; i < shown.open.length; i++) if (shown.open[i] === documentKey(doc)) isRenamed = false;
    return action(isRenamed ? doc : null);
  }
  var front = app.activeDocument;
  own.activate();
  forgetGuides();
  useMeasuresOf(own);
  try {
    return action(own);
  } finally {
    front.activate();
    forgetGuides();
  }
}

// The document of the font: the active one, unless that is the kerning preview
function fontDocument() {
  if (app.documents.length === 0) return null;
  var found = isKerningDocument(app.activeDocument) ? null : app.activeDocument;
  // Behind the preview is the font that it shows, and not whichever comes first
  if (!found && shown.key) found = documentWith(shown.key);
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

// Whether a document has a font. Others are only open beside it: a poster has
// artboards with names, too, and those are no letters. Every artboard that Ductus
// makes has a baseline, and a font that was read once is in the metadata.
function hasFont(doc) {
  // The guides of an artboard follow each other, so that a few tell it of a large font
  var layer = findLayerByName(doc, "Ductus_Metrics");
  var own = layer && layer.pathItems;
  for (var g = 0; own && g < Math.min(10, own.length); g++) if (String(own[g].name || "").toLowerCase() === "baseline") return true;
  var guides = metricGuides(doc);
  for (var i = 0; i < guides.length; i++) if (guides[i].name === "baseline") return true;
  return dataPlace(String(doc.XMPString || "")) !== null;
}

function documentWith(key) {
  for (var i = 0; i < app.documents.length; i++) if (documentKey(app.documents[i]) === key) return app.documents[i];
  return null;
}

expose({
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
        // Opening the panel on Home must not switch workspaces under the first click.
        if (opts && opts.isLooking) return ok({ createdDoc: false, documentName: "", artboardCount: 0 });
        doc = addFontDocument(opts && opts.familyName ? String(opts.familyName) + " (Ductus)" : "Ductus Font");
        createdDoc = true;
      } else {
        doc = app.activeDocument;
      }
      // A document that somebody has open for something else gets no layers
      if (!createdDoc && opts && opts.isLooking && !hasFont(doc)) return ok({ createdDoc: false, documentName: doc.name, artboardCount: doc.artboards.length });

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
  }
});
