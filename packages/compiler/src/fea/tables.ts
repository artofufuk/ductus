/** Parsing of OpenType `table` blocks (`name`, `OS/2`, `head`, `hhea`, `vhea`, `vmtx`, `BASE`). `STAT` and `feature size` are not among them: what is not compiled is reported. */
import type { FontProject, LocalizedName } from "@ductus/shared";
import { MAC_LANG_TO_TAG, tagForWindowsLanguage } from "../tables/name-languages.js";
import type { Diagnostics, Outcome } from "./diagnostics.js";
import { integer, type Token } from "./lexer.js";
import { parseFea, type Statement } from "./statements.js";

export interface FeaNameEntry {
  nameID: number;
  platformID: number;
  encodingID: number;
  languageID: number;
  value: string;
}

export interface FeaBaseScript {
  script: string;
  defaultTag: string;
  coords: number[];
  minMax?: { min?: number; max?: number; features?: { tag: string; min?: number; max?: number }[] };
}

export interface FeaBaseAxis {
  tags: string[];
  scripts: FeaBaseScript[];
}

export interface FeaBaseData {
  horiz?: FeaBaseAxis;
  vert?: FeaBaseAxis;
}

export interface FeaPlatformName {
  platformID: number;
  encodingID: number;
  languageID: number;
  value: string;
}

export interface FeaOs2Overrides {
  vendor?: string;
  weightClass?: number;
  widthClass?: number;
  fsType?: number;
  panose?: number[];
  familyClass?: number;
  typoAscender?: number;
  typoDescender?: number;
  typoLineGap?: number;
  winAscent?: number;
  winDescent?: number;
  xHeight?: number;
  capHeight?: number;
  codePageRanges?: number[];
  unicodeRanges?: number[];
  subscriptXSize?: number;
  subscriptYSize?: number;
  subscriptXOffset?: number;
  subscriptYOffset?: number;
  superscriptXSize?: number;
  superscriptYSize?: number;
  superscriptXOffset?: number;
  superscriptYOffset?: number;
  strikeoutSize?: number;
  strikeoutPosition?: number;
}

export interface FeaTableOverrides {
  names: FeaNameEntry[];
  os2: FeaOs2Overrides;
  head: { fontRevision?: number };
  hhea: { ascender?: number; descender?: number; lineGap?: number; caretOffset?: number };
  vhea: { vertTypoAscender?: number; vertTypoDescender?: number; vertTypoLineGap?: number };
  vmtx: { originY: Map<string, number>; advanceY: Map<string, number> };
  base?: FeaBaseData;
}

export function emptyTableOverrides(): FeaTableOverrides {
  return {
    names: [],
    os2: {},
    head: {},
    hhea: {},
    vhea: {},
    vmtx: { originY: new Map(), advanceY: new Map() },
  };
}

export const SUPPORTED_TABLE_BLOCKS = new Set(["name", "OS/2", "head", "hhea", "vhea", "vmtx", "BASE"]);

/** Parses a FEA quoted string and expands `\XXXX` hex escapes (UTF-16BE / Latin-1 per FEA spec). */
export function unescapeFeaString(raw: string): string {
  const inner = raw.startsWith('"') && raw.endsWith('"') ? raw.slice(1, -1) : raw;
  return inner.replace(/\\([0-9A-Fa-f]{2,4})/g, (_, hex: string) => {
    const code = parseInt(hex, 16);
    return Number.isFinite(code) ? String.fromCharCode(code) : _;
  });
}

