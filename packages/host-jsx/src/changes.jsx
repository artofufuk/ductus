/**
 * What was done to letters, told from where some of their points were and are:
 * a map [a, b, c, d, x, y] that takes (x0, y0) to (a x0 + c y0 + x, b x0 + d y0 + y).
 * Letters that were scaled, slanted or turned together have one map in common.
 */

/** How far a point may be from where a change of several letters would have it. */
var FITS = 0.06;

/** More kinds of changes than this at once are looked at letter by letter. */
var MOST_CHANGES = 6;

/** Three points of a path that are far apart, which say how it was turned or slanted. */
function spotsOf(item) {
  var points = item.pathPoints;
  var count = points.length;
  return [points[0].anchor, points[Math.floor(count / 3)].anchor, points[Math.floor((2 * count) / 3)].anchor];
}

function areNear(a, b, limit) {
  if (a === b) return true;
  for (var i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > limit) return false;
  return true;
}

/** The map [a, b, c, d, x, y] that takes three points to three others; null when they are on a line. */
function mapOf(from, to) {
  var ux = from[1][0] - from[0][0];
  var uy = from[1][1] - from[0][1];
  var vx = from[2][0] - from[0][0];
  var vy = from[2][1] - from[0][1];
  var area = ux * vy - uy * vx;
  if (Math.abs(area) < 1e-3 * (ux * ux + uy * uy + vx * vx + vy * vy)) return null;
  var map = [];
  for (var i = 0; i < 2; i++) {
    var u = to[1][i] - to[0][i];
    var v = to[2][i] - to[0][i];
    map[i] = (u * vy - v * uy) / area;
    map[i + 2] = (v * ux - u * vx) / area;
  }
  map[4] = to[0][0] - map[0] * from[0][0] - map[2] * from[0][1];
  map[5] = to[0][1] - map[1] * from[0][0] - map[3] * from[0][1];
  return map;
}

function mapped(map, point) {
  return [map[0] * point[0] + map[2] * point[1] + map[4], map[1] * point[0] + map[3] * point[1] + map[5]];
}

/** Whether `map` only moves. */
function isMove(map) {
  return Math.abs(map[0] - 1) < 1e-4 && Math.abs(map[3] - 1) < 1e-4 && Math.abs(map[1]) < 1e-4 && Math.abs(map[2]) < 1e-4;
}

function isUpright(map) {
  return map[0] > 0 && map[3] > 0 && Math.abs(map[1]) < 1e-4 && Math.abs(map[2]) < 1e-4;
}

function fitsAll(map, pairs, limit) {
  for (var i = 0; i < pairs.length; i++) if (!areNear(mapped(map, pairs[i][0]), pairs[i][1], limit)) return false;
  return true;
}

/** The most exact map for many points: from three that are as far apart as they come. */
function widestMap(pairs) {
  var a = pairs[0];
  var b = a;
  var c = a;
  var most = -1;
  var i;
  for (i = 0; i < pairs.length; i++) {
    var far = Math.pow(pairs[i][0][0] - a[0][0], 2) + Math.pow(pairs[i][0][1] - a[0][1], 2);
    if (far > most) {
      most = far;
      b = pairs[i];
    }
  }
  most = -1;
  for (i = 0; i < pairs.length; i++) {
    var area = Math.abs((b[0][0] - a[0][0]) * (pairs[i][0][1] - a[0][1]) - (b[0][1] - a[0][1]) * (pairs[i][0][0] - a[0][0]));
    if (area > most) {
      most = area;
      c = pairs[i];
    }
  }
  return mapOf([a[0], b[0], c[0]], [a[1], b[1], c[1]]);
}

/** The corners of a leaf before and after its change, which say as much as its points unless it was turned, slanted or mirrored. */
function cornersOf(leaf) {
  var was = leaf.was.bounds;
  var is = leaf.bounds;
  return [[[was[0], was[1]], [is[0], is[1]]], [[was[2], was[1]], [is[2], is[1]]], [[was[0], was[3]], [is[0], is[3]]]];
}

