/**
 * Which letter each path is part of, whatever is done to it.
 *
 * Where a path lies does not tell for sure: when all letters are selected and made
 * larger, they grow around the middle of the selection, away from their artboards
 * and onto those of their neighbors. So what was where is remembered for each
 * document, and when letters of several artboards changed in one and the same way
 * they stay the letters they were, and are brought back to their artboards.
 */

/** Different by more than this, in points, something was moved. */
var MOVED = 0.02;

/** So many states of a document are remembered, for the user to undo. */
var STATES = 12;

/** In a document with more paths only the boxes of the paths are remembered, not their points. */
var MOST_SPOTS = 1500;

/** A name for each artboard that stays when others are added or moved. */
function boardIds(doc) {
  var ids = [];
  var count = {};
  var boards = doc.artboards;
  for (var i = 0, n = boards.length; i < n; i++) {
    var name = boardName(boards[i]);
    count["_" + name] = (count["_" + name] || 0) + 1;
    ids.push(name + "\n" + count["_" + name]);
  }
  return ids;
}

function nameOfId(id) {
  return id.substring(0, id.lastIndexOf("\n"));
}

function indexesOf(ids) {
  var indexes = {};
  for (var i = 0; i < ids.length; i++) indexes["_" + ids[i]] = i;
  return indexes;
}

/** Illustrator's own name for an item, empty where it has none. */
function idOf(item) {
  try {
    return item.uuid ? String(item.uuid) : "";
  } catch (_noId) {
    return "";
  }
}

// Whether the document looks as it did in `state`. The last state has been looked
// at already, `isNew[i]` says what is not as it was then, and states share what
// they have in common.
function isState(state, last, isNew, leaves, rects) {
  if (state.leaves.length !== leaves.length || state.rects.length !== rects.length) return false;
  for (var i = 0; i < leaves.length; i++) {
    if (state !== last && last.leaves.length === leaves.length && state.leaves[i] === last.leaves[i]) {
      if (isNew[i]) return false;
    } else if (!areNear(state.leaves[i].bounds, leaves[i].bounds, MOVED)) return false;
  }
  for (var r = 0; r < rects.length; r++) if (!areNear(state.rects[r], rects[r], MOVED)) return false;
  return true;
}

// Finds the leaves of the last state again. Those before and after a change are
// told by their place in the document, the ones between by their id, or by their
// order where nothing was added, deleted or drawn.
function matchLeaves(memory, leaves) {
  var last = memory.states[memory.states.length - 1];
  var known = last ? last.leaves : [];
  var from = 0;
  while (from < leaves.length && from < known.length && areNear(leaves[from].bounds, known[from].bounds, MOVED)) {
    leaves[from].was = known[from];
    from++;
  }
  var end = leaves.length;
  var knownEnd = known.length;
  while (end > from && knownEnd > from && areNear(leaves[end - 1].bounds, known[knownEnd - 1].bounds, MOVED)) leaves[--end].was = known[--knownEnd];
  if (from === end) return;
  var byId = recordsById(known, from, knownEnd);
  var older = null;
  for (var i = from; i < end; i++) {
    var leaf = leaves[i];
    leaf.id = leaf.id || idOf(leaf.item);
    if (!leaf.id) {
      if (!memory.hasDrawn && end - from === knownEnd - from) leaf.was = known[i];
      continue;
    }
    leaf.was = byId["_" + leaf.id] || null;
    if (leaf.was || memory.drawn["_" + leaf.id] !== undefined) continue;
    // Letters of a master that is shown again were seen some time ago
    if (!older) {
      older = {};
      for (var s = 0; s < memory.states.length - 1; s++) recordsById(memory.states[s].leaves, 0, memory.states[s].leaves.length, older);
    }
    var once = older["_" + leaf.id];
    if (once) leaf.home = once.home;
  }
}

