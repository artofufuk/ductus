import type { FontProject } from "@ductus/shared";
import { BinaryWriter, calcSearchParams, calcTableChecksum } from "./binary.js";
import { buildGlyfLocaHmtx } from "./glyf.js";
import { buildGsubFromFea } from "./gsub.js";
import { buildOpenTypeTables } from "./opentype.js";
import {
  buildCmapTable,
  buildHeadTable,
  buildHheaTable,
  buildMaxpTable,
  buildNameTable,
  buildOS2Table,
  buildPostTable,
  collectCodepointMap,
} from "./tables.js";

export interface CompileOptions {
  format?: "ttf";
  quadraticTolerance?: number;
  includeKerning?: boolean;
  includeMarks?: boolean;
  removeOverlaps?: false;
  /**
   * OpenType feature source (FEA), for example from @ductus/font-engine
   * generateFeatures(). Its substitutions are compiled into GSUB; see
   * CompileReport.unsupportedFeatures for statements the built-in compiler
   * skipped. GPOS is always built from the project's kerning and anchors.
   */
  features?: string;
}

export interface CompileReport {
  glyphCount: number;
  kerningPairs: number;
  warnings: string[];
  /** Number of GSUB lookups compiled from `features`. */
  substitutionLookups: number;
  /** FEA statements that were not compiled (empty when everything was). */
  unsupportedFeatures: string[];
}

interface TableEntry {
  tag: string;
  data: Uint8Array;
}

function assembleSfnt(tables: TableEntry[]): Uint8Array {
  // Sort table directory by ASCII tag
  const sorted = tables.slice().sort((a, b) => (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0));
  const numTables = sorted.length;
  const { searchRange, entrySelector, rangeShift } = calcSearchParams(numTables, 16);

  const headerSize = 12 + numTables * 16;
  let totalSize = headerSize;
  const offsets: number[] = [];
  for (const t of sorted) {
    offsets.push(totalSize);
    totalSize += (t.data.length + 3) & ~3;
  }

  const w = new BinaryWriter(totalSize);
  w.uint32(0x00010000); // sfntVersion: TrueType
  w.uint16(numTables);
  w.uint16(searchRange);
  w.uint16(entrySelector);
  w.uint16(rangeShift);

  let headOffset = -1;
  for (let i = 0; i < sorted.length; i++) {
    const t = sorted[i];
    if (t.tag === "head") headOffset = offsets[i];
    w.tag(t.tag);
    w.uint32(calcTableChecksum(t.data));
    w.uint32(offsets[i]);
    w.uint32(t.data.length);
  }

  for (const t of sorted) {
    w.bytes(t.data);
    w.pad4();
  }

  const bytes = w.toUint8Array();

  // Compute and patch head.checkSumAdjustment
  if (headOffset >= 0) {
    const totalCheckSum = calcTableChecksum(bytes);
    const adjustment = (0xb1b0afba - totalCheckSum) >>> 0;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    view.setUint32(headOffset + 8, adjustment, false);
  }

  return bytes;
}

/**
 * Compile a FontProject's default master into a TrueType (.ttf) binary.
 * Pure TypeScript with zero Node built-ins.
 */
export function compileTTF(
  project: FontProject,
  options?: CompileOptions
): { bytes: Uint8Array; report: CompileReport } {
  const includeKerning = options?.includeKerning ?? true;
  const includeMarks = options?.includeMarks ?? true;
  const warnings: string[] = [];
  const requestedTolerance = options?.quadraticTolerance ?? 1;
  let tolerance = requestedTolerance;
  if (!Number.isFinite(requestedTolerance) || requestedTolerance <= 0) {
    tolerance = 1;
    warnings.push(
      `Invalid quadraticTolerance ${String(requestedTolerance)}; using 1 font unit instead`
    );
  }

  const glyfResult = buildGlyfLocaHmtx(project, tolerance, warnings);
  const cpMap = collectCodepointMap(glyfResult.glyphs);
  const otResult = buildOpenTypeTables(
    project,
    glyfResult.glyphs,
    glyfResult.glyphIdMap,
    includeKerning,
    includeMarks
  );

  const gsubResult =
    options?.features !== undefined
      ? buildGsubFromFea(options.features, glyfResult.glyphIdMap)
      : { gsub: null, unsupported: [], warnings: [], lookupCount: 0, maxContext: 0 };
  warnings.push(...gsubResult.warnings);

  const timestampSeconds = Math.floor(Date.now() / 1000);

  const tables: TableEntry[] = [
    { tag: "head", data: buildHeadTable(project, glyfResult, timestampSeconds) },
    { tag: "hhea", data: buildHheaTable(project, glyfResult) },
    { tag: "maxp", data: buildMaxpTable(glyfResult) },
    {
      tag: "OS/2",
      data: buildOS2Table(project, glyfResult, cpMap, otResult.gpos !== null, gsubResult.maxContext),
    },
    { tag: "hmtx", data: glyfResult.hmtx },
    { tag: "cmap", data: buildCmapTable(cpMap) },
    { tag: "loca", data: glyfResult.loca },
    { tag: "glyf", data: glyfResult.glyf },
    { tag: "name", data: buildNameTable(project) },
    { tag: "post", data: buildPostTable(project, glyfResult.glyphs) },
  ];

  if (otResult.gdef) {
    tables.push({ tag: "GDEF", data: otResult.gdef });
  }
  if (otResult.gpos) {
    tables.push({ tag: "GPOS", data: otResult.gpos });
  }
  if (gsubResult.gsub) {
    tables.push({ tag: "GSUB", data: gsubResult.gsub });
  }

  const bytes = assembleSfnt(tables);

  return {
    bytes,
    report: {
      glyphCount: glyfResult.glyphs.length,
      kerningPairs: otResult.kerningPairs,
      warnings,
      substitutionLookups: gsubResult.lookupCount,
      unsupportedFeatures: gsubResult.unsupported,
    },
  };
}
