/** UFO and designspace sources on disk. */
import fs from "node:fs/promises";
import path from "node:path";
import type { FontProject } from "@ductus/shared";
import { designspaceSources } from "../ufo/designspace.js";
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

const UFO_FILES = /\.(plist|glif|fea)$/;

/** The source files under `directory`, by path relative to it. */
async function readSourceFiles(directory: string): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  const visit = async (prefix: string) => {
    for (const entry of await fs.readdir(path.join(directory, prefix), { withFileTypes: true })) {
      const relativePath = prefix + entry.name;
      if (entry.isDirectory()) await visit(`${relativePath}/`);
      else if (UFO_FILES.test(entry.name)) files.set(relativePath, await fs.readFile(path.join(directory, relativePath), "utf8"));
    }
  };
  await visit("");
  return files;
}

/** Reads a UFO v3 directory from disk into a single-master FontProject. */
export async function readUfoDirectory(ufoDir: string): Promise<FontProject> {
  return parseUfo(await readSourceFiles(ufoDir));
}

/** Reads a Designspace 5.0 file and all referenced UFO directories from disk into a FontProject. */
export async function readDesignspace(designspacePath: string): Promise<FontProject> {
  const xml = await fs.readFile(designspacePath, "utf8");
  const baseDir = path.resolve(path.dirname(designspacePath));
  const ufos = new Map<string, Map<string, string>>();
  for (const filename of designspaceSources(xml)) {
    const resolved = path.resolve(baseDir, filename);
    const rel = path.relative(baseDir, resolved);
    if (rel.startsWith("..") || path.isAbsolute(rel)) {
      throw new Error(`Designspace source '${filename}' escapes its folder`);
    }
    ufos.set(filename, await readSourceFiles(resolved));
  }
  return parseDesignspace(xml, ufos);
}

/** @deprecated Use `writeUfoSources(project, outputDir)` instead. */
export async function exportProjectToUfo(
  project: FontProject,
  outputDir: string
): Promise<{ ufoDir: string; designspacePath: string; glyphCount: number }> {
  const { designspacePath, ufoDirs } = await writeUfoSources(project, outputDir);
  return { ufoDir: ufoDirs[0] ?? outputDir, designspacePath, glyphCount: Object.keys(project.glyphs).length };
}