function recordsById(records, from, to, found) {
  var byId = found || {};
  for (var i = from; i < to; i++) if (records[i].id) byId["_" + records[i].id] = records[i];
  return byId;
}

/** Whether a leaf that was seen before has changed by more than going along with its artboard. */
function isEdited(leaf, rectBefore, rect) {
  var was = leaf.was.bounds;
  if (areNear(leaf.bounds, was, MOVED)) return false;
  if (!rectBefore) return true;
  var dx = rect[0] - rectBefore[0];
  var dy = rect[1] - rectBefore[1];
  return !areNear(leaf.bounds, [was[0] + dx, was[1] + dy, was[2] + dx, was[3] + dy], MOVED);
}

function isResized(leaf) {
  var was = leaf.was.bounds;
  var is = leaf.bounds;
  return Math.abs(is[2] - is[0] - was[2] + was[0]) > MOVED * 2 || Math.abs(is[1] - is[3] - was[1] + was[3]) > MOVED * 2;
}

function homesInUse() {
  return measuresInUse.homes || (measuresInUse.homes = { states: [], drawn: {}, drawnAt: {}, drawnBoards: {}, hasDrawn: false, unread: {} });
}

// Whether the document looks as it did once before, as after Edit > Undo: then
// nothing in it was changed, and everything is what it was. What was not brought
// home then is `away` still, by the way it has to go.
function isRecognized(memory, art) {
  var states = memory.states;
  var last = states[states.length - 1];
  if (!last || memory.hasDrawn) return false;
  var isNew = [];
  if (last.leaves.length === art.leaves.length) {
    for (var i = 0; i < art.leaves.length; i++) isNew.push(!areNear(last.leaves[i].bounds, art.leaves[i].bounds, MOVED));
  }
  for (var s = states.length - 1; s >= 0; s--) {
    if (!isState(states[s], last, isNew, art.leaves, art.rects)) continue;
    var state = states.splice(s, 1)[0];
    states.push(state);
    if (state !== last) {
      state.isUndone = true;
      useMeasures(state.measures);
      noteDifferences(memory, last.leaves, state.leaves);
    }
    var indexes = indexesOf(art.ids);
    for (var k = 0; k < art.leaves.length; k++) {
      art.leaves[k].was = state.leaves[k];
      art.leaves[k].id = state.leaves[k].id;
      art.leaves[k].bounds = state.leaves[k].bounds;
      art.leaves[k].owner = indexNamed(indexes, state.leaves[k].home);
    }
    for (var id in state.away) if (state.away.hasOwnProperty(id) && indexNamed(indexes, id) >= 0) art.away[indexNamed(indexes, id)] = state.away[id];
    art.isAsBefore = true;
    art.isUndone = Boolean(state.isUndone);
    return true;
  }
  return false;
}

function indexNamed(indexes, id) {
  var index = id ? indexes["_" + id] : undefined;
  return index === undefined ? -1 : index;
}

/** Letters with what was changed of them, by the index of their artboard. Sets the owner of everything that is known. */
function lettersChanged(memory, art) {
  var last = memory.states[memory.states.length - 1];
  var indexes = indexesOf(art.ids);
  var before = last ? indexesOf(last.ids) : {};
  var letters = {};
  for (var i = 0; i < art.leaves.length; i++) {
    var leaf = art.leaves[i];
    // Where the points of a drawing are says what it is, too, when it has no name
    var drawn = memory.hasDrawn ? memory.drawn["_" + (leaf.id || keyOf(leaf.bounds))] : undefined;
    var home = drawn || (leaf.was ? leaf.was.home : leaf.home);
    var owner = indexNamed(indexes, home);
    leaf.owner = owner;
    leaf.isOurs = Boolean(drawn) && areNear(leaf.bounds, memory.drawnAt["_" + (leaf.id || keyOf(leaf.bounds))], MOVED);
    if (owner < 0) continue;
    var letter = letters[owner] || (letters[owner] = { index: owner, changed: [], isWhole: true, away: (last && last.away[home]) || { x: 0, y: 0 } });
    var old = indexNamed(before, home);
    if (drawn || !leaf.was || memory.drawnBoards[home] || !isEdited(leaf, old < 0 ? null : last.rects[old], art.rects[owner])) {
      letter.isWhole = false;
      continue;
    }
    leaf.corners = cornersOf(leaf);
    leaf.points = pointsOf(leaf);
    letter.changed.push(leaf);
  }
  return letters;
}

