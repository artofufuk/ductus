import type { FontProject } from "@ductus/shared";
import {
  BinaryWriter,
  calcSearchParams,
  encodeAscii,
  encodeUtf16BE,
} from "./binary.js";
import type { CompiledGlyphInfo, GlyfBuildResult } from "./glyf.js";

/**
 * Standard 258 Macintosh glyph names for post table version 2.0.
 */
const MAC_STANDARD_NAMES: readonly string[] = [
  ".notdef", ".null", "nonmarkingreturn", "space", "exclam", "quotedbl", "numbersign", "dollar",
  "percent", "ampersand", "quotesingle", "parenleft", "parenright", "asterisk", "plus", "comma",
  "hyphen", "period", "slash", "zero", "one", "two", "three", "four",
  "five", "six", "seven", "eight", "nine", "colon", "semicolon", "less",
  "equal", "greater", "question", "at", "A", "B", "C", "D",
  "E", "F", "G", "H", "I", "J", "K", "L",
  "M", "N", "O", "P", "Q", "R", "S", "T",
  "U", "V", "W", "X", "Y", "Z", "bracketleft", "backslash",
  "bracketright", "asciicircum", "underscore", "grave", "a", "b", "c", "d",
  "e", "f", "g", "h", "i", "j", "k", "l",
  "m", "n", "o", "p", "q", "r", "s", "t",
  "u", "v", "w", "x", "y", "z", "braceleft", "bar",
  "braceright", "asciitilde", "Adieresis", "Aring", "Ccedilla", "Eacute", "Ntilde", "Odieresis",
  "Udieresis", "aacute", "agrave", "acircumflex", "adieresis", "atilde", "aring", "ccedilla",
  "eacute", "egrave", "ecircumflex", "edieresis", "iacute", "igrave", "icircumflex", "idieresis",
  "ntilde", "oacute", "ograve", "ocircumflex", "odieresis", "otilde", "uacute", "ugrave",
  "ucircumflex", "udieresis", "dagger", "degree", "cent", "sterling", "section", "bullet",
  "paragraph", "germandbls", "registered", "copyright", "trademark", "acute", "dieresis", "notequal",
  "AE", "Oslash", "infinity", "plusminus", "lessequal", "greaterequal", "yen", "mu",
  "partialdiff", "summation", "product", "pi", "integral", "ordfeminine", "ordmasculine", "Omega",
  "ae", "oslash", "questiondown", "exclamdown", "logicalnot", "radical", "florin", "approxequal",
  "Delta", "guillemotleft", "guillemotright", "ellipsis", "nonbreakingspace", "Agrave", "Atilde", "Otilde",
  "OE", "oe", "endash", "emdash", "quotedblleft", "quotedblright", "quoteleft", "quoteright",
  "divide", "lozenge", "ydieresis", "Ydieresis", "fraction", "currency", "guilsinglleft", "guilsinglright",
  "fi", "fl", "daggerdbl", "periodcentered", "quotesinglbase", "quotedblbase", "perthousand", "Acircumflex",
  "Ecircumflex", "Aacute", "Edieresis", "Egrave", "Iacute", "Icircumflex", "Idieresis", "Igrave",
  "Oacute", "Ocircumflex", "apple", "Ograve", "Uacute", "Ucircumflex", "Ugrave", "dotlessi",
  "circumflex", "tilde", "macron", "breve", "dotaccent", "ring", "cedilla", "hungarumlaut",
  "ogonek", "caron", "Lslash", "lslash", "Scaron", "scaron", "Zcaron", "zcaron",
  "brokenbar", "Eth", "eth", "Yacute", "yacute", "Thorn", "thorn", "minus",
  "multiply", "onesuperior", "twosuperior", "threesuperior", "onehalf", "onequarter", "threequarters", "franc",
  "Gbreve", "gbreve", "Idotaccent", "Scedilla", "scedilla", "Cacute", "cacute", "Ccaron",
  "ccaron", "dcroat",
];

