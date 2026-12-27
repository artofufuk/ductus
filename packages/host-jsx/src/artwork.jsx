/** What is drawn on the artboards, read once for each call, and moved with them. */

// What is on the layers that `isWanted`, as it is nested, by layer. Each item is
// { item, parts } or a leaf, and `leaves` are those in the order of the document:
//   item, isPath, bounds;
//   owner   the index of its artboard, or -1;
//   id      Illustrator's name for it; was: what was known of it, see keepArtwork();
//   spots   some of its points, see spotsOf().
// Text, pictures and what else is no path are leaves too, which only move with
// their artboard.
function readArtwork(doc, isWanted) {
  var art = { layers: [], leaves: [] };
  for (var l = 0; l < doc.layers.length; l++) {
    var layer = doc.layers[l];
    if (!isWanted(layer)) continue;
    var nodes = [];
    for (var p = 0, count = layer.pageItems.length; p < count; p++) {
      var node = nodeOf(layer.pageItems[p]);
      if (node) nodes.push(node);
    }
    art.layers.push({ layer: layer, name: String(layer.name), nodes: nodes });
  }
  listLeaves(art);
  return art;
}

function nodeOf(item, owner) {
  var parts = partsOf(item);
  if (parts) {
    var node = { item: item, parts: [] };
    for (var i = 0; i < parts.length; i++) {
      var part = nodeOf(parts[i], owner);
      if (part) node.parts.push(part);
    }
    return node.parts.length > 0 ? node : null;
  }
  var paths = [];
  collectPathItems(item, paths);
  try {
    return { item: item, parts: null, isPath: paths.length > 0, bounds: item.geometricBounds, owner: owner === undefined ? -1 : owner, id: "", was: null, spots: null };
  } catch (_empty) {
    return null; // a compound path without paths is nowhere
  }
}

/** What a group or a compound path is made of; null for one that is a whole, or that nobody sees. */
function partsOf(item) {
  if (item.typename !== "GroupItem" && item.typename !== "CompoundPathItem") return null;
  try {
    if (item.guides || item.hidden) return null;
  } catch (_empty) {
    return null;
  }
  var parts = item.typename === "GroupItem" ? item.pageItems : item.pathItems;
  return parts.length > 0 ? parts : null;
}

function listLeaves(art) {
  art.leaves = [];
  art.paths = null;
  function list(nodes) {
    for (var i = 0; i < nodes.length; i++) {
      if (nodes[i].parts) list(nodes[i].parts);
      else art.leaves.push(nodes[i]);
    }
  }
  for (var l = 0; l < art.layers.length; l++) list(art.layers[l].nodes);
}

/** Gives each leaf to the artboard on which it lies. */
function placeByRects(art, rects) {
  var items = [];
  var bounds = [];
  for (var i = 0; i < art.leaves.length; i++) {
    items.push(art.leaves[i].item);
    bounds.push(art.leaves[i].bounds);
  }
  var owners = adoptParts(items, ownersOf(bounds, rects, NEAR));
  for (var k = 0; k < owners.length; k++) art.leaves[k].owner = owners[k];
}

/** The paths that are drawn for an artboard, in the order of the document. */
function pathsOf(art, index) {
  if (!art.paths) {
    art.paths = {};
    for (var i = 0; i < art.leaves.length; i++) {
      var leaf = art.leaves[i];
      if (leaf.isPath && leaf.owner >= 0) (art.paths[leaf.owner] || (art.paths[leaf.owner] = [])).push(leaf);
    }
  }
  return art.paths[index] || [];
}

/** Takes up what was drawn since `art` was read: leaves that are `isGone`, and new items, `{ layer, item, owner }`, each in front of its layer. */
function takeUp(art, drawn) {
  function without(nodes) {
    var left = [];
    for (var i = 0; i < nodes.length; i++) {
      if (nodes[i].parts) nodes[i].parts = without(nodes[i].parts);
      if (nodes[i].parts ? nodes[i].parts.length > 0 : !nodes[i].isGone) left.push(nodes[i]);
    }
    return left;
  }
  for (var l = 0; l < art.layers.length; l++) art.layers[l].nodes = without(art.layers[l].nodes);
  for (var d = 0; d < drawn.length; d++) {
    var node = nodeOf(drawn[d].item, drawn[d].owner);
    var into = null;
    for (var k = 0; !into && k < art.layers.length; k++) if (art.layers[k].name === drawn[d].layer) into = art.layers[k];
    if (!into) art.layers.push((into = { layer: null, name: drawn[d].layer, nodes: [] }));
    if (node) into.nodes.unshift(node);
  }
  listLeaves(art);
}

/** Moves what belongs to an artboard by `ways[index]`: whole items where all that is in one goes the same way. */
function moveArtwork(art, ways) {
  // The way of all that is in an item, undefined when it is not the same for all
  function wayOf(node) {
    if (!node.parts) return ways[node.owner] || null;
    var way = wayOf(node.parts[0]);
    for (var i = 1; i < node.parts.length; i++) if (wayOf(node.parts[i]) !== way) return undefined;
    return way;
  }
  function follow(node, way) {
    if (!node.parts) return moveLeaf(node, way);
    for (var i = 0; i < node.parts.length; i++) follow(node.parts[i], way);
  }
  function move(nodes) {
    for (var i = 0; i < nodes.length; i++) {
      var way = wayOf(nodes[i]);
      if (way === undefined) move(nodes[i].parts);
      else if (way && (way.x !== 0 || way.y !== 0)) {
        nodes[i].item.translate(way.x, way.y);
        follow(nodes[i], way);
      }
    }
  }
  for (var l = 0; l < art.layers.length; l++) move(art.layers[l].nodes);
}

function moveLeaf(leaf, way) {
  var spots = leaf.spots || (leaf.was && leaf.was.bounds === leaf.bounds ? leaf.was.spots : null);
  var bounds = leaf.bounds;
  leaf.bounds = [bounds[0] + way.x, bounds[1] + way.y, bounds[2] + way.x, bounds[3] + way.y];
  leaf.spots = null;
  if (!spots) return;
  leaf.spots = [];
  for (var s = 0; s < spots.length; s++) leaf.spots.push([spots[s][0] + way.x, spots[s][1] + way.y]);
}
