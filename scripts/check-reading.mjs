#!/usr/bin/env node
// Type-checks the code that reads fonts as if every element of a list could be
// missing (`noUncheckedIndexedAccess`). A file from elsewhere may be damaged or
// end too soon, and what is not there has to be said, not computed with. For
// all other code this would be thousands of checks that nobody needs.
import { readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const folder = join(root, "packages", "compiler");
/** Files and folders of the compiler that read. */
const READERS = ["read/", "binary.ts"];

const { config } = ts.parseConfigFileTextToJson("tsconfig.json", readFileSync(join(folder, "tsconfig.json"), "utf8"));
const { options, fileNames } = ts.parseJsonConfigFileContent(config, ts.sys, folder);
const files = fileNames.filter((file) => READERS.some((reader) => relative(join(folder, "src"), file).replaceAll("\\", "/").startsWith(reader)));
const program = ts.createProgram(files, { ...options, noEmit: true, noUncheckedIndexedAccess: true });
const problems = files.flatMap((file) => program.getSemanticDiagnostics(program.getSourceFile(file)));
if (problems.length > 0) {
  console.error(ts.formatDiagnostics(problems, { getCurrentDirectory: () => root, getCanonicalFileName: (file) => file, getNewLine: () => "\n" }));
  process.exit(1);
}
console.log(`reading: ${files.length} files that read fonts check what may be missing`);
