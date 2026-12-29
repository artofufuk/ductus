/** What the panel keeps in the metadata of a document. */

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

// Data on its way to a panel, by number: two may read at once, each of the
// document that was in front when it began. More than that were given up
var readings = [];
var readingCount = 0;

function readingOf(id) {
  for (var i = 0; i < readings.length; i++) if (readings[i].id === id) return i;
  return -1;
}

/** Data has no characters that JSON writes in another way. */
function writtenData(data) {
  return data.indexOf('"') < 0 && data.indexOf("\\") < 0 ? new Written('"' + data + '"') : data;
}

expose({
  // What the document keeps for the panel. More than a million characters come
  // in pieces, the next of which is asked for by where it begins and the number
  // of the reading.
  readFontData: function (opts) {
    try {
      if (opts && opts.from) {
        var place = readingOf(opts.reading);
        if (place < 0) return ok({ data: "" });
        var whole = readings[place].data;
        if (opts.from + PIECE >= whole.length) readings.splice(place, 1);
        return ok({ data: writtenData(whole.substr(opts.from, PIECE)) });
      }
      var doc = fontDocument();
      if (!doc) return ok({ document: "", data: "", artboards: [] });
      noteShown(doc);
      if (opts && opts.isNameOnly) return ok({ document: documentKey(doc), data: "", artboards: [] });
      var names = [];
      for (var i = 0; i < doc.artboards.length; i++) names.push(String(doc.artboards[i].name || ""));
      var data = readData(String(doc.XMPString));
      if (data.length <= PIECE) return ok({ document: documentKey(doc), data: writtenData(data), artboards: names });
      readings.push({ id: ++readingCount, data: data });
      if (readings.length > 3) readings.shift();
      return ok({ document: documentKey(doc), data: writtenData(data.substr(0, PIECE)), length: data.length, reading: readingCount, artboards: names });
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
  }
});
