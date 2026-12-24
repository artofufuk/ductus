/** The post table, version 2.0, with glyph names. */
import type { FontProject } from "@ductus/shared";
import { BinaryWriter, encodeAscii } from "../binary.js";
import type { CompiledGlyph } from "../glyphs/extents.js";
import { MAC_STANDARD_NAMES } from "./mac-names.js";
import { underlineMetrics } from "./metrics.js";

const MAC_NAME_INDEX: ReadonlyMap<string, number> = new Map(MAC_STANDARD_NAMES.map((name, i) => [name, i]));

export function buildPostTable(project: FontProject, glyphs: readonly CompiledGlyph[]): Uint8Array {
  const underline = underlineMetrics(project.metrics);
  const w = new BinaryWriter(32 + glyphs.length * 4);
  w.uint32(0x00020000);
  w.fixed1616(project.metrics.italicAngle || 0);
  w.int16(underline.position).int16(underline.thickness);
  w.zeros(20); // isFixedPitch and the Type 42 and Type 1 memory limits
  w.uint16(glyphs.length);

  // Names outside the standard ones follow the indices, each written once.
  const ownNames = new Map<string, number>();
  for (const { name } of glyphs) {
    const standard = MAC_NAME_INDEX.get(name);
    if (standard === undefined && !ownNames.has(name)) ownNames.set(name, MAC_STANDARD_NAMES.length + ownNames.size);
    w.uint16(standard ?? ownNames.get(name)!);
  }
  for (const name of ownNames.keys()) {
    const ascii = encodeAscii(name.slice(0, 255));
    w.uint8(ascii.length).bytes(ascii);
  }
  return w.toUint8Array();
}
