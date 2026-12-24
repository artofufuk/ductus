/** GPOS attachment subtables: marks on bases, ligatures and marks, and cursive joining. */
import { BinaryWriter, concatBytes } from "../binary.js";
import { anchorBlock, anchorSize, type Anchor } from "./anchors.js";
import { encodeCoverage, type CoverageEncoder } from "./coverage.js";
import { offsetsFrom, splitBySize, u16 } from "./layout.js";

export interface MarkAnchor {
  gid: number;
  /** Mark class index, from 0. */
  cls: number;
  anchor: Anchor;
}

/** A glyph's anchors by mark class index. */
export interface AttachmentRow {
  gid: number;
  anchors: (Anchor | null)[];
}

/** A ligature's anchors by component, then mark class index. */
export interface LigatureRow {
  gid: number;
  components: (Anchor | null)[][];
}

interface MarkArray {
  coverage: Uint8Array;
  array: Uint8Array;
}

/** `marks` must be sorted by glyph. */
function encodeMarkArray(marks: MarkAnchor[], coverage: CoverageEncoder): MarkArray {
  const headerSize = 2 + marks.length * 4;
  const { offsets, data } = anchorBlock(marks.map((m) => m.anchor), headerSize);
  const w = new BinaryWriter(headerSize + data.length);
  w.uint16(u16(marks.length, "MarkArray count"));
  marks.forEach((m, i) => w.uint16(m.cls).uint16(offsets[i]));
  w.bytes(data);
  return { coverage: coverage(marks.map((m) => m.gid)), array: w.toUint8Array() };
}

/** A count, an offset per row and mark class, and the anchors: BaseArray, Mark2Array and LigatureAttach. */
function encodeAnchorMatrix(rows: (Anchor | null)[][]): Uint8Array {
  const cells = rows.flat();
  const headerSize = 2 + cells.length * 2;
  const { offsets, data } = anchorBlock(cells, headerSize);
  const w = new BinaryWriter(headerSize + data.length);
  w.uint16(u16(rows.length, "anchor row count"));
  for (const offset of offsets) w.uint16(offset);
  w.bytes(data);
  return w.toUint8Array();
}

/** The header that MarkBasePos, MarkMarkPos and MarkLigPos format 1 share. */
function encodeMarkSubtable(classCount: number, marks: MarkArray, targetCoverage: Uint8Array, targetArray: Uint8Array): Uint8Array {
  const parts = [marks.coverage, targetCoverage, marks.array, targetArray];
  const [markCoverageAt, targetCoverageAt, markArrayAt, targetArrayAt] = offsetsFrom(12, parts, "mark attachment offset");
  const w = new BinaryWriter(targetArrayAt + targetArray.length);
  w.uint16(1).uint16(markCoverageAt).uint16(targetCoverageAt);
  w.uint16(classCount).uint16(markArrayAt).uint16(targetArrayAt);
  for (const part of parts) w.bytes(part);
  return w.toUint8Array();
}

/** Bytes of a subtable that do not depend on its bases or ligatures. */
const fixedBytes = (marks: MarkArray) => 12 + marks.coverage.length + marks.array.length + 6;

/**
 * MarkBasePos or MarkMarkPos format 1 (the layouts are the same). Every
 * subtable holds all the marks; bases are split so their anchors stay within
 * 16-bit offsets, and a base missing from one subtable is found in the next.
 * `marks` and `bases` must be sorted by glyph.
 */
export function encodeMarkAttachment(
  classCount: number,
  marks: MarkAnchor[],
  bases: AttachmentRow[],
  coverage: CoverageEncoder = encodeCoverage
): Uint8Array[] {
  if (marks.length === 0 || bases.length === 0) return [];
  const markArray = encodeMarkArray(marks, coverage);
  const baseBytes = ({ anchors }: AttachmentRow) => 2 + classCount * 2 + anchors.reduce((n, a) => n + anchorSize(a), 0);
  return splitBySize(bases, baseBytes, fixedBytes(markArray)).map((group) =>
    encodeMarkSubtable(classCount, markArray, coverage(group.map((b) => b.gid)), encodeAnchorMatrix(group.map((b) => b.anchors)))
  );
}

/**
 * MarkLigPos format 1: a LigatureAttach per ligature, with anchors per
 * component and mark class. `marks` and `ligatures` must be sorted by glyph.
 */
export function encodeMarkLigature(classCount: number, marks: MarkAnchor[], ligatures: LigatureRow[]): Uint8Array[] {
  if (marks.length === 0 || ligatures.length === 0) return [];
  const markArray = encodeMarkArray(marks, encodeCoverage);
  const attaches = ligatures.map(({ gid, components }) => ({ gid, table: encodeAnchorMatrix(components) }));
  return splitBySize(attaches, ({ table }) => 4 + table.length, fixedBytes(markArray)).map((group) => {
    const tables = group.map(({ table }) => table);
    const w = new BinaryWriter(2 + group.length * 2);
    w.uint16(group.length);
    for (const offset of offsetsFrom(2 + group.length * 2, tables, "LigatureAttach offset")) w.uint16(offset);
    const ligatureArray = concatBytes([w.toUint8Array(), ...tables]);
    return encodeMarkSubtable(classCount, markArray, encodeCoverage(group.map(({ gid }) => gid)), ligatureArray);
  });
}

export interface CursiveRow {
  gid: number;
  entry: Anchor | null;
  exit: Anchor | null;
}

/** CursivePos format 1: an entry and exit anchor per glyph. `rows` must be sorted by glyph. */
export function encodeCursive(rows: CursiveRow[]): Uint8Array[] {
  const rowBytes = ({ entry, exit }: CursiveRow) => 6 + anchorSize(entry) + anchorSize(exit);
  return splitBySize(rows, rowBytes, 6 + 4).map((group) => {
    const coverage = encodeCoverage(group.map(({ gid }) => gid));
    const headerSize = 6 + group.length * 4;
    const { offsets, data } = anchorBlock(group.flatMap(({ entry, exit }) => [entry, exit]), headerSize + coverage.length);
    const w = new BinaryWriter(headerSize + coverage.length + data.length);
    w.uint16(1).uint16(u16(headerSize, "cursive coverage offset")).uint16(group.length);
    for (const offset of offsets) w.uint16(offset);
    w.bytes(coverage).bytes(data);
    return w.toUint8Array();
  });
}
