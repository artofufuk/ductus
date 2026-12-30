/** Layers: those of the masters, that the user draws on, and those of Ductus itself. */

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

function findLayerByName(doc, name) {
  for (var i = 0; i < doc.layers.length; i++) {
    if (doc.layers[i].name === name) return doc.layers[i];
  }
  return null;
}

expose({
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
      measuresInUse.fitted = fittedArtwork = {};
      return ok({ hidden: hidden });
    } catch (e) {
      return fail(e);
    }
  },

  // Letters of other masters, faint and behind those that are drawn. They cannot
  // be selected and are not printed. They come in parts: `isFirst` clears all that
  // was there, and later ones only what was there for the same letters. `gone`
  // names letters that have nothing behind them any more.
  showBehind: function (opts) {
    try {
      var doc = fontDocument();
      if (!doc) return ok({ shown: 0 });
      var glyphs = opts.glyphs || [];
      var layer = findLayerByName(doc, "Ductus_Behind");
      var isNew = !layer;
      if (isNew && glyphs.length === 0) return ok({ shown: 0 });
      var active = doc.activeLayer;
      layer = layer || getOrCreateLayer(doc, "Ductus_Behind");
      layer.visible = true;
      layer.locked = false;
      if (isNew || opts.isFirst) {
        layer.zOrder(ZOrderMethod.SENDTOBACK);
        layer.printable = false;
      }
      if (opts.isFirst) {
        while (layer.pageItems.length > 0) layer.pageItems[0].remove();
      } else {
        var isAnew = {};
        for (var a = 0; a < glyphs.length; a++) isAnew["_" + glyphs[a].glyphName] = true;
        for (var o = 0; opts.gone && o < opts.gone.length; o++) isAnew["_" + opts.gone[o]] = true;
        for (var p = layer.pageItems.length - 1; p >= 0; p--) if (isAnew["_" + layer.pageItems[p].name]) layer.pageItems[p].remove();
      }
      var rects = boardRects(doc);
      var boardIndex = boardsByName(doc);
      for (var i = 0; i < glyphs.length; i++) {
        var index = boardIndex["_" + String(glyphs[i].glyphName)];
        if (index === undefined) continue;
        var frame = glyphFrame(doc, rects[index], opts.unitsPerEm, opts.descender);
        var plain = [];
        for (var c = 0; c < glyphs[i].contours.length; c++) plain.push({ closed: glyphs[i].contours[c].closed, nodes: glyphs[i].contours[c].nodes });
        var drawn = drawCompound(layer, plain, frame, null);
        if (!drawn) continue;
        drawn.opacity = 14;
        drawn.name = String(glyphs[i].glyphName);
      }
      if (layer.pageItems.length === 0) layer.remove();
      else layer.locked = true;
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
  }
});
