#!/usr/bin/env node
// Puts the files of src/ into the one script that Illustrator runs, dist/index.jsx.
// ExtendScript has no modules: all files share one closure, so that a function
// can call those of every other file.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const path = (relative) => fileURLToPath(new URL(relative, import.meta.url));

/** In the order in which they run when the script is loaded. */
const FILES = ["answers", "documents", "colors", "paths", "layers", "guides", "belongings", "artwork", "looking", "changes", "homes", "placement", "chart", "reflow", "drawing", "reading", "metadata", "specimens"];

export function bundle() {
  const indented = (text) => text.replace(/^(?=.)/gm, "  ");
  const parts = FILES.map((name) => indented(readFileSync(path(`../src/${name}.jsx`), "utf8").trimEnd()));
  const body = parts.join("\n\n");
  const buildId = createHash("sha256").update(body).digest("hex").slice(0, 12);
  return `/**
 * The part of Ductus that runs inside Illustrator, as ExtendScript (ES3).
 *
 * It reads paths in the drawing schema that glyphometry uses (origin,
 * unitsPerPoint, yDown, paths[].pathPoints[]), draws metric guides, makes one
 * artboard per glyph, and writes contours back. The panel calls it through
 * evalScript; every method returns JSON, { ok, result } or { ok, error }.
 *
 * Made by packages/host-jsx/scripts/build.mjs from the files in src/.
 */
var DuctusHost;
if (typeof DuctusHost === "undefined" || !DuctusHost || DuctusHost.__build !== "${buildId}") {
  DuctusHost = (function () {
    var host = { __build: "${buildId}" };

    /** Makes methods callable by the panel. Every call starts afresh, for the document that is in front then. */
    function expose(methods) {
      function asCall(method) {
        return function (opts) {
          guidesSeen = null;
          if (looked) looked.isNow = false;
          return method(opts);
        };
      }
      for (var name in methods) if (methods.hasOwnProperty(name)) host[name] = asCall(methods[name]);
    }

${indented(body)}

    return host;
  })();
}
`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  mkdirSync(path("../dist"), { recursive: true });
  writeFileSync(path("../dist/index.jsx"), bundle());
}