const MAC_NAME_TO_INDEX = new Map<string, number>();
for (let i = 0; i < MAC_STANDARD_NAMES.length; i++) {
  MAC_NAME_TO_INDEX.set(MAC_STANDARD_NAMES[i], i);
}

const TURKISH_CODEPOINTS = new Set<number>([
  0x011e, // Ğ
  0x011f, // ğ
  0x0130, // İ
  0x0131, // ı
  0x015e, // Ş
  0x015f, // ş
]);

function detectStyleFlags(project: FontProject): { isBold: boolean; isItalic: boolean; weightClass: number } {
  const style = (project.styleName || "Regular").toLowerCase();
  const isItalic =
    (project.metrics.italicAngle !== 0 && Number.isFinite(project.metrics.italicAngle)) ||
    style.includes("italic") ||
    style.includes("oblique");

  let weightClass = 400;
  if (style.includes("thin") || style.includes("hairline")) weightClass = 100;
  else if (style.includes("extralight") || style.includes("ultralight")) weightClass = 200;
  else if (style.includes("light")) weightClass = 300;
  else if (style.includes("medium")) weightClass = 500;
  else if (style.includes("semibold") || style.includes("demibold")) weightClass = 600;
  else if (style.includes("extrabold") || style.includes("ultrabold")) weightClass = 800;
  else if (style.includes("black") || style.includes("heavy")) weightClass = 900;
  else if (style.includes("bold")) weightClass = 700;

  const isBold = weightClass >= 700;
  return { isBold, isItalic, weightClass };
}

export function buildHeadTable(
  project: FontProject,
  glyfResult: GlyfBuildResult,
  timestampSeconds: number
): Uint8Array {
  const { isBold, isItalic } = detectStyleFlags(project);
  const macStyle = (isBold ? 1 : 0) | (isItalic ? 2 : 0);
  const revision = (project.versionMajor || 1) + (project.versionMinor || 0) / 1000;

  const w = new BinaryWriter(54);
  w.uint16(1); // majorVersion
  w.uint16(0); // minorVersion
  w.fixed1616(revision); // fontRevision
  w.uint32(0); // checkSumAdjustment (patched after full font assembly)
  w.uint32(0x5f0f3cf5); // magicNumber
  w.uint16(0x000b); // flags: baseline at y=0, lsb at x=0, integer ppem
  w.uint16(Math.round(project.metrics.unitsPerEm || 1000)); // unitsPerEm
  w.longDateTime(timestampSeconds); // created
  w.longDateTime(timestampSeconds); // modified
  w.int16(glyfResult.globalBBox.xMin);
  w.int16(glyfResult.globalBBox.yMin);
  w.int16(glyfResult.globalBBox.xMax);
  w.int16(glyfResult.globalBBox.yMax);
  w.uint16(macStyle);
  w.uint16(8); // lowestRecPPEM
  w.int16(2); // fontDirectionHint
  w.int16(1); // indexToLocFormat (1 = long 32-bit offsets)
  w.int16(0); // glyphDataFormat
  return w.toUint8Array();
}

export function buildHheaTable(
  project: FontProject,
  glyfResult: GlyfBuildResult
): Uint8Array {
  const m = project.metrics;
  const italicAngle = m.italicAngle || 0;
  let caretSlopeRise = 1;
  let caretSlopeRun = 0;
  if (Math.abs(italicAngle) > 1e-4) {
    caretSlopeRise = 1000;
    caretSlopeRun = Math.round(Math.tan((-italicAngle * Math.PI) / 180) * 1000);
  }

  const w = new BinaryWriter(36);
  w.uint16(1); // majorVersion
  w.uint16(0); // minorVersion
  w.int16(Math.round(m.ascender));
  w.int16(Math.round(m.descender));
  w.int16(Math.round(m.lineGap || 0));
  w.uint16(glyfResult.advanceWidthMax);
  w.int16(glyfResult.minLeftSideBearing);
  w.int16(glyfResult.minRightSideBearing);
  w.int16(glyfResult.xMaxExtent);
  w.int16(caretSlopeRise);
  w.int16(caretSlopeRun);
  w.int16(0); // caretOffset
  w.int16(0); // reserved
  w.int16(0); // reserved
  w.int16(0); // reserved
  w.int16(0); // reserved
  w.int16(0); // metricDataFormat
  w.uint16(glyfResult.glyphs.length); // numberOfHMetrics
  return w.toUint8Array();
}

