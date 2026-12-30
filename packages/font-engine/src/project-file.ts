/**
 * A project as a file of its own, `.ductus`: everything that somebody can edit,
 * apart from the fonts that are exported from it. docs/project-file.md has the
 * format and its rules.
 *
 * The file is text, one section to a line. No section is long, so that a font
 * with 65,000 letters never is one string, neither here nor there. Each has a
 * checksum, and the last one says how many there are: a file that was cut off or
 * changed on its way is told from a whole one.
 */
import type { FontProject, GlyphContour, GlyphData, GlyphLayer } from "@ductus/shared";
import type { OpenedFont } from "./import/opened.js";
import { defaultMasterId } from "./interpolation/masters.js";
import { outlineOf } from "./packed-glyph.js";
import { packProject, unpackGlyphs } from "./storage.js";

export const PROJECT_EXTENSION = "ductus";
/** Goes up with every change that an earlier version could not read without losing something. */
export const PROJECT_FORMAT = 1;

const MAGIC = "ductus-project";
const FONT = "font";
const GLYPHS = "glyphs";
const END = "end";

interface Header {
  format: number;
  /** The version of Ductus that wrote it. */
  writer: string;
}

/** Why a file is no project that can be opened, in words for the person who chose it. */
export class ProjectFileError extends Error {}

const TABLE = Uint32Array.from({ length: 256 }, (_, i) => {
  let value = i;
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value;
});

/** CRC-32, as in ZIP and PNG. It finds damage, and is no protection against somebody who means it. */
function checksum(bytes: Uint8Array): string {
  let value = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) value = TABLE[(value ^ bytes[i]) & 0xff] ^ (value >>> 8);
  return ((value ^ 0xffffffff) >>> 0).toString(16).padStart(8, "0");
}

const utf8 = new TextEncoder();
const section = (name: string, json: string): string => `${name} ${checksum(utf8.encode(json))} ${json}\n`;

/** What says how the letters stand in a document of Illustrator, which another document does not have. */
function withoutDocument(project: FontProject): FontProject {
  const { artboardMasterId: _shown, ...font } = project;
  const glyphs = Object.fromEntries(
    Object.entries(project.glyphs).map(([name, glyph]) => {
      if (!glyph.sourceDrawing) return [name, glyph];
      // Not spread: that would take the points of a packed outline out of their text, and keep them
      const own = Object.create(Object.getPrototypeOf(glyph) as object, Object.getOwnPropertyDescriptors(glyph)) as GlyphData;
      delete own.sourceDrawing;
      return [name, own];
    })
  );
  return { ...font, activeMasterId: defaultMasterId(project), masters: project.masters.map(({ moreLayers: _layers, ...master }) => master), glyphs };
}

/** The lines of the file, to be written one after the other. */
export function* projectFileLines(project: FontProject, writer: string): Generator<string> {
  yield `${MAGIC} ${JSON.stringify({ format: PROJECT_FORMAT, writer } satisfies Header)}\n`;
  let count = 0;
  for (const part of packProject(withoutDocument(project))) {
    yield section(count === 0 ? FONT : GLYPHS, part);
    count++;
  }
  yield section(END, JSON.stringify({ sections: count, glyphs: Object.keys(project.glyphs).length }));
}

const DAMAGED = "The file is damaged or was not saved to its end";
const NEWLINE = 0x0a;

/** Whether a file begins like a project. */
export function isProjectFile(bytes: Uint8Array): boolean {
  return bytes.length > MAGIC.length + 1 && bytes[MAGIC.length] === 0x20 && [...MAGIC].every((letter, i) => bytes[i] === letter.charCodeAt(0));
}

function decodeUtf8(decoder: TextDecoder, bytes: Uint8Array): string {
  try {
    return decoder.decode(bytes);
  } catch {
    throw new ProjectFileError(DAMAGED);
  }
}

/**
 * The project in a file. Gives how much is done, from 0 to 1, after each
 * section. Throws a ProjectFileError for anything but a whole project, and never
 * gives back a part of one.
 */
