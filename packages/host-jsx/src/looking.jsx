/** The artwork of a large document, looked at in parts before a call that needs all of it. */

/** What was looked at so far, or is ready for the next call: { key, guides, walk, seenAt, isReady, isNow }. The guides may be null; `isNow` in the call that has looked last. */
var looked = null;

/** So long, in ms, the artwork may wait for the call that needs it, and what was looked at for the next part. */
var FRESH = 3000;
var GOING_ON = 10000;

/** So many items are asked again whether they are where they were. */
var SAMPLES = 200;

/** A question whether there is time left; without a budget there always is. The first answer is yes, so that every call gets on. */
function timeFor(budgetMs) {
  var began = new Date().getTime();
  var isFirst = true;
  return function () {
    if (!budgetMs || isFirst) {
      isFirst = false;
      return true;
    }
    return new Date().getTime() - began <= budgetMs;
  };
}

/** Looks at the artwork of `doc` as long as it `hasTime`. True when it is all there, for artworkOf() to take. */
function lookAhead(doc, hasTime) {
  var key = documentKey(doc);
  if (looked && looked.key === key && looked.isReady && isFresh(doc)) return (looked.isNow = true);
  if (!looked || looked.key !== key || looked.isReady || new Date().getTime() - looked.seenAt > GOING_ON) {
    looked = { key: key, guides: guideWalkOf(doc), walk: walkOf(doc, isUserDrawLayer), seenAt: 0, isReady: false };
    looked.walk.withBoxes = true;
    // Later only what has changed is asked for its id
    looked.walk.withIds = homesInUse().states.length === 0;
  }
  looked.isReady = (!looked.guides || walkGuides(looked.guides, hasTime)) && walkOn(looked.walk, hasTime);
  looked.seenAt = new Date().getTime();
  return (looked.isNow = looked.isReady);
}

/** How far lookAhead() has come, from 0 to 1. */
function shareLooked() {
  return looked && looked.walk.count > 0 ? looked.walk.seen / looked.walk.count : 0;
}

/** Nothing changes while a script runs, so only between two calls. */
function isFresh(doc) {
  if (looked.isNow) return true;
  if (new Date().getTime() - looked.seenAt > FRESH) return false;
  var next = 0;
  for (var l = 0; l < doc.layers.length; l++) {
    if (!isUserDrawLayer(doc.layers[l])) continue;
    var top = looked.walk.tops[next++];
    if (!top || top.own.name !== String(doc.layers[l].name) || top.count !== doc.layers[l].pageItems.length) return false;
  }
  return next === looked.walk.tops.length;
}

// The artwork that lookAhead() has found, once, or null. Between two parts all
// letters may have been moved or scaled at once, and some would be known by their
// old places and some by their new ones: then none of it counts.
function takeLooked(doc) {
  if (!looked || !looked.isReady || looked.key !== documentKey(doc) || !isFresh(doc)) return null;
  var art = looked.walk.art;
  for (var l = 0; l < art.layers.length; l++) {
    var nodes = art.layers[l].nodes;
    var step = Math.max(1, Math.floor(nodes.length / SAMPLES));
    for (var i = 0; i < nodes.length; i += step) if (hasMoved(nodes[i])) return null;
  }
  for (var k = 0; k < art.leaves.length; k++) {
    var leaf = art.leaves[k];
    leaf.owner = -1;
    leaf.was = null;
    leaf.home = leaf.place = undefined;
  }
  return art;
}

/** The guides that lookAhead() has found, or null. Their layer is locked, but Edit > Undo moves them all the same. */
function takeLookedGuides(doc) {
  var walk = looked && looked.isReady && looked.key === documentKey(doc) && isFresh(doc) ? looked.guides : null;
  if (!walk || (walk.isOwnLayer && walk.items.length !== walk.count)) return null;
  var step = Math.max(1, Math.floor(walk.list.length / SAMPLES));
  for (var i = 0; i < walk.list.length; i += step) {
    var guide = walk.list[i];
    if (guide.bounds && hasMoved({ item: guide.item, parts: null, bounds: guide.bounds })) return null;
  }
  return walk.list;
}

function hasMoved(node) {
  var known = node.parts ? node.box : node.bounds;
  if (!known) return false;
  try {
    return !areNear(node.item.geometricBounds, known, MOVED);
  } catch (_gone) {
    return true;
  }
}