export function buildMaxpTable(glyfResult: GlyfBuildResult): Uint8Array {
  const w = new BinaryWriter(32);
  w.uint32(0x00010000); // version 1.0 (TrueType outlines)
  w.uint16(glyfResult.glyphs.length);
  w.uint16(glyfResult.maxPoints);
  w.uint16(glyfResult.maxContours);
  w.uint16(glyfResult.maxCompositePoints);
  w.uint16(glyfResult.maxCompositeContours);
  w.uint16(2); // maxZones
  w.uint16(0); // maxTwilightPoints
  w.uint16(0); // maxStorage
  w.uint16(0); // maxFunctionDefs
  w.uint16(0); // maxInstructionDefs
  w.uint16(0); // maxStackElements
  w.uint16(0); // maxSizeOfInstructions
  w.uint16(glyfResult.maxComponentElements);
  w.uint16(glyfResult.maxComponentDepth);
  return w.toUint8Array();
}

export function collectCodepointMap(glyphs: CompiledGlyphInfo[]): Map<number, number> {
  const cpMap = new Map<number, number>();
  for (const g of glyphs) {
    const cps: number[] = [];
    if (typeof g.glyph.unicode === "number" && Number.isInteger(g.glyph.unicode)) {
      cps.push(g.glyph.unicode);
    }
    if (g.glyph.unicodes) {
      for (const u of g.glyph.unicodes) {
        if (typeof u === "number" && Number.isInteger(u)) {
          cps.push(u);
        }
      }
    }
    for (const cp of cps) {
      if (cp >= 0 && cp <= 0x10ffff && !cpMap.has(cp)) {
        cpMap.set(cp, g.gid);
      }
    }
  }
  return cpMap;
}

