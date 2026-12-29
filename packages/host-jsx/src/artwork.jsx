/** What is drawn on the artboards, read once for each call, and moved with them. */

// What is on the layers that `isWanted`, as it is nested, by layer. Each item is
// { item, parts } or a leaf, and `leaves` are those in the order of the document:
//   item, isPath, bounds;
//   owner   the index of its artboard, or -1;
//   id      Illustrator's name for it; was: what was known of it, see keepArtwork();
//   whole   the compound path that it is a part of;
//   spots   some of its points, see spotsOf().
// Text, pictures and what else is no path are leaves too, which only move with
// their artboard.
function readArtwork(doc, isWanted) {
  var walk = walkOf(doc, isWanted);
  walkOn(walk, function () { return true; });
  return walk.art;
}

// A walk through all that is on some layers, which can stop anywhere and go on
// later: in a document with ten thousands of paths Illustrator would stand still
// for a minute. What is on top of the layers is listed first, so that nothing
// comes twice when somebody draws meanwhile. `withIds` it asks for what
// keepArtwork() needs to know as well.
function walkOf(doc, isWanted) {
  var walk = { art: { layers: [], leaves: [] }, tops: [], count: 0, seen: 0, paths: 0, stack: [], withIds: false, isDone: false };
  for (var l = 0; l < doc.layers.length; l++) {
    var layer = doc.layers[l];
    if (!isWanted(layer)) continue;
    var own = { layer: layer, name: String(layer.name), nodes: [] };
    walk.art.layers.push(own);
    var items = layer.pageItems;
    var count = items.length;
    walk.tops.push({ own: own, items: items, count: count, list: [] });
    walk.count += count;
  }
  return walk;
}

/** Goes on with a walk as long as it `hasTime`. True when it is at its end. */
function walkOn(walk, hasTime) {
  var t;
  for (t = 0; t < walk.tops.length; t++) {
    var top = walk.tops[t];
    while (top.list.length < top.count) {
      if (!hasTime()) return false;
      try {
        top.list.push(top.items[top.list.length]);
      } catch (_gone) {
        top.count = top.list.length;
      }
    }
  }
  for (t = 0; t < walk.tops.length; t++) {
    var from = walk.tops[t];
    if (!from.isBegun) {
      from.isBegun = true;
      walk.stack = [{ items: from.list, count: from.list.length, next: 0, nodes: from.own.nodes, whole: null }];
    }
    while (walk.stack.length > 0) {
      if (!hasTime()) return false;
      var place = walk.stack[walk.stack.length - 1];
      if (place.next === place.count) {
        walk.stack.pop();
        // A group without anything in it is nothing
        if (place.node && place.nodes.length > 0) walk.stack[walk.stack.length - 1].nodes.push(place.node);
        continue;
      }
      if (walk.stack.length === 1) walk.seen++;
      try {
        visit(walk, place, place.items[place.next++]);
      } catch (_gone) {} // deleted since the last part
    }
  }
  listLeaves(walk.art);
  return (walk.isDone = true);
}

function visit(walk, place, item) {
  if (place.isPlain) return addLeaf(walk, place, plainLeaf(item, -1));
  var parts = partsOf(item);
  if (parts) {
    var node = { item: item, parts: [], box: walk.withBoxes && walk.stack.length === 1 ? item.geometricBounds : null };
    var isCompound = item.typename === "CompoundPathItem";
    walk.stack.push({ items: parts, count: parts.length, next: 0, nodes: node.parts, node: node, whole: isCompound ? node : null, isPlain: isCompound && isPlainPart(parts[0]) });
    return;
  }
  addLeaf(walk, place, leafOf(item, -1));
}

function addLeaf(walk, place, leaf) {
  if (!leaf) return;
  leaf.whole = place.whole;
  if (walk.withIds) {
    leaf.id = idOf(leaf.item);
    if (leaf.isPath && ++walk.paths <= MOST_SPOTS) leaf.spots = spotsOf(leaf.item);
  }
  place.nodes.push(leaf);
}

function nodeOf(item, owner) {
  var parts = partsOf(item);
  if (!parts) return leafOf(item, owner === undefined ? -1 : owner);
  var node = { item: item, parts: [] };
  for (var i = 0; i < parts.length; i++) {
    var part = nodeOf(parts[i], owner);
    if (part) node.parts.push(part);
  }
  return node.parts.length > 0 ? node : null;
}

/** Whether a compound path, by its first part, is no mask or guide. Then its parts are paths and nothing has to be asked about each. */
function isPlainPart(part) {
  return part.typename === "PathItem" && !part.guides && !part.clipping && !part.hidden;
}

function plainLeaf(item, owner) {
  return newLeaf(item, item.pathPoints.length >= 2, owner);
}

function leafOf(item, owner) {
  var paths = [];
  collectPathItems(item, paths);
  return newLeaf(item, paths.length > 0, owner);
}

function newLeaf(item, isPath, owner) {
  try {
    return { item: item, parts: null, isPath: isPath, bounds: item.geometricBounds, owner: owner, id: "", was: null, spots: null };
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
      if (way === undefined) {
        nodes[i].box = null;
        move(nodes[i].parts);
      }
      else if (way && (way.x !== 0 || way.y !== 0)) {
        nodes[i].item.translate(way.x, way.y);
        var box = nodes[i].box;
        if (box) nodes[i].box = [box[0] + way.x, box[1] + way.y, box[2] + way.x, box[3] + way.y];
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
