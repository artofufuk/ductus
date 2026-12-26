/**
 * Offsets, size limits and lookup lists of OpenType layout tables (GPOS, GSUB).
 *
 * Layout tables address their parts with 16-bit offsets. A large kerning
 * table or a long list of substitutions easily passes 64 KB, and a value
 * written past that limit wraps around silently and corrupts the font. This
 * module splits subtables into pieces that fit and, when the lookups still do
 * not fit, stores their subtables behind Extension lookups (GPOS type 9,
 * GSUB type 7), whose 32-bit offsets reach anywhere in the table. Every
 * 16-bit offset is checked; anything that still cannot be addressed throws
 * instead of producing a broken table.
 */
import { BinaryWriter, concatBytes } from "../binary.js";

export const MAX_OFFSET16 = 0xffff;

/** Returns `value` if it fits an Offset16 or a uint16 count, and throws otherwise. */
export function u16(value: number, what: string): number {
  if (!Number.isInteger(value) || value < 0 || value > MAX_OFFSET16) {
    throw new RangeError(`${what} is ${value}, which does not fit in 16 bits`);
  }
  return value;
}

/**
 * Splits `items` into consecutive groups whose estimated subtable size,
 * `baseCost` plus the cost of each item, stays within `limit`. An item that
 * alone exceeds the limit gets a group of its own; its subtable is still
 * valid as long as the offsets that point to its start fit, which every
 * caller arranges by putting the variable-size data last.
 */
export function splitBySize<T>(items: T[], itemCost: (item: T) => number, baseCost: number, limit = MAX_OFFSET16): T[][] {
  const groups: T[][] = [];
  let group: T[] = [];
  let size = baseCost;
  for (const item of items) {
    const cost = itemCost(item);
    if (group.length > 0 && size + cost > limit) {
      groups.push(group);
      group = [];
      size = baseCost;
    }
    group.push(item);
    size += cost;
  }
  if (group.length > 0) groups.push(group);
  return groups;
}

/** Offsets of `parts` laid out one after another from `start`; each must fit an Offset16. */
export function offsetsFrom(start: number, parts: readonly Uint8Array[], what: string): number[] {
  let next = start;
  return parts.map((part) => {
    const at = u16(next, what);
    next += part.length;
    return at;
  });
}

export interface LayoutLookup {
  type: number;
  flag: number;
  subtables: Uint8Array[];
  /** Index into GDEF's MarkGlyphSets; written when `flag` has UseMarkFilteringSet (0x10). */
  markFilteringSet?: number;
}

/** Bytes the markFilteringSet field adds to a lookup table. */
function filterBytes(lookup: LayoutLookup): number {
  return lookup.flag & 0x10 ? 2 : 0;
}

/** Lookup table with its subtables inline; null when an offset would not fit. */
function plainLookup(lookup: LayoutLookup): Uint8Array | null {
  const headerSize = 6 + lookup.subtables.length * 2 + filterBytes(lookup);
  const w = new BinaryWriter(headerSize + lookup.subtables.reduce((s, t) => s + t.length, 0));
  w.uint16(lookup.type).uint16(lookup.flag).uint16(u16(lookup.subtables.length, "subtable count"));
  let off = headerSize;
  for (const st of lookup.subtables) {
    if (off > MAX_OFFSET16) return null;
    w.uint16(off);
    off += st.length;
  }
  if (filterBytes(lookup)) w.uint16(lookup.markFilteringSet ?? 0);
  for (const st of lookup.subtables) w.bytes(st);
  return w.toUint8Array();
}

/** LookupList; null when an offset would not fit. */
function lookupList(tables: Uint8Array[]): Uint8Array | null {
  const headerSize = 2 + tables.length * 2;
  const w = new BinaryWriter(headerSize + tables.reduce((s, t) => s + t.length, 0));
  w.uint16(u16(tables.length, "lookup count"));
  let off = headerSize;
  for (const t of tables) {
    if (off > MAX_OFFSET16) return null;
    w.uint16(off);
    off += t.length;
  }
  for (const t of tables) w.bytes(t);
  return w.toUint8Array();
}