export function* readProjectFile(bytes: Uint8Array): Generator<number, OpenedFont> {
  if (!isProjectFile(bytes)) throw new ProjectFileError("This is not a Ductus project");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let at = 0;
  const nextLine = (): Uint8Array | null => {
    if (at >= bytes.length) return null;
    const end = bytes.indexOf(NEWLINE, at);
    // Every line ends with one: the last bytes of a file that was cut off are none
    if (end < 0) throw new ProjectFileError(DAMAGED);
    const line = bytes.subarray(at, end);
    at = end + 1;
    return line;
  };

  const header = headerOf(decodeUtf8(decoder, nextLine()!));
  if (header.format > PROJECT_FORMAT) throw new ProjectFileError(`The project was saved by a later version of Ductus${header.writer ? ` (${header.writer})` : ""}. Update Ductus to open it`);

  let project: FontProject | null = null;
  let sections = 0;
  for (let line = nextLine(); ; line = nextLine()) {
    if (!line) throw new ProjectFileError(DAMAGED);
    const { name, json } = partsOf(line, decoder);
    if (name === END) {
      const endData = parsed(json) as { sections?: number; glyphs?: number } | null;
      if (!endData || typeof endData !== "object" || !project || sections !== endData.sections || Object.keys(project.glyphs).length !== endData.glyphs || at < bytes.length) throw new ProjectFileError(DAMAGED);
      return { project, warnings: [] };
    }
    if (name === FONT) {
      if (project) throw new ProjectFileError(DAMAGED);
      project = checkedFont(parsed(json));
    } else if (name === GLYPHS && project) {
      for (const glyph of checkedGlyphs(json)) {
        if (Object.prototype.hasOwnProperty.call(project.glyphs, glyph.name)) throw new ProjectFileError(DAMAGED);
        Object.defineProperty(project.glyphs, glyph.name, { value: glyph, enumerable: true, writable: true, configurable: true });
      }
    } else throw new ProjectFileError(DAMAGED);
    sections++;
    yield at / bytes.length;
  }
}

function headerOf(line: string): Header {
  if (!line.startsWith(`${MAGIC} `)) throw new ProjectFileError(DAMAGED);
  const header = parsed(line.slice(MAGIC.length + 1)) as Partial<Header> | null;
  if (!header || !Number.isInteger(header.format) || header.format! < 1) throw new ProjectFileError(DAMAGED);
  return { format: header.format!, writer: typeof header.writer === "string" ? header.writer.slice(0, 40) : "" };
}

/** A line is the name of the section, its checksum and what it holds. */
function partsOf(line: Uint8Array, decoder: TextDecoder): { name: string; json: string } {
  const space = line.indexOf(0x20);
  const from = space + 10;
  if (space < 1 || line[from - 1] !== 0x20) throw new ProjectFileError(DAMAGED);
  const head = decodeUtf8(decoder, line.subarray(0, from - 1));
  const body = line.subarray(from);
  if (head.slice(space + 1) !== checksum(body)) throw new ProjectFileError(DAMAGED);
  return { name: head.slice(0, space), json: decodeUtf8(decoder, body) };
}

function parsed(json: string): unknown {
  try {
    return JSON.parse(json);
  } catch {
    throw new ProjectFileError(DAMAGED);
  }
}

const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const METRICS = ["unitsPerEm", "ascender", "descender", "capHeight", "xHeight", "baseline", "italicAngle", "lineGap"] as const;
const hasMetrics = (metrics: FontProject["metrics"] | undefined) => Boolean(metrics) && METRICS.every((key) => isNumber(metrics![key])) && metrics!.unitsPerEm > 0;

/** All but the glyphs. The checksum says that the file is as it was written, and this that it is a font. */
function checkedFont(value: unknown): FontProject {
  const font = value as Partial<FontProject> | null;
  const isWhole =
    font?.schemaVersion === "1.0" &&
    hasMetrics(font.metrics) &&
    [font.axes, font.masters, font.kerning, font.features].every(Array.isArray) &&
    font.masters!.length > 0 &&
    font.masters!.every((master) => typeof master?.id === "string" && typeof master.name === "string" && hasMetrics(master.metrics) && typeof master.location === "object" && master.location !== null) &&
    font.axes!.every((axis) => typeof axis?.tag === "string" && [axis.min, axis.default, axis.max].every(isNumber)) &&
    font.kerning!.every((pair) => typeof pair?.left === "string" && typeof pair.right === "string" && isNumber(pair.value)) &&
    font.kerningClasses?.left !== null &&
    typeof font.kerningClasses?.left === "object" &&
    font.kerningClasses?.right !== null &&
    typeof font.kerningClasses?.right === "object" &&
    typeof font.familyName === "string";
  if (!isWhole) throw new ProjectFileError("The file has no font that Ductus can read");
  return { ...(font as FontProject), glyphs: {} };
}

const COORDINATES = ["x", "y", "inX", "inY", "outX", "outY"] as const;
const isContour = (contour: GlyphContour) => Array.isArray(contour?.nodes) && contour.nodes.every((node) => COORDINATES.every((key) => isNumber(node?.[key])));
/** Outlines that are a text have been checked when that was read; asked for here, they would stay in memory as points. */
const isLayer = (layer: GlyphLayer | GlyphData | undefined) => Boolean(layer) && isNumber(layer!.advanceWidth) && Array.isArray(layer!.anchors) && outlineOf(layer!).every(isContour);

function checkedGlyphs(json: string): GlyphData[] {
  let glyphs: GlyphData[];
  try {
    glyphs = unpackGlyphs(json);
    if (glyphs.every((glyph) => typeof glyph?.name === "string" && glyph.name !== "" && Array.isArray(glyph.components) && isLayer(glyph) && Object.values(glyph.layers ?? {}).every(isLayer))) return glyphs;
  } catch {
    // An outline that cannot be unpacked
  }
  throw new ProjectFileError("The file has letters that Ductus cannot read");
}
