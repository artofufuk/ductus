#!/usr/bin/env node
// Checks what no compiler does:
//
//   - every package, the CEP manifest and the C++ projects have the version of
//     the root package.json, and the changelog has a section for it;
//   - TypeScript modules are named in kebab case, React components in Pascal
//     case and C++ files in snake case;
//   - relative links in the documentation, and the paths of this repository
//     that it names in code, lead to something.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(join(root, path), "utf8");
const listed = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { cwd: root, encoding: "utf8" });
const files = listed.split("\n").filter((path) => path && existsSync(join(root, path)));
const problems = [];

const { version } = JSON.parse(read("package.json"));
const VERSIONS = [
  [/^packages\/[^/]+\/package\.json$/, /"version": "([^"]+)"/g],
  [/^cep\/CSXS\/manifest\.xml$/, /(?:ExtensionBundleVersion|<Extension Id="[^"]*" Version)="([^"]+)"/g],
  [/CMakeLists\.txt$/, /project\(\w+ VERSION ([\d.]+)/g],
];
for (const path of files) {
  for (const [applies, pattern] of VERSIONS) {
    if (!applies.test(path)) continue;
    const found = [...read(path).matchAll(pattern)].map(([, value]) => value);
    if (found.length === 0) problems.push(`${path}: has no version`);
    for (const value of found) if (value !== version) problems.push(`${path}: is version ${value}, not ${version}`);
  }
}
if (!read("CHANGELOG.md").includes(`\n## ${version}`)) problems.push(`CHANGELOG.md: has no section for ${version}`);

const NAMES = [
  [/\.(ts|mjs|js|jsx)$/, /^[a-z0-9]+(-[a-z0-9]+)*(\.(test|config|generated))?\.\w+$/, "kebab case"],
  [/\.tsx$/, /^([A-Z][A-Za-z0-9]*|[a-z0-9]+(-[a-z0-9]+)*)\.tsx$/, "Pascal case, or kebab case when it is no component"],
  [/\.(cpp|hpp|h|py)$/, /^[a-z0-9]+(_[a-z0-9]+)*\.\w+$/, "snake case"],
];
for (const path of files) {
  if (path.startsWith("packages/panel/")) continue; // its modules are still named in camel case
  for (const [applies, pattern, convention] of NAMES) {
    if (applies.test(path) && !pattern.test(basename(path))) problems.push(`${path}: should be named in ${convention}`);
  }
}

const isThere = (path) => existsSync(join(root, path));
for (const path of files.filter((file) => file.endsWith(".md"))) {
  const text = read(path);
  for (const [, target] of text.matchAll(/\]\(([^)#\s]+)(?:#[^)]*)?\)/g)) {
    if (!/^[a-z]+:/.test(target) && !isThere(join(dirname(path), target))) problems.push(`${path}: links to ${target}, which is not there`);
  }
  // Built files and folders are named too; they are there only after a build.
  for (const [, target] of text.matchAll(/(?<![\w/.-])((?:packages|scripts|docs|cep|examples)\/[\w./-]*\w)/g)) {
    if (!/\/(dist|build)(\/|$)/.test(target) && !isThere(target)) problems.push(`${path}: names ${target}, which is not there`);
  }
}

if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(`project: version ${version}, ${files.length} file names and the documentation's links are fine`);