/** With `variationsAt`, where FeatureVariations will stand, the table is version 1.1. */
function header(scriptList: Uint8Array, featureList: Uint8Array, variationsAt?: number): BinaryWriter {
  const scriptListOffset = variationsAt === undefined ? 10 : 14;
  const featureListOffset = scriptListOffset + scriptList.length;
  const lookupListOffset = featureListOffset + featureList.length;
  const w = new BinaryWriter(lookupListOffset);
  w.uint16(1).uint16(variationsAt === undefined ? 0 : 1);
  w.uint16(scriptListOffset);
  w.uint16(u16(featureListOffset, "FeatureList offset"));
  w.uint16(u16(lookupListOffset, "LookupList offset"));
  if (variationsAt !== undefined) w.uint32(variationsAt);
  w.bytes(scriptList).bytes(featureList);
  return w;
}

/**
 * Builds a GPOS or GSUB table (version 1.0, or 1.1 with `variations`) from its ScriptList, FeatureList
 * and lookups. `extensionType` is the lookup type of Extension lookups in this
 * table: 9 for GPOS, 7 for GSUB.
 */
export function assembleLayoutTable(
  scriptList: Uint8Array,
  featureList: Uint8Array,
  lookups: LayoutLookup[],
  extensionType: 7 | 9,
  variations?: Uint8Array
): Uint8Array {
  const headerSize = variations ? 14 : 10;
  const finish = (size: number, parts: Uint8Array[]) => {
    const at = headerSize + scriptList.length + featureList.length + size;
    return concatBytes([header(scriptList, featureList, variations && at).toUint8Array(), ...parts, ...(variations ? [variations] : [])]);
  };
  const plain: Uint8Array[] = [];
  for (const lk of lookups) {
    const t = plainLookup(lk);
    if (!t) break;
    plain.push(t);
  }
  const list = plain.length === lookups.length ? lookupList(plain) : null;
  if (list) {
    return finish(list.length, [list]);
  }

  // Extension lookups: each subtable becomes an 8-byte ExtensionSubtable
  // (format 1, the real lookup type, Offset32) and the real subtables follow
  // the LookupList.
  const lookupSizes = lookups.map((lk) => 6 + lk.subtables.length * 10 + filterBytes(lk));
  const listHeader = 2 + lookups.length * 2;
  const listSize = listHeader + lookupSizes.reduce((s, n) => s + n, 0);
  const listStart = headerSize + scriptList.length + featureList.length;
  let dataPos = listStart + listSize; // absolute position of the next real subtable

  const list32 = new BinaryWriter(listSize);
  list32.uint16(u16(lookups.length, "lookup count"));
  let lookupOffset = listHeader;
  for (const size of lookupSizes) {
    list32.uint16(u16(lookupOffset, "Lookup offset"));
    lookupOffset += size;
  }
  lookupOffset = listHeader;
  for (const lk of lookups) {
    const m = lk.subtables.length;
    const head = 6 + m * 2 + filterBytes(lk);
    list32.uint16(extensionType).uint16(lk.flag).uint16(u16(m, "subtable count"));
    for (let j = 0; j < m; j++) list32.uint16(head + j * 8);
    if (filterBytes(lk)) list32.uint16(lk.markFilteringSet ?? 0);
    for (let j = 0; j < m; j++) {
      const extPos = listStart + lookupOffset + head + j * 8;
      list32.uint16(1).uint16(lk.type).uint32(dataPos - extPos);
      dataPos += lk.subtables[j].length;
    }
    lookupOffset += head + m * 8;
  }

  return finish(dataPos - listStart, [list32.toUint8Array(), ...lookups.flatMap(({ subtables }) => subtables)]);
}
