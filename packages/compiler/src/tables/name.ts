/** The name table. */
import type { FontProject } from "@ductus/shared";
import { BinaryWriter, encodeUtf16BE } from "../binary.js";
import { fontVersion } from "./metrics.js";
import { vendorTag } from "./os2.js";
import { styleFlags } from "./style.js";

export interface NameRecord {
  nameID: number;
  value: string;
}

/** Windows, Unicode BMP, US English. */
const ENCODING = { platformID: 3, encodingID: 1, languageID: 0x0409 } as const;

export function sanitizePostScriptName(name: string, fallback = "Untitled-Regular"): string {
  return name.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 63) || fallback;
}

export function projectNames(project: FontProject): NameRecord[] {
  const family = project.familyName || "Untitled";
  const style = project.styleName || "Regular";
  const { major, minor } = fontVersion(project);
  const version = `${major}.${String(minor).padStart(3, "0")}`;
  const { linkedFamily, linkedStyle } = styleFlags(project);
  // Programs that know more than four styles read them here
  const isGrouped = linkedFamily !== family || linkedStyle !== style;
  const psName = sanitizePostScriptName(project.postscriptName || `${family}-${style}`);
  const names: [nameID: number, value: string | undefined][] = [
    [0, project.copyright],
    [1, linkedFamily],
    [2, linkedStyle],
    [3, `${version};${vendorTag(project).trim()};${psName}`],
    [4, style.toLowerCase() === "regular" ? family : `${family} ${style}`],
    [5, `Version ${version}`],
    [6, psName],
    [7, project.trademark],
    [8, project.manufacturer],
    [9, project.designer],
    [11, project.manufacturerURL],
    [12, project.designerURL],
    [13, project.license],
    [14, project.licenseURL],
    [16, isGrouped ? family : undefined],
    [17, isGrouped ? style : undefined],
  ];
  return names.flatMap(([nameID, value]) => (value ? { nameID, value } : []));
}

/** Lengths and offsets of the strings have 16 bits. */
const MAX_STORAGE = 0xffff;

/** Leaves out the longest records until the strings fit the table. */
function fittingRecords(records: NameRecord[], warnings: string[]): NameRecord[] {
  const kept = [...records];
  let size = kept.reduce((sum, { value }) => sum + value.length * 2, 0);
  while (size > MAX_STORAGE) {
    const longest = kept.reduce((a, b) => (b.value.length > a.value.length ? b : a));
    kept.splice(kept.indexOf(longest), 1);
    size -= longest.value.length * 2;
    warnings.push(`name: the strings need more than 64 KB; name ID ${longest.nameID} (${longest.value.length} characters) is left out`);
  }
  return kept;
}

/** `extra` adds records such as the axis and instance names of a variable font (name IDs 25, 256 and up). */
export function buildNameTable(project: FontProject, warnings: string[], extra: readonly NameRecord[] = []): Uint8Array {
  const byId = new Map<number, NameRecord>();
  for (const record of projectNames(project)) byId.set(record.nameID, record);
  for (const record of extra) {
    if (!byId.has(record.nameID)) byId.set(record.nameID, record);
  }
  const records = fittingRecords([...byId.values()], warnings).sort((a, b) => a.nameID - b.nameID);
  const storageOffset = 6 + records.length * 12;
  const storage = new BinaryWriter(256);
  const w = new BinaryWriter(storageOffset + 256);
  w.uint16(0).uint16(records.length).uint16(storageOffset);
  for (const { nameID, value } of records) {
    const bytes = encodeUtf16BE(value);
    w.uint16(ENCODING.platformID).uint16(ENCODING.encodingID).uint16(ENCODING.languageID);
    w.uint16(nameID).uint16(bytes.length).uint16(storage.length);
    storage.bytes(bytes);
  }
  w.bytes(storage.toUint8Array());
  return w.toUint8Array();
}