function parseNum(token: Token | undefined): number | null {
  if (!token) return null;
  const text = token.text;
  if (/^0x[0-9A-Fa-f]+$/i.test(text)) return parseInt(text, 16);
  if (/^-?\d+(?:\.\d+)?$/.test(text)) {
    const n = Number(text);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function parsePlatformName(tokens: Token[], start: number): { entry: FeaPlatformName } | null {
  if (tokens.length < start + 1) return null;
  const last = tokens[tokens.length - 1];
  if (!last.text.startsWith('"')) return null;
  const value = unescapeFeaString(last.text);
  const nums = tokens.slice(start, tokens.length - 1).map(parseNum);
  if (nums.some((n) => n === null)) return null;
  if (nums.length === 0) return { entry: { platformID: 3, encodingID: 1, languageID: 0x0409, value } };
  if (nums.length === 1) return { entry: { platformID: nums[0]!, encodingID: nums[0] === 1 ? 0 : 1, languageID: nums[0] === 1 ? 0 : 0x0409, value } };
  if (nums.length === 3) return { entry: { platformID: nums[0]!, encodingID: nums[1]!, languageID: nums[2]!, value } };
  return null;
}

/** Parses one supported `table TAG { ... } TAG;` block into `out`. */
export function parseTableBlock(
  statement: Statement,
  out: FeaTableOverrides,
  diagnostics: Diagnostics
): Outcome {
  const tag = statement.tokens[1]?.text;
  if (!tag || statement.tokens.length !== 2 || statement.trailer?.[0]?.text !== tag || !SUPPORTED_TABLE_BLOCKS.has(tag)) {
    return "unsupported";
  }
  const body = statement.block ?? [];
  switch (tag) {
    case "name":
      for (const inner of body) parseNameStmt(inner, out, diagnostics);
      return "done";
    case "OS/2":
      for (const inner of body) parseOs2Stmt(inner, out, diagnostics);
      return "done";
    case "head":
      for (const inner of body) parseHeadStmt(inner, out, diagnostics);
      return "done";
    case "hhea":
      for (const inner of body) parseHheaStmt(inner, out, diagnostics);
      return "done";
    case "vhea":
      for (const inner of body) parseVheaStmt(inner, out, diagnostics);
      return "done";
    case "vmtx":
      for (const inner of body) parseVmtxStmt(inner, out, diagnostics);
      return "done";
    case "BASE":
      parseBaseBlock(body, out, diagnostics);
      return "done";
    default:
      return "unsupported";
  }
}

function parseNameStmt(stmt: Statement, out: FeaTableOverrides, diagnostics: Diagnostics): void {
  const t = stmt.tokens;
  if (t[0]?.text !== "nameid") {
    diagnostics.record(stmt, "unsupported");
    return;
  }
  const id = parseNum(t[1]);
  const parsed = id !== null ? parsePlatformName(t, 2) : null;
  if (id === null || !parsed) {
    diagnostics.record(stmt, "unsupported");
    return;
  }
  out.names.push({ nameID: Math.round(id), ...parsed.entry });
}

const OS2_INT_FIELDS: Readonly<Record<string, keyof FeaOs2Overrides>> = {
  WeightClass: "weightClass",
  WidthClass: "widthClass",
  FSType: "fsType",
  TypoAscender: "typoAscender",
  TypoDescender: "typoDescender",
  TypoLineGap: "typoLineGap",
  winAscent: "winAscent",
  winDescent: "winDescent",
  XHeight: "xHeight",
  CapHeight: "capHeight",
  SubscriptXSize: "subscriptXSize",
  SubscriptYSize: "subscriptYSize",
  SubscriptXOffset: "subscriptXOffset",
  SubscriptYOffset: "subscriptYOffset",
  SuperscriptXSize: "superscriptXSize",
  SuperscriptYSize: "superscriptYSize",
  SuperscriptXOffset: "superscriptXOffset",
  SuperscriptYOffset: "superscriptYOffset",
  StrikeoutSize: "strikeoutSize",
  StrikeoutPosition: "strikeoutPosition",
};

/** Bits of ulCodePageRange by the number of the code page. */
export const CODE_PAGE_BITS: Readonly<Record<number, number>> = {
  1252: 0, 1250: 1, 1251: 2, 1253: 3, 1254: 4, 1255: 5, 1256: 6, 1257: 7, 1258: 8,
  874: 16, 932: 17, 936: 18, 949: 19, 950: 20, 1361: 21,
  869: 48, 866: 49, 865: 50, 864: 51, 863: 52, 862: 53, 861: 54, 860: 55, 857: 56, 855: 57, 852: 58, 775: 59, 737: 60, 708: 61, 850: 62, 437: 63,
};

function parseOs2Stmt(stmt: Statement, out: FeaTableOverrides, diagnostics: Diagnostics): void {
  const t = stmt.tokens;
  const key = t[0]?.text;
  if (!key) return;
  if (key === "Vendor" && t.length === 2 && t[1].text.startsWith('"')) {
    out.os2.vendor = unescapeFeaString(t[1].text).slice(0, 4).padEnd(4, " ");
    return;
  }
  if (key === "Panose" && t.length === 11) {
    const nums = t.slice(1).map(integer);
    if (nums.every((n) => n !== null && n >= 0 && n <= 255)) {
      out.os2.panose = nums as number[];
      return;
    }
  }
  if (key === "CodePageRange" && t.length >= 2) {
    const bits: number[] = [];
    for (const tok of t.slice(1)) {
      const cp = integer(tok);
      const bit = cp === null ? undefined : CODE_PAGE_BITS[cp];
      if (bit === undefined) {
        diagnostics.record(stmt, "unsupported");
        return;
      }
      bits.push(bit);
    }
    out.os2.codePageRanges = [...new Set(bits)].sort((a, b) => a - b);
    return;
  }
  if (key === "UnicodeRange" && t.length >= 2) {
    const bits = t.slice(1).map(integer);
    if (bits.every((n) => n !== null && n >= 0 && n < 128)) {
      out.os2.unicodeRanges = [...new Set(bits as number[])].sort((a, b) => a - b);
      return;
    }
  }
  if (key === "FamilyClass" && t.length === 2) {
    const val = parseNum(t[1]);
    if (val !== null) {
      out.os2.familyClass = Math.round(val);
      return;
    }
  }
  const intField = OS2_INT_FIELDS[key];
  if (intField && t.length === 2) {
    const val = integer(t[1]);
    if (val !== null) {
      (out.os2 as Record<string, unknown>)[intField] = val;
      return;
    }
  }
  diagnostics.record(stmt, "unsupported");
}

function parseHeadStmt(stmt: Statement, out: FeaTableOverrides, diagnostics: Diagnostics): void {
  const t = stmt.tokens;
  if (t[0]?.text === "FontRevision" && t.length === 2) {
    const val = parseNum(t[1]);
    if (val !== null && val >= 0) {
      out.head.fontRevision = val;
      return;
    }
  }
  diagnostics.record(stmt, "unsupported");
}

function parseHheaStmt(stmt: Statement, out: FeaTableOverrides, diagnostics: Diagnostics): void {
  const t = stmt.tokens;
  const key = t[0]?.text;
  const val = t.length === 2 ? integer(t[1]) : null;
  if (val !== null && key === "Ascender") out.hhea.ascender = val;
  else if (val !== null && key === "Descender") out.hhea.descender = val;
  else if (val !== null && key === "LineGap") out.hhea.lineGap = val;
  else if (val !== null && key === "CaretOffset") out.hhea.caretOffset = val;
  else diagnostics.record(stmt, "unsupported");
}

function parseVheaStmt(stmt: Statement, out: FeaTableOverrides, diagnostics: Diagnostics): void {
  const t = stmt.tokens;
  const key = t[0]?.text;
  const val = t.length === 2 ? integer(t[1]) : null;
  if (val !== null && key === "VertTypoAscender") out.vhea.vertTypoAscender = val;
  else if (val !== null && key === "VertTypoDescender") out.vhea.vertTypoDescender = val;
  else if (val !== null && key === "VertTypoLineGap") out.vhea.vertTypoLineGap = val;
  else diagnostics.record(stmt, "unsupported");
}

function parseVmtxStmt(stmt: Statement, out: FeaTableOverrides, diagnostics: Diagnostics): void {
  const t = stmt.tokens;
  const val = t.length === 3 ? integer(t[2]) : null;
  if (val !== null && t[0]?.text === "VertOriginY") out.vmtx.originY.set(t[1].text, val);
  else if (val !== null && t[0]?.text === "VertAdvanceY") out.vmtx.advanceY.set(t[1].text, val);
  else diagnostics.record(stmt, "unsupported");
}

function parseBaseBlock(body: Statement[], out: FeaTableOverrides, diagnostics: Diagnostics): void {
  const base: FeaBaseData = out.base ?? (out.base = {});
  for (const stmt of body) {
    const t = stmt.tokens;
    const head = t[0]?.text ?? "";
    const isHoriz = head.startsWith("HorizAxis.");
    const isVert = head.startsWith("VertAxis.");
    if (!isHoriz && !isVert) {
      diagnostics.record(stmt, "unsupported");
      continue;
    }
    const kind = head.slice(head.indexOf(".") + 1);
    const axis = isHoriz ? (base.horiz ?? (base.horiz = { tags: [], scripts: [] })) : (base.vert ?? (base.vert = { tags: [], scripts: [] }));
    if (kind === "BaseTagList" && t.length >= 2) {
      axis.tags = t.slice(1).map((tok) => tok.text.padEnd(4, " ").slice(0, 4));
    } else if (kind === "BaseScriptList" && t.length >= 3) {
      let i = 1;
      while (i < t.length) {
        if (t[i].text === ",") {
          i++;
          continue;
        }
        const script = t[i]?.text;
        const defaultTag = t[i + 1]?.text;
        if (!script || !defaultTag) {
          diagnostics.record(stmt, "unsupported");
          break;
        }
        i += 2;
        const coords: number[] = [];
        for (let k = 0; k < axis.tags.length && i < t.length && t[i].text !== ","; k++) {
          const val = integer(t[i]);
          if (val === null) break;
          coords.push(val);
          i++;
        }
        axis.scripts.push({
          script: script.padEnd(4, " ").slice(0, 4),
          defaultTag: defaultTag.padEnd(4, " ").slice(0, 4),
          coords,
        });
      }
    } else if (kind === "MinMax" && t.length >= 4) {
      const script = t[1].text.padEnd(4, " ").slice(0, 4);
      const min = t[3]?.text === "NULL" ? undefined : integer(t[3]);
      const max = t[4]?.text === "NULL" ? undefined : integer(t[4]);
      const entry = axis.scripts.find((s) => s.script === script);
      if (entry) {
        entry.minMax = {
          ...(typeof min === "number" && { min }),
          ...(typeof max === "number" && { max }),
        };
      }
    } else {
      diagnostics.record(stmt, "unsupported");
    }
  }
}

/** Standalone parser for UFO/source readers that extract project fields from `features.fea`. */
export function parseFeaTables(fea: string): FeaTableOverrides {
  const out = emptyTableOverrides();
  const sink = {
    unsupported: [] as string[],
    warnings: [] as string[],
    entries: [] as { line: number; severity: "error" | "warning"; message: string }[],
    record() {},
    warn() {},
  } as unknown as Diagnostics;
  for (const stmt of parseFea(fea)) {
    if (!stmt.block) continue;
    if (stmt.tokens[0]?.text === "table" && stmt.tokens.length === 2) {
      parseTableBlock(stmt, out, sink);
    }
  }
  return out;
}

const NAME_FIELDS: Readonly<Record<number, keyof FontProject>> = {
  0: "copyright",
  1: "familyName",
  2: "styleName",
  6: "postscriptName",
  7: "trademark",
  8: "manufacturer",
  9: "designer",
  10: "description",
  11: "manufacturerURL",
  12: "designerURL",
  13: "license",
  14: "licenseURL",
  19: "sampleText",
};

/** The language of a name as a BCP-47 tag, where Windows or the Mac have a number for it. */
function languageOf({ platformID, languageID }: FeaNameEntry): string {
  return (platformID === 1 ? MAC_LANG_TO_TAG[languageID] : tagForWindowsLanguage(languageID)) ?? `x-${platformID === 1 ? "mac" : "win"}-${languageID}`;
}
const isEnglish = ({ platformID, languageID }: FeaNameEntry) => (platformID === 1 ? languageID === 0 : languageID === 0x0409);

/**
 * What `table name` says, as fields of a project and as names that have none:
 * a full name or a version in English is kept beside those of other languages,
 * and written as it is. Where a name is there for Windows and the Mac, that
 * for Windows counts, which is the one that fonts have here.
 */
export function namesOfCode(entries: readonly FeaNameEntry[], before: readonly LocalizedName[] = []): { fields: Partial<Record<keyof FontProject, string>>; localizedNames: LocalizedName[] } {
  const fields: Partial<Record<keyof FontProject, string>> = {};
  const localizedNames = [...before];
  for (const entry of [...entries].sort((a, b) => Number(a.platformID !== 1) - Number(b.platformID !== 1))) {
    const field = isEnglish(entry) ? NAME_FIELDS[entry.nameID] : undefined;
    if (field) {
      fields[field] = entry.value;
      continue;
    }
    const name = { nameID: entry.nameID, language: isEnglish(entry) ? "en" : languageOf(entry), value: entry.value };
    const known = localizedNames.findIndex(({ nameID, language }) => nameID === name.nameID && language === name.language);
    if (known >= 0) localizedNames[known] = name;
    else localizedNames.push(name);
  }
  return { fields, localizedNames };
}