export function buildOS2Table(
  project: FontProject,
  glyfResult: GlyfBuildResult,
  cpMap: Map<number, number>,
  hasGpos: boolean,
  gsubMaxContext = 0
): Uint8Array {
  const m = project.metrics;
  const upm = m.unitsPerEm || 1000;
  const { isBold, isItalic, weightClass } = detectStyleFlags(project);

  // Average advance width across non-zero width glyphs
  let widthSum = 0;
  let widthCount = 0;
  for (const g of glyfResult.glyphs) {
    if (g.advanceWidth > 0) {
      widthSum += g.advanceWidth;
      widthCount++;
    }
  }
  const xAvgCharWidth = widthCount > 0 ? Math.round(widthSum / widthCount) : Math.round(upm * 0.5);

  // Unicode ranges & codepage bits
  let ulUnicodeRange1 = 0;
  let ulUnicodeRange2 = 0;
  const ulUnicodeRange3 = 0;
  const ulUnicodeRange4 = 0;

  let firstChar = 0xffff;
  let lastChar = 0;
  let hasTurkish = false;

  for (const cp of cpMap.keys()) {
    const bmpCp = Math.min(cp, 0xffff);
    if (bmpCp < firstChar) firstChar = bmpCp;
    if (bmpCp > lastChar) lastChar = bmpCp;

    if (cp <= 0x007f) ulUnicodeRange1 |= 1 << 0; // Basic Latin
    else if (cp <= 0x00ff) ulUnicodeRange1 |= 1 << 1; // Latin-1 Supplement
    else if (cp <= 0x017f) ulUnicodeRange1 |= 1 << 2; // Latin Extended-A
    else if (cp <= 0x024f) ulUnicodeRange1 |= 1 << 3; // Latin Extended-B
    else if (cp >= 0x0300 && cp <= 0x036f) ulUnicodeRange1 |= 1 << 6; // Combining Diacritical Marks
    else if (cp >= 0x2000 && cp <= 0x206f) ulUnicodeRange1 |= 1 << 31; // General Punctuation
    else if (cp > 0xffff) ulUnicodeRange2 |= 1 << 25; // Non-Plane 0 (bit 57)

    if (TURKISH_CODEPOINTS.has(cp)) {
      hasTurkish = true;
    }
  }

  if (cpMap.size === 0) {
    firstChar = 0x0020;
    lastChar = 0x0020;
  }

  let ulCodePageRange1 = 1 << 0; // Bit 0: Latin 1 (CP1252)
  if (hasTurkish) {
    ulCodePageRange1 |= 1 << 4; // Bit 4: Turkish (CP1254)
  }

  // fsSelection: USE_TYPO_METRICS (bit 7 = 0x0080) | REGULAR (bit 6 = 0x0040)
  let fsSelection = 0x0080; // USE_TYPO_METRICS
  if (isItalic) fsSelection |= 0x0001; // ITALIC
  if (isBold) fsSelection |= 0x0020; // BOLD
  if (!isBold && !isItalic) fsSelection |= 0x0040; // REGULAR

  const winAscent = Math.max(0, Math.round(m.ascender), glyfResult.globalBBox.yMax);
  const winDescent = Math.max(
    0,
    Math.abs(Math.round(m.descender)),
    Math.max(0, -glyfResult.globalBBox.yMin)
  );

  const vendorId = (project.vendorID || "DUCT").slice(0, 4).padEnd(4, " ");

  const w = new BinaryWriter(96);
  w.uint16(4); // version 4
  w.int16(xAvgCharWidth);
  w.uint16(weightClass);
  w.uint16(5); // usWidthClass = Normal
  w.uint16(0); // fsType = Installable
  w.int16(Math.round(upm * 0.65)); // ySubscriptXSize
  w.int16(Math.round(upm * 0.6)); // ySubscriptYSize
  w.int16(0); // ySubscriptXOffset
  w.int16(Math.round(upm * 0.075)); // ySubscriptYOffset
  w.int16(Math.round(upm * 0.65)); // ySuperscriptXSize
  w.int16(Math.round(upm * 0.6)); // ySuperscriptYSize
  w.int16(0); // ySuperscriptXOffset
  w.int16(Math.round(upm * 0.35)); // ySuperscriptYOffset
  w.int16(Math.round(upm * 0.05)); // yStrikeoutSize
  w.int16(Math.round((m.xHeight || upm * 0.5) * 0.5)); // yStrikeoutPosition
  w.int16(0); // sFamilyClass
  w.zeros(10); // panose
  w.uint32(ulUnicodeRange1 >>> 0);
  w.uint32(ulUnicodeRange2 >>> 0);
  w.uint32(ulUnicodeRange3 >>> 0);
  w.uint32(ulUnicodeRange4 >>> 0);
  w.tag(vendorId); // achVendID
  w.uint16(fsSelection);
  w.uint16(firstChar);
  w.uint16(lastChar);
  w.int16(Math.round(m.ascender)); // sTypoAscender
  w.int16(Math.round(m.descender)); // sTypoDescender
  w.int16(Math.round(m.lineGap || 0)); // sTypoLineGap
  w.uint16(winAscent);
  w.uint16(winDescent);
  w.uint32(ulCodePageRange1 >>> 0);
  w.uint32(0); // ulCodePageRange2
  w.int16(Math.round(m.xHeight || 0)); // sxHeight
  w.int16(Math.round(m.capHeight || 0)); // sCapHeight
  w.uint16(0); // usDefaultChar
  w.uint16(0x0020); // usBreakChar
  w.uint16(Math.max(hasGpos ? 2 : 0, gsubMaxContext)); // usMaxContext
  return w.toUint8Array();
}

interface CmapSegment {
  startCode: number;
  endCode: number;
  idDelta: number;
  /** Glyph IDs for startCode..endCode when they do not follow one delta. */
  glyphs: number[] | null;
}

function cmapFormat4Length(segments: CmapSegment[]): number {
  return 16 + segments.length * 8 + segments.reduce((n, s) => n + (s.glyphs ? s.glyphs.length * 2 : 0), 0);
}

