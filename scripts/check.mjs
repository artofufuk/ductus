#!/usr/bin/env node
// Everything that has to be right before the code goes anywhere: boundaries,
// names, the embedded wasm, the build, types and tests. What does not wait for
// something else runs at the same time. Only what fails is shown, and how many
// tests were skipped.
import { spawn } from "node:child_process";
import { readdirSync } from "node:fs";
import { availableParallelism } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const npm = (name, script) => ["npm", "run", "--silent", script, `--workspace=@ductus/${name}`];
const tests = (name, folder, pattern) => {
  const directory = join("packages", name, folder);
  return { name: `tests of ${name}`, command: () => ["node", "--test", "--test-reporter=spec", ...readdirSync(join(root, directory)).filter((file) => file.endsWith(pattern)).map((file) => join(directory, file))] };
};
const TYPESCRIPT = ["native-core", "compiler", "font-engine", "mcp-server"];

/** Steps after one another, each a group that runs at once. Packages are built after those that they use, and tests read what was built. */
const STEPS = [
  [
    { name: "boundaries", command: () => ["node", "scripts/check-boundaries.mjs"] },
    { name: "project", command: () => ["node", "scripts/check-project.mjs"] },
    { name: "embedded wasm", command: () => npm("native-core", "check:wasm") },
  ],
  ...["shared", "native-core", "compiler", "font-engine"].map((name) => [{ name: `build of ${name}`, command: () => npm(name, "build") }]),
  ["mcp-server", "host-jsx", "panel"].map((name) => ({ name: `build of ${name}`, command: () => npm(name, "build") })).concat({ name: "reading of fonts", command: () => ["node", "scripts/check-reading.mjs"] }),
  [...TYPESCRIPT.map((name) => tests(name, "dist/__tests__", ".test.js")), tests("host-jsx", "test", ".test.js"), tests("panel", "test", ".test.mjs")],
];

function run({ name, command }) {
  const [program, ...args] = command();
  const start = Date.now();
  return new Promise((resolve) => {
    // npm is a script on Windows
    const child = spawn(program, args, { cwd: root, shell: process.platform === "win32", env: { ...process.env, FORCE_COLOR: "0", NO_COLOR: "1" } });
    let output = "";
    for (const stream of [child.stdout, child.stderr]) stream.on("data", (data) => (output += data));
    child.on("error", (error) => resolve({ name, isFine: false, output: error.message, seconds: 0 }));
    child.on("close", (code) => resolve({ name, isFine: code === 0, output, seconds: Math.round((Date.now() - start) / 1000) }));
  });
}

const count = (output, what) => Number(new RegExp(`^(?:#|ℹ) ${what} (\\d+)\\r?$`, "m").exec(output)?.[1] ?? 0);

/** Of tests only those that failed, which the reporter repeats at the end. */
const reasonIn = (output) => output.slice(Math.max(0, output.indexOf("✖ failing tests:"))).trim();

let skipped = 0;
for (const group of STEPS) {
  const waiting = [...group];
  const failed = [];
  const work = async () => {
    for (let step = waiting.shift(); step; step = waiting.shift()) {
      const { name, isFine, output, seconds } = await run(step);
      const [passed, left] = [count(output, "pass"), count(output, "skipped")];
      skipped += left;
      console.log(`${isFine ? "ok    " : "FAILED"}  ${name}${passed ? `: ${passed} passed${left ? `, ${left} skipped` : ""}` : ""} (${seconds} s)`);
      if (!isFine) failed.push(`\n${name}\n${reasonIn(output)}`);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(4, availableParallelism())) }, work));
  if (failed.length > 0) {
    console.error(failed.join("\n"));
    process.exitCode = 1;
    break;
  }
}
if (skipped > 0 && !process.exitCode) console.log(`${skipped} tests were skipped. They need python3 with fonttools, brotli and uharfbuzz, or a build of glyphometry (CONTRIBUTING.md)`);
