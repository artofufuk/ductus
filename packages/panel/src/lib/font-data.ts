import type { FontProject } from "@ductus/shared";
import { withoutDrawings } from "@ductus/font-engine";
import { nodeModule } from "./node";

interface Zlib {
  deflateRawSync: (data: string) => { toString: (encoding: "base64") => string };
  inflateRawSync: (data: unknown) => { toString: (encoding: "utf8") => string };
}

/** Marks data that is compressed. Without Node, and before it was compressed, it is a URI component. */
const COMPRESSED = "z:";

/**
 * What a document keeps for the panel: kerning, groups, features, names, metrics
 * keys, anchors, composites and other masters. The drawings are on the artboards.
 * Illustrator is slow with long metadata, so it is compressed to about a tenth.
 */
export function encodeFontData(project: FontProject): string {
  return encodeProject(withoutDrawings(project));
}

/** The whole font, drawings included, for a copy outside of the document. */
export function encodeProject(project: FontProject): string {
  const json = JSON.stringify(project);
  const zlib = nodeModule<Zlib>("zlib");
  return zlib ? COMPRESSED + zlib.deflateRawSync(json).toString("base64") : encodeURIComponent(json);
}

function decompress(base64: string): string {
  const zlib = nodeModule<Zlib>("zlib");
  const buffer = nodeModule<{ Buffer: { from: (data: string, encoding: "base64") => unknown } }>("buffer");
  if (!zlib || !buffer) throw new Error("Compressed font data needs Node.");
  return zlib.inflateRawSync(buffer.Buffer.from(base64, "base64")).toString("utf8");
}

/** The project of encodeFontData() or encodeProject(), or null for a document that has none. */
export function decodeFontData(data: string): FontProject | null {
  if (!data) return null;
  try {
    const json = data.startsWith(COMPRESSED) ? decompress(data.slice(COMPRESSED.length)) : decodeURIComponent(data);
    const project = JSON.parse(json) as FontProject;
    return project?.schemaVersion === "1.0" && project.glyphs && project.metrics ? project : null;
  } catch {
    return null;
  }
}