/**
 * Segments for cmap format 4. A run of consecutive code points becomes one
 * segment: with idDelta when its glyph IDs follow the code points, otherwise
 * with a glyphIdArray (2 bytes per code point instead of a segment of 8).
 * Glyph order follows the order glyphs were drawn, so the second case is the
 * common one.
 */
function cmapFormat4Segments(bmpEntries: [number, number][]): CmapSegment[] {
  const runs: [number, number][][] = [];
  for (const entry of bmpEntries) {
    if (entry[0] >= 0xffff) continue; // 0xFFFF is reserved for the sentinel
    const run = runs[runs.length - 1];
    if (run && entry[0] === run[run.length - 1][0] + 1) run.push(entry);
    else runs.push([entry]);
  }
  const segments: CmapSegment[] = [];
  for (const run of runs) {
    // Split a run into pieces of one delta; keep a piece as its own segment
    // when that is smaller than listing its glyphs (8 bytes vs 2 per code point).
    const pieces: [number, number][][] = [];
    for (const entry of run) {
      const piece = pieces[pieces.length - 1];
      const delta = (entry[1] - entry[0]) & 0xffff;
      if (piece && ((piece[0][1] - piece[0][0]) & 0xffff) === delta) piece.push(entry);
      else pieces.push([entry]);
    }
    let pending: [number, number][] = [];
    const flushPending = () => {
      if (pending.length === 0) return;
      segments.push({
        startCode: pending[0][0],
        endCode: pending[pending.length - 1][0],
        idDelta: pending.length === 1 ? (pending[0][1] - pending[0][0]) & 0xffff : 0,
        glyphs: pending.length === 1 ? null : pending.map((e) => e[1]),
      });
      pending = [];
    };
    for (const piece of pieces) {
      if (piece.length > 4) {
        flushPending();
        segments.push({
          startCode: piece[0][0],
          endCode: piece[piece.length - 1][0],
          idDelta: (piece[0][1] - piece[0][0]) & 0xffff,
          glyphs: null,
        });
      } else {
        pending.push(...piece);
      }
    }
    flushPending();
  }
  return segments;
}

/**
 * cmap format 4 for the Basic Multilingual Plane. Its length field is 16 bits,
 * so when the code points need more than 64 KB the subtable keeps the lowest
 * ones that fit; the caller then relies on format 12, which lists them all.
 */
function buildCmapFormat4(bmpEntries: [number, number][]): { data: Uint8Array; complete: boolean } {
  const all = cmapFormat4Segments(bmpEntries);
  const sentinel: CmapSegment = { startCode: 0xffff, endCode: 0xffff, idDelta: 1, glyphs: null };
  let segments = [...all, sentinel];
  let complete = true;
  if (cmapFormat4Length(segments) > 0xffff) {
    complete = false;
    let length = 16 + 8; // header and sentinel
    let count = 0;
    while (count < all.length) {
      const next = 8 + (all[count].glyphs ? all[count].glyphs!.length * 2 : 0);
      if (length + next > 0xffff) break;
      length += next;
      count++;
    }
    segments = [...all.slice(0, count), sentinel];
  }

  const segCount = segments.length;
  const { searchRange, entrySelector, rangeShift } = calcSearchParams(segCount, 2);
  const length = cmapFormat4Length(segments);

  const w = new BinaryWriter(length);
  w.uint16(4); // format
  w.uint16(length);
  w.uint16(0); // language
  w.uint16(segCount * 2);
  w.uint16(searchRange);
  w.uint16(entrySelector);
  w.uint16(rangeShift);

  for (const s of segments) w.uint16(s.endCode);
  w.uint16(0); // reservedPad
  for (const s of segments) w.uint16(s.startCode);
  for (const s of segments) w.uint16(s.idDelta);
  // idRangeOffset: bytes from this entry to the segment's first glyphIdArray entry.
  let arrayIndex = 0;
  for (let i = 0; i < segCount; i++) {
    const s = segments[i];
    if (!s.glyphs) {
      w.uint16(0);
      continue;
    }
    w.uint16((segCount - i) * 2 + arrayIndex * 2);
    arrayIndex += s.glyphs.length;
  }
  for (const s of segments) if (s.glyphs) for (const g of s.glyphs) w.uint16(g);

  return { data: w.toUint8Array(), complete };
}

