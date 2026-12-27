#!/usr/bin/env node
// Copies the built panel, host script, manifest and icons into a clean CEP
// extension folder for packaging, without sourcemaps or .debug.
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const target = resolve(process.cwd(), process.argv[2] ?? "build/cep/com.artofufuk.ductus");
const panelDist = join(root, "packages", "panel", "dist");

if (!existsSync(join(panelDist, "index.html"))) {
  console.error("stage-cep: packages/panel/dist/index.html is missing. Run `npm run build` first.");
  process.exit(1);
}

rmSync(target, { recursive: true, force: true });
mkdirSync(join(target, "CSXS"), { recursive: true });
mkdirSync(join(target, "host"), { recursive: true });

cpSync(join(root, "cep", "CSXS", "manifest.xml"), join(target, "CSXS", "manifest.xml"));
cpSync(join(root, "cep", "icons"), join(target, "icons"), { recursive: true });
cpSync(join(root, "packages", "host-jsx", "dist", "index.jsx"), join(target, "host", "index.jsx"));
cpSync(panelDist, join(target, "client"), {
  recursive: true,
  filter: (source) => !source.endsWith(".map"),
});

for (const name of ["LICENSE", "NOTICE"]) cpSync(join(root, name), join(target, name));

console.log(`stage-cep: staged extension in ${target}`);
