export interface UnicodeBlockDef {
  id: string;
  label: string;
  ranges?: [number, number][];
  explicitCodepoints?: number[];
}

export const UNICODE_BLOCKS: UnicodeBlockDef[] = [
  {
    id: "entire",
    label: "Entire Font",
    // What else the font has comes after these
    ranges: [
      [0x0041, 0x005a],
      [0x0061, 0x007a],
      [0x0030, 0x0039],
      [0x0021, 0x002f],
      [0x003a, 0x0040],
      [0x005b, 0x0060],
      [0x007b, 0x007e],
      [0xfb00, 0xfb04]
    ]
  },
  { id: "drawn", label: "Drawn in Font" },
  { id: "basic-latin", label: "Basic Latin (A-Z, a-z, 0-9)", ranges: [[0x0021, 0x007e]] },
  {
    id: "turkish",
    label: "Turkish (Ç Ğ İ Ö Ş Ü)",
    explicitCodepoints: [
      0x00c7, 0x011e, 0x0130, 0x00d6, 0x015e, 0x00dc,
      0x00e7, 0x011f, 0x0131, 0x00f6, 0x015f, 0x00fc,
      0x00c2, 0x00ce, 0x00db, 0x00e2, 0x00ee, 0x00fb, 0x20ba
    ]
  },
  { id: "latin-1", label: "Latin-1 Supplement", ranges: [[0x00a1, 0x00ff]] },
  { id: "latin-ext-a", label: "Latin Extended-A", ranges: [[0x0100, 0x017f]] },
  { id: "latin-ext-b", label: "Latin Extended-B", ranges: [[0x0180, 0x024f]] },
  { id: "greek", label: "Greek and Coptic", ranges: [[0x0370, 0x03ff]] },
  { id: "cyrillic", label: "Cyrillic", ranges: [[0x0400, 0x04ff]] },
  { id: "armenian", label: "Armenian", ranges: [[0x0531, 0x058f]] },
  { id: "hebrew", label: "Hebrew", ranges: [[0x0591, 0x05f4]] },
  { id: "arabic", label: "Arabic", ranges: [[0x0600, 0x06ff]] },
  { id: "devanagari", label: "Devanagari", ranges: [[0x0900, 0x097f]] },
  { id: "thai", label: "Thai", ranges: [[0x0e00, 0x0e7f]] },
  { id: "georgian", label: "Georgian", ranges: [[0x10a0, 0x10ff]] },
  { id: "hangul-jamo", label: "Hangul Jamo", ranges: [[0x1100, 0x11ff]] },
  { id: "hiragana", label: "Hiragana", ranges: [[0x3041, 0x3096]] },
  { id: "katakana", label: "Katakana", ranges: [[0x30a1, 0x30fa]] },
  { id: "cjk-basic", label: "CJK Ideographs (Sample)", ranges: [[0x4e00, 0x4eff]] },
  {
    id: "punct-currency",
    label: "Punctuation & Currency",
    ranges: [
      [0x2010, 0x2049],
      [0x20a0, 0x20c0]
    ]
  },
  {
    id: "arrows-math",
    label: "Arrows & Math Operators",
    ranges: [
      [0x2190, 0x21ff],
      [0x2200, 0x22ff]
    ]
  },
  {
    id: "shapes-symbols",
    label: "Geometric Shapes & Symbols",
    ranges: [
      [0x25a0, 0x25ff],
      [0x2600, 0x26ff]
    ]
  },
  {
    id: "ligatures",
    label: "Ligatures & Presentation",
    ranges: [[0xfb00, 0xfb06]]
  }
];

/** The list of all letters. It begins with those that every font needs, drawn or not. */
export const ENTIRE_FONT = "entire";

export function expandBlockCodepoints(blockId: string): number[] {
  const def = UNICODE_BLOCKS.find((b) => b.id === blockId);
  if (!def) return [];
  if (def.explicitCodepoints) return def.explicitCodepoints;
  const out: number[] = [];
  for (const [start, end] of def.ranges ?? []) {
    for (let cp = start; cp <= end; cp++) {
      // Skip non-printing control / soft hyphen slots
      if (cp === 0x00ad || (cp >= 0x007f && cp <= 0x009f)) continue;
      out.push(cp);
    }
  }
  return out;
}
