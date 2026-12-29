import type { FontProject, GlyphData } from "@ductus/shared";
import { GLYPHS_PER_PART, packGlyphs, packProject, unpackGlyphs, unpackProject, withoutDrawings } from "@ductus/font-engine";
import { isEqualGlyph } from "./is-equal";
import { nodeModule } from "./node";

interface Zlib {
  deflateRawSync: (data: string) => { toString: (encoding: "base64") => string };
  inflateRawSync: (data: unknown) => { toString: (encoding: "utf8") => string };
}

/** Marks data that is compressed. Without Node, and before it was compressed, it is a URI component. */
const COMPRESSED = "z:";
/** Marks that of a large font: parts that are compressed one by one, with a semicolon between them. */
const IN_PARTS = "zp:";
const SEPARATOR = ";";
/**
 * From here on a font is kept in parts. As one text, that of a Chinese font took
 * five seconds for every edit and was 62 MB for Illustrator to swallow at once.
 */
export const LARGE_FONT = 2000;

export const isLargeFont = (project: FontProject): boolean => Object.keys(project.glyphs).length >= LARGE_FONT;

function compress(text: string): string {
  const zlib = nodeModule<Zlib>("zlib");
  return zlib ? zlib.deflateRawSync(text).toString("base64") : encodeURIComponent(text);
}

function decompress(data: string): string {
  const zlib = nodeModule<Zlib>("zlib");
  const buffer = nodeModule<{ Buffer: { from: (data: string, encoding: "base64") => unknown } }>("buffer");
  if (!zlib || !buffer) throw new Error("Compressed font data needs Node.");
  return zlib.inflateRawSync(buffer.Buffer.from(data, "base64")).toString("utf8");
}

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
  if (isLargeFont(project)) return joinParts([...packProject(project)].map(compress));
  const json = JSON.stringify(project);
  return nodeModule<Zlib>("zlib") ? COMPRESSED + compress(json) : encodeURIComponent(json);
}

/** `stamp` tells the host which parts it has, so that it takes single ones only for the font that they belong to. */
const joinParts = (parts: readonly string[], stamp = ""): string => IN_PARTS + [stamp, ...parts].join(SEPARATOR);

/** The project of encodeFontData() or encodeProject(), or null for a document that has none. */
export function decodeFontData(data: string): FontProject | null {
  if (!data) return null;
  try {
    if (data.startsWith(IN_PARTS)) return unpackProject(textsOf(data));
    const json = data.startsWith(COMPRESSED) ? decompress(data.slice(COMPRESSED.length)) : decodeURIComponent(data);
    const project = JSON.parse(json) as FontProject;
    return project?.schemaVersion === "1.0" && project.glyphs && project.metrics ? project : null;
  } catch {
    return null;
  }
}

function* textsOf(data: string): Generator<string> {
  // After the stamp
  for (let at = data.indexOf(SEPARATOR) + 1; at > 0 && at <= data.length; ) {
    const end = data.indexOf(SEPARATOR, at);
    yield decompressed(data.slice(at, end < 0 ? data.length : end));
    if (end < 0) return;
    at = end + 1;
  }
}

interface Part {
  glyphs: GlyphData[];
  text: string;
}

export type Rest = () => Promise<void>;

/** The parts of a large font, of which only those that changed are made again. */
export class FontParts {
  private head = "";
  private headOf: FontProject | null = null;
  private parts: Part[] = [];
  /** The part that each glyph is in. It stays there, so that adding or deleting one does not move the others. */
  private placeOf = new Map<string, number>();
  /** What the document has: the stamp and the parts, the head first. */
  private saved: { stamp: string; texts: string[] } | null = null;

  /** The font in the data of a document, and its parts. Null for data that is not in parts. */
  static async read(data: string, rest: Rest): Promise<{ project: FontProject; parts: FontParts } | null> {
    if (!data.startsWith(IN_PARTS)) return null;
    const [stamp, ...texts] = data.slice(IN_PARTS.length).split(SEPARATOR);
    const own = new FontParts();
    const project = unpackProject([decompressed(texts[0])]);
    if (!project) return null;
    for (const [place, text] of texts.slice(1).entries()) {
      const glyphs = unpackGlyphs(decompressed(text));
      own.parts.push({ glyphs, text });
      for (const glyph of glyphs) {
        project.glyphs[glyph.name] = glyph;
        own.placeOf.set(glyph.name, place);
      }
      await rest();
    }
    own.head = texts[0];
    own.saved = { stamp, texts };
    return { project, parts: own };
  }

