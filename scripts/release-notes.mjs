#!/usr/bin/env node
// Prints what the page of a release says: its installers with their checksums,
// and the section of CHANGELOG.md. Usage: node scripts/release-notes.mjs <installer>...
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SYSTEMS = { "Ductus-macOS.pkg": "macOS", "Ductus-Windows.exe": "Windows" };
/** The installers have no developer certificate, for which both systems stop them at first. */
const OPENING = {
  "Ductus-macOS.pkg": "macOS says that it could not verify the package. Click Done, open System Settings > Privacy & Security, and click Open Anyway next to its name.",
  "Ductus-Windows.exe": "Windows may say that it protected your PC. Click More info, then Run anyway.",
};

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const paths = process.argv.slice(2);
const installers = paths.map((path) => basename(path));
const unknown = installers.filter((name) => !SYSTEMS[name]);
if (installers.length === 0 || unknown.length > 0) {
  console.error(`release-notes: ${unknown.join(", ") || "no installer"}. Name ${Object.keys(SYSTEMS).join(" or ")}`);
  process.exit(1);
}

const [, found] = readFileSync(join(root, "CHANGELOG.md"), "utf8").split(/^(?=## )/m).map((part) => /^## (\S+)[^\n]*\n([\s\S]*)$/.exec(part)).find((own) => own?.[1] === version)?.slice(1) ?? [];
if (!found) {
  console.error(`release-notes: CHANGELOG.md has no section ${version}`);
  process.exit(1);
}

// The page of a release is not in the folder that these links begin in
const section = found.replace(/\]\((?!https?:|#)([^)]+)\)/g, `](https://github.com/artofufuk/ductus/blob/v${version}/$1)`);

/** Read from the files that are published, so that nobody copies a wrong one. */
const checksums = paths.map((path) => {
  try {
    return `${createHash("sha256").update(readFileSync(path)).digest("hex")}  ${basename(path)}`;
  } catch (error) {
    console.error(`release-notes: ${path} cannot be read (${error.code}). The page has the checksums of the installers, so give their real paths`);
    process.exit(1);
  }
});

// What the version is about comes first: the panel shows the beginning in its notice of a new version
const [about, ...parts] = section.trim().split(/^(?=### )/m);
const opening = about.trim() && !about.startsWith("- ") ? `${about.trim()}\n\n` : "";
const changes = opening ? parts.join("") : section.trim();

console.log(`${opening}${installers.length > 1 ? "Installers" : "Installer"} for Adobe Illustrator 2021 to 2027:

${installers.map((name) => `- ${SYSTEMS[name]}: \`${name}\`. ${OPENING[name]}`).join("\n")}

Restart Illustrator after installing and open \`Window > Extensions > Ductus\`. A newer installer replaces an earlier one in place.

${changes.trim()}

### checksums

SHA-256 of the installers, for whoever wants to compare a download. \`shasum -a 256 Ductus-macOS.pkg\` on a Mac and \`Get-FileHash Ductus-Windows.exe\` in PowerShell print that of a file. GitHub shows the same next to each file.

\`\`\`
${checksums.join("\n")}
\`\`\``);
