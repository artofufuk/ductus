#!/usr/bin/env node
// Prints what the page of a release says: its installers and the section of
// CHANGELOG.md. Usage: node scripts/release-notes.mjs <installer>...
import { readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SYSTEMS = { "Ductus-macOS.pkg": "macOS", "Ductus-Windows.exe": "Windows" };

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const installers = process.argv.slice(2).map((path) => basename(path));
const unknown = installers.filter((name) => !SYSTEMS[name]);
if (installers.length === 0 || unknown.length > 0) {
  console.error(`release-notes: ${unknown.join(", ") || "no installer"}. Name ${Object.keys(SYSTEMS).join(" or ")}`);
  process.exit(1);
}

const [, section] = readFileSync(join(root, "CHANGELOG.md"), "utf8").split(/^(?=## )/m).map((part) => /^## (\S+)[^\n]*\n([\s\S]*)$/.exec(part)).find((own) => own?.[1] === version)?.slice(1) ?? [];
if (!section) {
  console.error(`release-notes: CHANGELOG.md has no section ${version}`);
  process.exit(1);
}

console.log(`${installers.length > 1 ? "Installers" : "Installer"} for Adobe Illustrator 2021 to 2027:

${installers.map((name) => `- ${SYSTEMS[name]}: \`${name}\``).join("\n")}

Restart Illustrator after installing and open \`Window > Extensions > Ductus\`. A newer installer replaces an earlier one in place.

${section.trim()}`);