function buildCmapFormat12(allEntries: [number, number][]): Uint8Array {
  interface Group {
    startCharCode: number;
    endCharCode: number;
    startGlyphID: number;
  }

  const groups: Group[] = [];
  for (const [cp, gid] of allEntries) {
    const last = groups.length > 0 ? groups[groups.length - 1] : null;
    if (
      last &&
      cp === last.endCharCode + 1 &&
      gid === last.startGlyphID + (cp - last.startCharCode)
    ) {
      last.endCharCode = cp;
    } else {
      groups.push({ startCharCode: cp, endCharCode: cp, startGlyphID: gid });
    }
  }

  const length = 16 + groups.length * 12;
  const w = new BinaryWriter(length);
  w.uint16(12); // format
  w.uint16(0); // reserved
  w.uint32(length);
  w.uint32(0); // language
  w.uint32(groups.length);
  for (const g of groups) {
    w.uint32(g.startCharCode);
    w.uint32(g.endCharCode);
    w.uint32(g.startGlyphID);
  }
  return w.toUint8Array();
}

export function buildCmapTable(cpMap: Map<number, number>, warnings?: string[]): Uint8Array {
  const allEntries = Array.from(cpMap.entries()).sort((a, b) => a[0] - b[0]);
  const bmpEntries = allEntries.filter(([cp]) => cp <= 0xffff);
  const hasNonBmp = allEntries.some(([cp]) => cp > 0xffff);

  const { data: fmt4, complete } = buildCmapFormat4(bmpEntries);
  if (!complete) {
    warnings?.push(
      "cmap: the BMP code points do not fit a format 4 subtable; it lists the lowest ones, and format 12 lists all"
    );
  }
  const fmt12 = hasNonBmp || !complete ? buildCmapFormat12(allEntries) : null;

  // Encoding records sorted by (platformID, encodingID)
  const records: { platformID: number; encodingID: number; subtable: "fmt4" | "fmt12" }[] = [
    { platformID: 0, encodingID: 3, subtable: "fmt4" },
  ];
  if (fmt12) {
    records.push({ platformID: 0, encodingID: 4, subtable: "fmt12" });
  }
  records.push({ platformID: 3, encodingID: 1, subtable: "fmt4" });
  if (fmt12) {
    records.push({ platformID: 3, encodingID: 10, subtable: "fmt12" });
  }

  const headerSize = 4 + records.length * 8;
  const fmt4Offset = headerSize;
  const fmt12Offset = headerSize + fmt4.length;

  const w = new BinaryWriter(fmt12Offset + (fmt12 ? fmt12.length : 0));
  w.uint16(0); // version
  w.uint16(records.length);
  for (const rec of records) {
    w.uint16(rec.platformID);
    w.uint16(rec.encodingID);
    w.uint32(rec.subtable === "fmt4" ? fmt4Offset : fmt12Offset);
  }
  w.bytes(fmt4);
  if (fmt12) {
    w.bytes(fmt12);
  }
  return w.toUint8Array();
}

function sanitizePostScriptName(name: string): string {
  const cleaned = name.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 63);
  return cleaned.length > 0 ? cleaned : "Untitled-Regular";
}

/**
 * Builds the name table (Windows, Unicode BMP, en-US). `extra` adds records
 * such as the axis and instance names of a variable font (name IDs 256+).
 */