/** Where a leaf would be if its letter were not away from its artboard. */
function boundsAtHome(leaf, letter) {
  var b = leaf.bounds;
  var away = letter.away;
  return [b[0] + away.x, b[1] + away.y, b[2] + away.x, b[3] + away.y];
}

// Whether what was changed of a letter by itself is part of it still. What was only
// moved belongs where it is now. What has another size or shape is the same as
// before, as long as it is on its artboard at all.
function isStillThere(letter, rect) {
  var map = mapOfLetter(letter.changed);
  if (!map || isMove(map)) return false;
  var bounds = [];
  for (var i = 0; i < letter.changed.length; i++) bounds.push(boundsAtHome(letter.changed[i], letter));
  return gapBetween(unionOf(bounds), rect) === 0;
}

/** Finds out on which artboard each leaf lies, its `place`, that belongs to none or whose letter was changed. */
function findPlaces(art, letters) {
  var leaves = [];
  var items = [];
  var bounds = [];
  for (var i = 0; i < art.leaves.length; i++) {
    var leaf = art.leaves[i];
    if (leaf.owner >= 0 && letters[leaf.owner].changed.length === 0) continue;
    leaves.push(leaf);
    items.push(leaf.item);
    bounds.push(leaf.owner >= 0 ? boundsAtHome(leaf, letters[leaf.owner]) : leaf.bounds);
  }
  if (leaves.length === 0) return;
  var places = adoptParts(items, ownersOf(bounds, art.rects, NEAR));
  for (var k = 0; k < places.length; k++) {
    leaves[k].place = places[k];
    if (leaves[k].owner < 0) leaves[k].owner = places[k];
  }
}

// Whether letters that were only moved may stay where they are: next to their own
// artboards, on empty ones or away from all. On those of others they would be mixed up.
function mayStay(letters, art) {
  var isTaken = {};
  for (var i = 0; i < art.leaves.length; i++) isTaken[art.leaves[i].owner] = true;
  for (var l = 0; l < letters.length; l++) {
    // Single parts may be meant for other letters
    if (!letters[l].isWhole) return true;
    for (var c = 0; c < letters[l].changed.length; c++) {
      var place = letters[l].changed[c].place;
      if (place >= 0 && place !== letters[l].index && isTaken[place]) return false;
    }
  }
  return true;
}

// The artwork that the user drew, and to which artboard each leaf belongs. Letters
// that were changed together are brought home first. Besides readArtwork()'s it has
//   rects, ids, frames   of the artboards;
//   before       their rectangles when none of them was on another;
//   unplaced     those that are too large for where they are, and isCrowded: there
//                was no place at all for some;
//   away         the ways home of what is not there, because the user has undone it;
//   scaled       the { x, width } that letters have now which were scaled together;
//   isAsBefore   nothing has changed; isUndone: because the user has undone it.
function artworkOf(doc, rects, frames, isFitting) {
  var memory = homesInUse();
  var art = takeLooked(doc) || readArtwork(doc, isUserDrawLayer);
  art.rects = rects;
  art.before = rects.slice(0);
  art.unplaced = {};
  art.isCrowded = false;
  art.frames = frames;
  art.ids = boardIds(doc);
  art.away = {};
  art.scaled = {};
  if (isRecognized(memory, art)) return art;

  var last = memory.states[memory.states.length - 1];
  matchLeaves(memory, art.leaves);
  var letters = lettersChanged(memory, art);
  findPlaces(art, letters);
  var changed = [];
  for (var l in letters) if (letters.hasOwnProperty(l) && letters[l].changed.length > 0) changed.push(letters[l]);
  var ways = waysHome(art, changed, isFitting);
  giveAway(art, changed);
  noteUnread(memory, art, changed);
  if (isFitting) scaleEach(art, changed);
  // What was away after an undo goes home as soon as something else is done
  var indexes = indexesOf(art.ids);
  for (var id in last ? last.away : {}) {
    var index = last.away.hasOwnProperty(id) ? indexNamed(indexes, id) : -1;
    if (index >= 0 && !ways[index]) ways[index] = last.away[id];
  }
  var hasWays = false;
  for (var w in ways) if (ways.hasOwnProperty(w)) hasWays = true;
  if (hasWays) {
    keepArtwork(art, ways);
    moveArtwork(art, ways);
  }
  return art;
}

