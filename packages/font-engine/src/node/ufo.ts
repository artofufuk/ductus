/** UFO and designspace sources on disk. */
import disk from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import type { FontProject } from "@ductus/shared";
import { includesOf } from "../import/includes.js";
import { filesOfSource, leftOutWarning } from "../import/source-files.js";
import { designspaceSources, isNearDesignspace, mayReadSource } from "../ufo/designspace.js";
import { parseDesignspace, parseUfo, serializeUfoSources } from "../ufo/index.js";

export interface UfoSources {
  designspacePath: string;
  /** One directory per master, in the project's order. */
  ufoDirs: string[];
}

/** Writes a FontProject's UFO v3 master directories and `.designspace` manifest to disk. */
export async function writeUfoSources(project: FontProject, outputDir: string): Promise<UfoSources> {
  await fs.mkdir(outputDir, { recursive: true });
  let designspacePath = "";
  const ufoDirs = new Set<string>();
  for (const [relativePath, text] of serializeUfoSources(project)) {
    const file = path.join(outputDir, relativePath);
    if (file.endsWith(".designspace")) designspacePath = file;
    else ufoDirs.add(path.join(outputDir, relativePath.split("/")[0]));
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, text, "utf8");
  }
  return { designspacePath, ufoDirs: [...ufoDirs] };
}

const onDisk = { readText: (file: string) => disk.readFileSync(file, "utf8"), realPath: (file: string) => disk.realpathSync(file) };

const UFO_FILES = /\.(plist|glif|fea)$/;

/** The source files under `directory`, by path relative to it. */
async function readSourceFiles(directory: string, warnings: string[]): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  const leftOut: string[] = [];
  for (const own of filesOfSource(directory, disk, (link) => leftOut.push(link))) {
    if (UFO_FILES.test(own)) files.set(own, await fs.readFile(path.join(directory, own), "utf8"));
  }
  warnings.push(...leftOutWarning(path.basename(directory), leftOut));
  return files;
}

/** Reads a UFO v3 directory from disk into a single-master FontProject. What was not read goes into `warnings`. */
export async function readUfoDirectory(ufoDir: string, warnings: string[] = []): Promise<FontProject> {
  const whole = path.resolve(ufoDir);
  return parseUfo(await readSourceFiles(ufoDir, warnings), { warnings, resolveInclude: includesOf(whole, whole, onDisk) });
}

/** Reads a Designspace 5.0 file and all referenced UFO directories from disk into a FontProject. What was not read goes into `warnings`. */
export async function readDesignspace(designspacePath: string, warnings: string[] = []): Promise<FontProject> {
  const xml = await fs.readFile(designspacePath, "utf8");
  const baseDir = path.resolve(path.dirname(designspacePath));
  const realBase = await fs.realpath(baseDir);
  const ufos = new Map<string, Map<string, string>>();
  for (const filename of designspaceSources(xml)) {
    if (!mayReadSource(filename)) {
      throw new Error(`Designspace source '${filename}' escapes its folder`);
    }
    const resolved = path.resolve(baseDir, filename);
    const realResolved = await fs.realpath(resolved);
    if (!isNearDesignspace(realBase, realResolved)) {
      throw new Error(`Designspace source '${filename}' escapes its folder`);
    }
    ufos.set(filename, await readSourceFiles(resolved, warnings));
  }
  const resolvers = new Map([...ufos.keys()].map((name) => [name, includesOf(path.resolve(baseDir, name), baseDir, onDisk)]));
  const resolveInclude = (ufo: string, from: string, target: string) => resolvers.get(ufo)?.(from, target) ?? null;
  const opened = parseDesignspace(xml, ufos, { resolveInclude });
  warnings.push(...opened.warnings);
  return opened.project;
}

/** @deprecated Use `writeUfoSources(project, outputDir)` instead. */
export async function exportProjectToUfo(
  project: FontProject,
  outputDir: string
): Promise<{ ufoDir: string; designspacePath: string; glyphCount: number }> {
  const { designspacePath, ufoDirs } = await writeUfoSources(project, outputDir);
  return { ufoDir: ufoDirs[0] ?? outputDir, designspacePath, glyphCount: Object.keys(project.glyphs).length };
}