export function buildNameTable(project: FontProject, extra: { nameID: number; value: string }[] = []): Uint8Array {
  const familyName = project.familyName || "Untitled";
  const styleName = project.styleName || "Regular";
  const psName = sanitizePostScriptName(
    project.postscriptName || `${familyName}-${styleName}`
  );
  const versionStr = `Version ${project.versionMajor || 1}.${String(
    project.versionMinor || 0
  ).padStart(3, "0")}`;
  const vendorId = (project.vendorID || "DUCT").slice(0, 4).padEnd(4, " ");
  const fullName =
    styleName.toLowerCase() === "regular" ? familyName : `${familyName} ${styleName}`;
  const uniqueId = `${project.versionMajor || 1}.${String(
    project.versionMinor || 0
  ).padStart(3, "0")};${vendorId.trim()};${psName}`;

  const entries: { nameID: number; value: string }[] = [];
  if (project.copyright) entries.push({ nameID: 0, value: project.copyright });
  entries.push({ nameID: 1, value: familyName });
  entries.push({ nameID: 2, value: styleName });
  entries.push({ nameID: 3, value: uniqueId });
  entries.push({ nameID: 4, value: fullName });
  entries.push({ nameID: 5, value: versionStr });
  entries.push({ nameID: 6, value: psName });
  if (project.trademark) entries.push({ nameID: 7, value: project.trademark });
  if (project.manufacturer) entries.push({ nameID: 8, value: project.manufacturer });
  if (project.designer) entries.push({ nameID: 9, value: project.designer });
  if (project.manufacturerURL) entries.push({ nameID: 11, value: project.manufacturerURL });
  if (project.designerURL) entries.push({ nameID: 12, value: project.designerURL });
  if (project.license) entries.push({ nameID: 13, value: project.license });
  if (project.licenseURL) entries.push({ nameID: 14, value: project.licenseURL });
  entries.push(...extra);

  entries.sort((a, b) => a.nameID - b.nameID);

  const encoded = entries.map((e) => ({
    nameID: e.nameID,
    bytes: encodeUtf16BE(e.value),
  }));

  const count = encoded.length;
  const stringOffset = 6 + count * 12;
  const stringData = new BinaryWriter(256);

  const w = new BinaryWriter(stringOffset + 256);
  w.uint16(0); // format 0
  w.uint16(count);
  w.uint16(stringOffset);

  for (const item of encoded) {
    const offset = stringData.length;
    stringData.bytes(item.bytes);
    w.uint16(3); // platformID: Windows
    w.uint16(1); // encodingID: Unicode BMP
    w.uint16(0x0409); // languageID: en-US
    w.uint16(item.nameID);
    w.uint16(item.bytes.length);
    w.uint16(offset);
  }

  w.bytes(stringData.toUint8Array());
  return w.toUint8Array();
}

export function buildPostTable(
  project: FontProject,
  glyphs: CompiledGlyphInfo[]
): Uint8Array {
  const m = project.metrics;
  const upm = m.unitsPerEm || 1000;

  const w = new BinaryWriter(32 + glyphs.length * 4);
  w.uint32(0x00020000); // version 2.0
  w.fixed1616(m.italicAngle || 0);
  w.int16(Math.round((m.descender || -200) * 0.5)); // underlinePosition
  w.int16(Math.max(1, Math.round(upm * 0.05))); // underlineThickness
  w.uint32(0); // isFixedPitch
  w.uint32(0); // minMemType42
  w.uint32(0); // maxMemType42
  w.uint32(0); // minMemType1
  w.uint32(0); // maxMemType1

  w.uint16(glyphs.length);

  const extraNames: Uint8Array[] = [];
  const extraIndexMap = new Map<string, number>();

  for (const g of glyphs) {
    const macIdx = MAC_NAME_TO_INDEX.get(g.name);
    if (macIdx !== undefined) {
      w.uint16(macIdx);
    } else {
      let extraIdx = extraIndexMap.get(g.name);
      if (extraIdx === undefined) {
        extraIdx = extraNames.length;
        extraIndexMap.set(g.name, extraIdx);
        const ascii = encodeAscii(g.name.slice(0, 255));
        const pascal = new Uint8Array(1 + ascii.length);
        pascal[0] = ascii.length;
        pascal.set(ascii, 1);
        extraNames.push(pascal);
      }
      w.uint16(258 + extraIdx);
    }
  }

  for (const p of extraNames) {
    w.bytes(p);
  }

  return w.toUint8Array();
}
