/** Answers as JSON, and keys that tell whether something changed. */

/** JSON that is written already. */
function Written(json) {
  this.json = json;
}

function stringify(val) {
  if (val === null || val === undefined) return "null";
  if (val instanceof Written) return val.json;
  var t = typeof val;
  if (t === "number") return isFinite(val) ? String(val) : "null";
  if (t === "boolean") return val ? "true" : "false";
  if (t === "string") {
    return (
      '"' +
      val
        .replace(/\\/g, "\\\\")
        .replace(/"/g, '\\"')
        .replace(/\n/g, "\\n")
        .replace(/\r/g, "\\r")
        .replace(/[\x00-\x1f]/g, " ") +
      '"'
    );
  }
  if (val instanceof Array) {
    var arr = [];
    for (var i = 0; i < val.length; i++) arr.push(stringify(val[i]));
    return "[" + arr.join(",") + "]";
  }
  var pairs = [];
  for (var k in val) {
    if (val.hasOwnProperty(k) && val[k] !== undefined) {
      pairs.push(stringify(k) + ":" + stringify(val[k]));
    }
  }
  return "{" + pairs.join(",") + "}";
}

/** A short text that changes with the numbers; a hundredth of a point counts, what is lost in saving does not. */
function keyOf(values) {
  var a = 7;
  var b = 11;
  for (var i = 0; i < values.length; i++) {
    var v = Math.round(Number(values[i] || 0) * 100);
    a = (a * 31 + v + 1e12) % 2147483647;
    b = (b * 37 + v + 1e12) % 2147483629;
  }
  return a.toString(36) + b.toString(36);
}

function ok(result) {
  return stringify({ ok: true, result: result });
}

function fail(error) {
  if (error && (error.message === TOO_MANY || error.message === NO_ROOM)) return stringify({ ok: false, error: error.message });
  var line = error && typeof error === "object" && error.line ? " (line " + error.line + ")" : "";
  return stringify({ ok: false, error: String(error) + line });
}