// Letters that the user has drawn on are `unread` until the panel has them. What it
// draws meanwhile comes from the letter as it was, and must not take their place.
function noteUnread(memory, art, changed) {
  var last = memory.states[memory.states.length - 1];
  // What was there before anybody looked is read for the first time
  if (!last && !memory.hasDrawn) return;
  var found = [];
  for (var i = 0; i < art.leaves.length; i++) {
    var leaf = art.leaves[i];
    if (leaf.was) found.push(leaf.was);
    var home = leaf.owner >= 0 ? art.ids[leaf.owner] : "";
    if (home && !leaf.isOurs && (!leaf.was || leaf.was.home !== home)) memory.unread[home] = true;
  }
  for (var c = 0; c < changed.length; c++) memory.unread[art.ids[changed[c].index]] = true;
  // Paths that are gone, unless Ductus has drawn others for them
  if (last) noteDifferences(memory, last.leaves, found);
}

/** Marks the letters of leaves that only one of two states has as `unread`. States share what they have in common. */
function noteDifferences(memory, before, after) {
  function note(leaves, isMarked) {
    for (var i = 0; i < leaves.length; i++) {
      if (leaves[i].isMarked !== isMarked && leaves[i].home && !memory.drawnBoards[leaves[i].home]) memory.unread[leaves[i].home] = true;
    }
  }
  function mark(leaves, isMarked) {
    for (var i = 0; i < leaves.length; i++) leaves[i].isMarked = isMarked;
  }
  mark(before, true);
  note(after, true);
  mark(before, false);
  mark(after, true);
  note(before, true);
  mark(after, false);
}

function isUnread(id) {
  return homesInUse().unread[id] === true;
}

/** The panel has the letter of an artboard as it is there, or has drawn it. */
function noteRead(id) {
  delete homesInUse().unread[id];
}

/** How far letters that were changed together have to go to be on their artboards, by the index of these. Their widths follow when `isFitting`. */
function waysHome(art, changed, isFitting) {
  var ways = {};
  var together = changesTogether(changed);
  for (var g = 0; g < together.length; g++) {
    var map = together[g].map;
    var letters = together[g].letters;
    if (isMove(map) && mayStay(letters, art)) {
      for (var o = 0; o < letters.length; o++) letters[o].isTogether = false;
      continue;
    }
    for (var m = 0; m < letters.length; m++) {
      var index = letters[m].index;
      var frame = art.frames[index];
      var width = frame.width;
      if (isFitting && letters[m].isWhole && !isMove(map) && Math.abs(map[1]) < 1e-4) {
        width *= Math.abs(map[0]);
        art.scaled[index] = { x: frame.x, width: width };
      }
      ways[index] = wayHome(map, letters[m], frame, width);
    }
  }
  return ways;
}