/** Points of a leaf before and after its change, null when they are not known. */
function pointsOf(leaf) {
  if (!leaf.isPath || !leaf.was.spots) return null;
  var was = leaf.was.spots;
  leaf.spots = spotsOf(leaf.item);
  return [[was[0], leaf.spots[0]], [was[1], leaf.spots[1]], [was[2], leaf.spots[2]]];
}

/** Those pairs of points of the leaves that `map` takes to where they are; null when it is not what happened to one of them. */
function pairsThatFit(map, changed, limit) {
  var pairs = [];
  for (var i = 0; i < changed.length; i++) {
    var leaf = changed[i];
    if (leaf.points && fitsAll(map, leaf.points, limit)) pairs.push(leaf.points[0], leaf.points[1], leaf.points[2]);
    // The points may have been edited since they were noted
    else if (isUpright(map) && fitsAll(map, leaf.corners, limit)) pairs.push(leaf.corners[0], leaf.corners[1], leaf.corners[2]);
    else return null;
  }
  return pairs;
}

/** What happened to all that changed of one letter, null when it was more than one thing. */
function mapOfLetter(changed) {
  var points = [];
  var corners = [];
  for (var i = 0; i < changed.length; i++) {
    points = points.concat(changed[i].points || changed[i].corners);
    corners = corners.concat(changed[i].corners);
  }
  var map = widestMap(points);
  if (map && pairsThatFit(map, changed, FITS)) return map;
  map = widestMap(corners);
  return map && pairsThatFit(map, changed, FITS) ? map : null;
}

function sizeOf(changed) {
  var size = 1;
  for (var i = 0; i < changed.length; i++) {
    var was = changed[i].was.bounds;
    size = Math.max(size, was[2] - was[0], was[1] - was[3]);
  }
  return size;
}

// Letters that were changed together: [{ map, letters }], two or more letters in
// each. What is left was changed by itself.
function changesTogether(letters) {
  // The largest tell most exactly what happened to all of them
  var open = letters.slice(0).sort(function (a, b) {
    return sizeOf(b.changed) - sizeOf(a.changed);
  });
  var found = [];
  for (var i = 0, tries = 0; i < open.length && tries < MOST_CHANGES; i++) {
    if (open[i].isTogether) continue;
    tries++;
    var rough = mapOfLetter(open[i].changed);
    if (!rough) continue;
    var from = open[i].changed[0].was.bounds;
    var size = sizeOf(open[i].changed);
    var members = [];
    var pairs = [];
    for (var o = 0; o < open.length; o++) {
      if (open[o].isTogether) continue;
      var at = open[o].changed[0].was.bounds;
      var away = Math.abs(at[0] - from[0]) + Math.abs(at[1] - from[1]);
      var own = pairsThatFit(rough, open[o].changed, FITS + (0.01 * away) / size);
      if (!own) continue;
      members.push(open[o]);
      for (var p = 0; p < own.length; p++) pairs.push(own[p]);
    }
    var map = members.length > 1 ? widestMap(pairs) : null;
    if (!map || !fitsAll(map, pairs, FITS)) continue;
    for (var m = 0; m < members.length; m++) members[m].isTogether = true;
    found.push({ map: map, letters: members });
  }
  return found;
}

// How far a letter has to go to be on its artboard as before, only larger, turned
// or slanted: { x, y }. A whole letter stays on its baseline and in the middle of
// its width, which is `width` points now; parts of one stay where they were.
function wayHome(map, letter, frame, width) {
  var old = [];
  for (var i = 0; i < letter.changed.length; i++) old.push(letter.changed[i].was.bounds);
  var box = unionOf(old);
  var away = letter.away;
  var fixed = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
  var goal = [fixed[0] + away.x, fixed[1] + away.y];
  if (letter.isWhole && Math.abs(map[1]) < 1e-4) {
    fixed[0] = frame.x + frame.width / 2 - away.x;
    goal[0] = frame.x + width / 2;
    if (map[3] > 0) {
      fixed[1] = frame.y - away.y;
      goal[1] = frame.y;
    }
  }
  var now = mapped(map, fixed);
  return { x: goal[0] - now[0], y: goal[1] - now[1] };
}