  /** Brings the parts up to `project`, and rests between them for the panel to stay awake. The head comes first. */
  async update(project: FontProject, rest: Rest): Promise<string[]> {
    if (!this.headOf || !isSameButGlyphs(this.headOf, project)) this.head = compress(JSON.stringify({ ...project, glyphs: {} }));
    this.headOf = project;
    const wanted: GlyphData[][] = this.parts.map(() => []);
    const placeOf = new Map<string, number>();
    for (const [name, glyph] of Object.entries(project.glyphs)) {
      let place = this.placeOf.get(name);
      if (place === undefined) {
        const last = wanted.length - 1;
        if (last < 0 || Math.max(wanted[last].length, this.parts[last]?.glyphs.length ?? 0) >= GLYPHS_PER_PART) wanted.push([]);
        place = wanted.length - 1;
      }
      placeOf.set(name, place);
      wanted[place].push(glyph);
    }
    const parts: Part[] = [];
    for (const [i, glyphs] of wanted.entries()) {
      const known = this.parts[i];
      if (known && known.glyphs.length === glyphs.length && known.glyphs.every((glyph, k) => glyph === glyphs[k])) {
        parts.push(known);
        continue;
      }
      parts.push({ glyphs, text: compress(packGlyphs(glyphs)) });
      await rest();
    }
    this.placeOf = placeOf;
    this.parts = parts;
    return [this.head, ...parts.map(({ text }) => text)];
  }

  /**
   * Puts what is new into a document with `write`, a few parts at a time. False
   * when the document could not take it, for example because it was closed.
   */
  async save(project: FontProject, write: WriteParts, rest: Rest): Promise<boolean> {
    const texts = await this.update(project, rest);
    for (const saved of [this.saved, null]) {
      const changed = texts.flatMap((text, index) => (saved?.texts[index] === text ? [] : [{ index, text }]));
      if (saved && changed.length === 0 && saved.texts.length === texts.length) return true;
      const stamp = Math.random().toString(36).slice(2, 10);
      let answer: PartsAnswer = "again";
      for (let at = 0; at < changed.length || at === 0; ) {
        const batch: { index: number; text: string }[] = [];
        for (let size = 0; at < changed.length && (batch.length === 0 || size + changed[at].text.length <= MOST_AT_ONCE); at++) {
          batch.push(changed[at]);
          size += changed[at].text.length;
        }
        answer = await write({ parts: batch, count: texts.length, from: saved?.stamp ?? null, stamp, isFirst: at === batch.length, isLast: at >= changed.length });
        if (answer === "gone") return false;
        if (answer === "again") break;
        await rest();
        if (batch.length === 0) break;
      }
      if (answer === "written") {
        this.saved = { stamp, texts };
        return true;
      }
      // Something else has written there: all of it once more
    }
    return false;
  }

  /** One text of `project` for a copy on disk, drawings included. */
  copy(project: FontProject): string {
    const drawn = Object.values(project.glyphs).filter(({ sourceDrawing }) => sourceDrawing);
    // The last word on a glyph counts, so those on artboards follow whole
    return joinParts([this.head, ...this.parts.map(({ text }) => text), ...(drawn.length > 0 ? [compress(packGlyphs(drawn))] : [])]);
  }
}

/** For Illustrator to read in one script. */
const MOST_AT_ONCE = 1_000_000;

/** "again" when the document does not have what the parts belong to. */
export type PartsAnswer = "staged" | "written" | "again" | "gone";
export type WriteParts = (opts: { parts: { index: number; text: string }[]; count: number; from: string | null; stamp: string; isFirst: boolean; isLast: boolean }) => Promise<PartsAnswer>;

const decompressed = (text: string): string => (nodeModule<Zlib>("zlib") ? decompress(text) : decodeURIComponent(text));

function isSameButGlyphs(a: FontProject, b: FontProject): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof FontProject>;
  for (const key of keys) if (key !== "glyphs" && a[key] !== b[key]) return false;
  return true;
}

/** Whether two fonts would leave the same data in a document. */
export function isSameFont(a: FontProject, b: FontProject): boolean {
  const [one, other] = [withoutDrawings(a), withoutDrawings(b)];
  const names = Object.keys(one.glyphs);
  if (names.length !== Object.keys(other.glyphs).length) return false;
  if (JSON.stringify({ ...one, glyphs: {} }) !== JSON.stringify({ ...other, glyphs: {} })) return false;
  return names.every((name) => other.glyphs[name] && isEqualGlyph(one.glyphs[name], other.glyphs[name]));
}
