/** OpenType BASE table (v1.0) encoder. */
import { BinaryWriter, concatBytes } from "../binary.js";
import type { FeaBaseAxis, FeaBaseData } from "../fea/tables.js";

function encodeBaseCoordFormat1(coordinate: number): Uint8Array {
  return new BinaryWriter(4).uint16(1).int16(Math.round(coordinate)).toUint8Array();
}

function encodeBaseTagList(tags: readonly string[]): Uint8Array {
  const w = new BinaryWriter(2 + tags.length * 4);
  w.uint16(tags.length);
  for (const tag of tags) w.tag(tag.padEnd(4, " ").slice(0, 4));
  return w.toUint8Array();
}

function encodeMinMax(min: number | undefined, max: number | undefined): Uint8Array {
  const coords: Uint8Array[] = [];
  let minOffset = 0;
  let maxOffset = 0;
  let next = 6;
  if (min !== undefined) {
    minOffset = next;
    const c = encodeBaseCoordFormat1(min);
    coords.push(c);
    next += c.length;
  }
  if (max !== undefined) {
    maxOffset = next;
    const c = encodeBaseCoordFormat1(max);
    coords.push(c);
    next += c.length;
  }
  const w = new BinaryWriter(6);
  w.uint16(minOffset).uint16(maxOffset).uint16(0); // featMinMaxCount = 0
  return concatBytes([w.toUint8Array(), ...coords]);
}

function encodeBaseAxis(axis: FeaBaseAxis): Uint8Array {
  const tagList = encodeBaseTagList(axis.tags);
  const sortedScripts = [...axis.scripts].sort((a, b) => (a.script < b.script ? -1 : a.script > b.script ? 1 : 0));
  const scriptTables = sortedScripts.map((entry) => {
    const defaultIndex = Math.max(0, axis.tags.indexOf(entry.defaultTag));
    const coords = entry.coords.map(encodeBaseCoordFormat1);
    const bvHeaderSize = 4 + coords.length * 2;
    let bvNext = bvHeaderSize;
    const bv = new BinaryWriter(bvHeaderSize);
    bv.uint16(defaultIndex).uint16(coords.length);
    for (const c of coords) {
      bv.uint16(bvNext);
      bvNext += c.length;
    }
    const baseValuesTable = concatBytes([bv.toUint8Array(), ...coords]);
    const minMaxTable = entry.minMax && (entry.minMax.min !== undefined || entry.minMax.max !== undefined)
      ? encodeMinMax(entry.minMax.min, entry.minMax.max)
      : null;
    const bsHeader = new BinaryWriter(6);
    bsHeader.uint16(6).uint16(minMaxTable ? 6 + baseValuesTable.length : 0).uint16(0);
    return concatBytes([bsHeader.toUint8Array(), baseValuesTable, ...(minMaxTable ? [minMaxTable] : [])]);
  });

  const slHeaderSize = 2 + sortedScripts.length * 6;
  let slNext = slHeaderSize;
  const sl = new BinaryWriter(slHeaderSize);
  sl.uint16(sortedScripts.length);
  sortedScripts.forEach((entry, i) => {
    sl.tag(entry.script.padEnd(4, " ").slice(0, 4)).uint16(slNext);
    slNext += scriptTables[i].length;
  });
  const scriptList = concatBytes([sl.toUint8Array(), ...scriptTables]);

  const header = new BinaryWriter(4);
  header.uint16(4).uint16(4 + tagList.length);
  return concatBytes([header.toUint8Array(), tagList, scriptList]);
}

/** Encodes a `FeaBaseData` into an OpenType BASE v1.0 binary table, or null when empty. */
export function encodeBaseTable(data: FeaBaseData | undefined): Uint8Array | null {
  if (!data || (!data.horiz && !data.vert)) return null;
  const horiz = data.horiz && data.horiz.tags.length > 0 && data.horiz.scripts.length > 0 ? encodeBaseAxis(data.horiz) : null;
  const vert = data.vert && data.vert.tags.length > 0 && data.vert.scripts.length > 0 ? encodeBaseAxis(data.vert) : null;
  if (!horiz && !vert) return null;
  let next = 8;
  const horizOffset = horiz ? next : 0;
  if (horiz) next += horiz.length;
  const vertOffset = vert ? next : 0;
  const header = new BinaryWriter(8);
  header.uint16(1).uint16(0).uint16(horizOffset).uint16(vertOffset);
  return concatBytes([header.toUint8Array(), ...(horiz ? [horiz] : []), ...(vert ? [vert] : [])]);
}
