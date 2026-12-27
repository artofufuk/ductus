#!/usr/bin/env node
// Checks how the packages and their modules may depend on each other:
//
//   - a package imports only the ones below it in LAYERS, through their entry
//     points, and lists them in its package.json;
//   - packages that run in the Illustrator panel do not use Node built-ins,
//     apart from tests and @ductus/font-engine/node;
//   - no module imports itself, directly or through others.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
/** From the bottom up. */
const LAYERS = ["shared", "native-core", "compiler", "font-engine", "mcp-server"];
const BROWSER_SAFE = new Set(["shared", "native-core", "compiler", "font-engine"]);
const NEEDS_NODE = /^(node|__tests__)[\\/]/;
/** `import type` and `export type` are gone once compiled, so they cannot make a cycle or load anything. */
const IMPORT = /^\s*(?:import|export)\s+(type\s)?[^"';]*?from\s*"([^"]+)"|^\s*import\s*"([^"]+)"/gm;

const problems = [];
/** Imports that exist at run time, by path of the importing module. */
const graph = new Map();

for (const [layer, name] of LAYERS.entries()) {
  const source = join(root, "packages", name, "src");
  const { dependencies = {} } = JSON.parse(readFileSync(join(source, "../package.json"), "utf8"));
  const files = readdirSync(source, { recursive: true }).filter((file) => file.endsWith(".ts"));
  for (const file of files) {
    const path = join(source, file);
    const imports = [...readFileSync(path, "utf8").matchAll(IMPORT)];
    const report = (message) => problems.push(`${relative(root, path)}: ${message}`);
    const local = [];
    for (const [, isType, from, bare] of imports) {
      const specifier = from ?? bare;
      if (specifier.startsWith(".")) {
        const target = join(dirname(path), specifier).replace(/\.js$/, ".ts");
        if (relative(source, target).startsWith("..")) report(`imports ${specifier} from another package`);
        if (!isType) local.push(target);
        continue;
      }
      if (specifier.startsWith("node:") && BROWSER_SAFE.has(name) && !NEEDS_NODE.test(file)) {
        report(`imports ${specifier}, but has to run in the panel`);
      }
      const [, other, entry] = /^@ductus\/([^/]+)(\/.*)?$/.exec(specifier) ?? [];
      if (other === undefined) continue;
      if (LAYERS.indexOf(other) >= layer || !LAYERS.includes(other)) report(`imports ${specifier}, which is not below ${name}`);
      if (!(`@ductus/${other}` in dependencies)) report(`imports ${specifier}, which package.json does not list`);
      if (entry === "/node" && BROWSER_SAFE.has(name) && !NEEDS_NODE.test(file)) report(`imports ${specifier}, but has to run in the panel`);
    }
    graph.set(path, local);
  }
}

const done = new Set();
function findCycles(path, trail) {
  const start = trail.indexOf(path);
  if (start >= 0) {
    problems.push(`import cycle: ${[...trail.slice(start), path].map((file) => relative(root, file)).join(" -> ")}`);
    return;
  }
  if (done.has(path)) return;
  for (const next of graph.get(path) ?? []) findCycles(next, [...trail, path]);
  done.add(path);
}
for (const path of graph.keys()) findCycles(path, []);

if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(`boundaries: ${graph.size} modules in ${LAYERS.length} packages are fine`);