/** Parts that were moved off their letters go to those on whose artboards they are now. */
function giveAway(art, changed) {
  for (var c = 0; c < changed.length; c++) {
    var rect = art.rects[changed[c].index];
    if (changed[c].isTogether || isStillThere(changed[c], rect)) continue;
    for (var e = 0; e < changed[c].changed.length; e++) {
      var leaf = changed[c].changed[e];
      // Parts that were changed in different ways are looked at one by one
      if (!isResized(leaf) || gapBetween(boundsAtHome(leaf, changed[c]), rect) > 0) leaf.owner = leaf.place;
    }
  }
}

// Letters that were scaled at once, but each around a point of its own, as with
// Object > Transform > Transform Each: the box of each follows it.
function scaleEach(art, letters) {
  var own = [];
  for (var i = 0; i < letters.length; i++) {
    var map = letters[i].isTogether || !letters[i].isWhole ? null : mapOfLetter(letters[i].changed);
    if (map && !isMove(map) && Math.abs(map[1]) < 1e-4 && map[0] > 0) own.push({ index: letters[i].index, map: map });
  }
  own.sort(function (a, b) {
    return a.map[0] - b.map[0] || a.map[3] - b.map[3];
  });
  function isAlike(a, b) {
    return Boolean(a && b) && areNear([a.map[0], a.map[2], a.map[3]], [b.map[0], b.map[2], b.map[3]], 5e-3);
  }
  for (var k = 0; k < own.length; k++) {
    if (!isAlike(own[k], own[k - 1]) && !isAlike(own[k], own[k + 1])) continue;
    var frame = art.frames[own[k].index];
    art.scaled[own[k].index] = { x: mapped(own[k].map, [frame.x, frame.y])[0], width: own[k].map[0] * frame.width };
  }
}

/** Remembers how the document looks now, for the next change to be told from it. */
function keepArtwork(art, away) {
  var memory = homesInUse();
  // Whatever was being read may be gone, and what was looked at
  lastReading = null;
  if (looked && looked.walk.art !== art) looked = null;
  var state = { leaves: [], rects: [], ids: art.ids, away: {}, measures: copyOfMeasures(), isUndone: false };
  var hasSpots = art.leaves.length <= MOST_SPOTS;
  for (var i = 0; i < art.leaves.length; i++) {
    var leaf = art.leaves[i];
    var home = leaf.owner >= 0 ? art.ids[leaf.owner] : "";
    var was = leaf.was;
    if (was && was.home === home && areNear(was.bounds, leaf.bounds, MOVED / 4)) {
      state.leaves.push(was);
      continue;
    }
    if (!leaf.id) leaf.id = (was && was.id) || idOf(leaf.item);
    if (!leaf.spots && leaf.isPath && hasSpots) leaf.spots = spotsOf(leaf.item);
    leaf.was = { id: leaf.id, spots: hasSpots ? leaf.spots : null, bounds: leaf.bounds, home: home };
    leaf.spots = null;
    state.leaves.push(leaf.was);
  }
  for (var r = 0; r < art.rects.length; r++) state.rects.push(art.rects[r].slice(0));
  for (var index in away || {}) if (away.hasOwnProperty(index)) state.away[art.ids[index]] = away[index];
  memory.states.push(state);
  if (memory.states.length > STATES) memory.states.shift();
  memory.drawn = {};
  memory.drawnAt = {};
  memory.drawnBoards = {};
  memory.hasDrawn = false;
}

/** What Ductus itself has drawn for the letter of an artboard, which is no change by the user. */
function noteDrawing(id, items) {
  var memory = homesInUse();
  memory.hasDrawn = true;
  memory.drawnBoards[id] = true;
  for (var i = 0; i < items.length; i++) {
    var paths = [];
    collectPathItems(items[i], paths);
    for (var p = 0; p < paths.length; p++) {
      var bounds = paths[p].geometricBounds;
      var key = "_" + (idOf(paths[p]) || keyOf(bounds));
      memory.drawn[key] = id;
      memory.drawnAt[key] = bounds;
    }
  }
}
