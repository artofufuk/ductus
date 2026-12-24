// Structural checks for a compiled sfnt (TrueType or CFF OpenType), in the
// spirit of OTS and fontTools: table directory, checksums, and the tables
// the built-in compiler writes. Never throws; work is bounded on hostile data.

export interface Issue {
  table: string;
  message: string;
}

export interface ValidationReport {
  ok: boolean;
  errors: Issue[];
  warnings: Issue[];
}

const MAX_ISSUES = 200;
const WORK_LIMIT = 4_000_000;

class OutOfBounds extends Error {}
class WorkLimit extends Error {}

/** Bounds-checked big-endian reads relative to one table. */
class View {
  constructor(private readonly d: DataView, readonly start: number, readonly length: number) {}
  private at(o: number, n: number): number {
    if (!Number.isInteger(o) || o < 0 || o + n > this.length) throw new OutOfBounds();
    return this.start + o;
  }
  u8(o: number): number { return this.d.getUint8(this.at(o, 1)); }
  u16(o: number): number { return this.d.getUint16(this.at(o, 2)); }
  i16(o: number): number { return this.d.getInt16(this.at(o, 2)); }
  u32(o: number): number { return this.d.getUint32(this.at(o, 4)); }
  i32(o: number): number { return this.d.getInt32(this.at(o, 4)); }
  has(o: number, n: number): boolean { return o >= 0 && o + n <= this.length; }
}

interface Entry { tag: string; tagValue: number; checksum: number; offset: number; length: number }

class Validator {
  readonly errors: Issue[] = [];
  readonly warnings: Issue[] = [];
  private work = 0;
  private readonly dv: DataView;
  private readonly tables = new Map<string, View>();
  numGlyphs = -1;

  constructor(private readonly bytes: Uint8Array) {
    this.dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  error(table: string, message: string): void {
    if (this.errors.length < MAX_ISSUES) this.errors.push({ table, message });
  }
  warn(table: string, message: string): void {
    if (this.warnings.length < MAX_ISSUES) this.warnings.push({ table, message });
  }
  tick(n = 1): void {
    this.work += n;
    if (this.work > WORK_LIMIT) throw new WorkLimit();
  }

  run(): void {
    const b = this.bytes;
    if (b.length < 12) {
      this.error("sfnt", `file is ${b.length} bytes, shorter than an sfnt header`);
      return;
    }
    const file = new View(this.dv, 0, b.length);
    const version = file.u32(0);
    if (version === 0x774f4632 /* wOF2 */ || version === 0x774f4646 /* wOFF */) {
      this.error("sfnt", "WOFF/WOFF2 input is not decoded by the validator; validate the sfnt before encoding");
      return;
    }
    if (version === 0x74746366 /* ttcf */) {
      this.error("sfnt", "font collections are not supported");
      return;
    }
    if (version !== 0x00010000 && version !== 0x4f54544f && version !== 0x74727565) {
      this.error("sfnt", `unknown sfnt version 0x${version.toString(16).padStart(8, "0")}`);
      return;
    }
    const numTables = file.u16(4);
    if (numTables === 0) {
      this.error("sfnt", "table directory is empty");
      return;
    }
    if (12 + numTables * 16 > b.length) {
      this.error("sfnt", `table directory of ${numTables} entries runs past the end of the file`);
      return;
    }
    let p2 = 1, log = 0;
    while (p2 * 2 <= numTables) { p2 *= 2; log++; }
    if (file.u16(6) !== p2 * 16 || file.u16(8) !== log || file.u16(10) !== numTables * 16 - p2 * 16) {
      this.warn("sfnt", "searchRange, entrySelector or rangeShift does not match numTables");
    }

    const entries: Entry[] = [];
    for (let i = 0; i < numTables; i++) {
      const o = 12 + i * 16;
      const tagValue = file.u32(o);
      const tag = String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
      entries.push({ tag, tagValue, checksum: file.u32(o + 4), offset: file.u32(o + 8), length: file.u32(o + 12) });
    }
    for (let i = 1; i < entries.length; i++) {
      if (entries[i].tagValue === entries[i - 1].tagValue) this.error("sfnt", `table '${entries[i].tag}' appears more than once`);
      else if (entries[i].tagValue < entries[i - 1].tagValue) this.error("sfnt", `table directory is not sorted by tag ('${entries[i - 1].tag}' before '${entries[i].tag}')`);
    }
    const dirEnd = 12 + numTables * 16;
    const placed: Entry[] = [];
    for (const e of entries) {
      if (!/^[\x20-\x7e]{4}$/.test(e.tag)) this.error("sfnt", `table tag ${JSON.stringify(e.tag)} is not printable ASCII`);
      if (e.offset % 4 !== 0) this.error(e.tag, `table offset ${e.offset} is not 4-byte aligned`);
      if (e.offset < dirEnd || e.offset + e.length > b.length) {
        this.error(e.tag, `table at ${e.offset} (+${e.length}) lies outside the file data`);
        continue;
      }
      placed.push(e);
      if (!this.tables.has(e.tag)) this.tables.set(e.tag, new View(this.dv, e.offset, e.length));
    }
    placed.sort((a, c) => a.offset - c.offset);
    for (let i = 1; i < placed.length; i++) {
      const prev = placed[i - 1];
      if (placed[i].offset < prev.offset + prev.length) this.error(placed[i].tag, `table overlaps '${prev.tag}'`);
    }

    // Checksums.
    for (const e of placed) {
      let sum = this.checksum(e.offset, e.length);
      if (e.tag === "head" && e.length >= 12) sum = (sum - file.u32(e.offset + 8)) >>> 0;
      if (sum !== e.checksum) this.error(e.tag, `checksum 0x${e.checksum.toString(16)} in the directory, table sums to 0x${sum.toString(16)}`);
    }
    const head = this.tables.get("head");
    if (head && head.has(8, 4)) {
      const whole = this.checksum(0, b.length);
      if (whole !== 0xb1b0afba) this.error("head", "checkSumAdjustment does not make the file sum to 0xB1B0AFBA");
    }

    const required = ["cmap", "head", "hhea", "hmtx", "maxp", "name", "OS/2", "post"];
    for (const tag of required) if (!this.tables.has(tag)) this.error(tag, "required table is missing");
    const hasGlyf = this.tables.has("glyf");
    const hasCff = this.tables.has("CFF ") || this.tables.has("CFF2");
    if (!hasGlyf && !hasCff) this.error("sfnt", "font has neither glyf nor CFF outlines");
    if (version === 0x4f54544f && !hasCff) this.error("sfnt", "OTTO font without a CFF table");
    if (hasGlyf && !this.tables.has("loca")) this.error("loca", "glyf table without loca");

    const steps: [string, () => void][] = [
      ["maxp", () => this.maxp()],
      ["head", () => this.head()],
      ["hhea", () => this.hhea()],
      ["loca", () => this.locaGlyf()],
      ["CFF ", () => this.cff()],
      ["cmap", () => this.cmap()],
      ["name", () => this.name()],
      ["OS/2", () => this.os2()],
      ["post", () => this.post()],
      ["GDEF", () => this.gdef()],
      ["GSUB", () => this.layout("GSUB")],
      ["GPOS", () => this.layout("GPOS")],
    ];
    for (const [tag, step] of steps) {
      try {
        step();
      } catch (e) {
        if (e instanceof WorkLimit) {
          this.warn(tag, "validation stopped early: work limit reached");
          return;
        }
        this.error(tag, e instanceof OutOfBounds ? "data runs past the end of the table" : `could not be read (${String(e)})`);
      }
    }
  }

  private checksum(offset: number, length: number): number {
    const b = this.bytes;
    let sum = 0;
    const end = offset + length;
    for (let i = offset; i < end; i += 4) {
      const v = ((b[i] << 24) | ((i + 1 < end ? b[i + 1] : 0) << 16) | ((i + 2 < end ? b[i + 2] : 0) << 8) | (i + 3 < end ? b[i + 3] : 0)) >>> 0;
      sum = (sum + v) >>> 0;
    }
    return sum;
  }

  private maxp(): void {
    const t = this.tables.get("maxp");
    if (!t) return;
    const v = t.u32(0);
    if (v !== 0x00005000 && v !== 0x00010000) this.error("maxp", `unknown version 0x${v.toString(16)}`);
    if (v === 0x00010000 && t.length < 32) this.error("maxp", `version 1.0 needs 32 bytes, has ${t.length}`);
    this.numGlyphs = t.u16(4);
    if (this.numGlyphs === 0) this.error("maxp", "numGlyphs is 0 (.notdef is required)");
    if (this.tables.has("glyf") && v !== 0x00010000) this.error("maxp", "TrueType outlines need maxp version 1.0");
    if (!this.tables.has("glyf") && v === 0x00010000) this.warn("maxp", "CFF outlines use maxp version 0.5");
  }

  private head(): void {
    const t = this.tables.get("head");
    if (!t) return;
    if (t.length < 54) this.error("head", `table is ${t.length} bytes, needs 54`);
    if (t.u16(0) !== 1) this.error("head", `majorVersion ${t.u16(0)} is not 1`);
    if (t.u32(12) !== 0x5f0f3cf5) this.error("head", "magicNumber is not 0x5F0F3CF5");
    const upm = t.u16(18);
    if (upm < 16 || upm > 16384) this.error("head", `unitsPerEm ${upm} is outside 16..16384`);
    if (t.i16(36) > t.i16(40) || t.i16(38) > t.i16(42)) this.warn("head", "font bounding box has min > max");
    const ilf = t.i16(50);
    if (ilf !== 0 && ilf !== 1) this.error("head", `indexToLocFormat ${ilf} is not 0 or 1`);
    if (t.i16(52) !== 0) this.error("head", "glyphDataFormat is not 0");
  }

  private hhea(): void {
    const t = this.tables.get("hhea");
    if (!t) return;
    if (t.length < 36) this.error("hhea", `table is ${t.length} bytes, needs 36`);
    if (t.u16(0) !== 1) this.error("hhea", `majorVersion ${t.u16(0)} is not 1`);
    if (t.i16(32) !== 0) this.error("hhea", "metricDataFormat is not 0");
    const nhm = t.u16(34);
    if (nhm === 0) this.error("hhea", "numberOfHMetrics is 0");
    if (this.numGlyphs < 0) return;
    if (nhm > this.numGlyphs) this.error("hhea", `numberOfHMetrics ${nhm} exceeds numGlyphs ${this.numGlyphs}`);
    const hmtx = this.tables.get("hmtx");
    if (hmtx) {
      const need = 4 * Math.min(nhm, this.numGlyphs) + 2 * Math.max(0, this.numGlyphs - nhm);
      if (hmtx.length < need) this.error("hmtx", `table is ${hmtx.length} bytes, numGlyphs and numberOfHMetrics need ${need}`);
    }
  }

  private locaGlyf(): void {
    const loca = this.tables.get("loca");
    const glyf = this.tables.get("glyf");
    const head = this.tables.get("head");
    if (!loca || !glyf || !head || this.numGlyphs < 0) return;
    const long = head.u16(50) === 1;
    const n = this.numGlyphs;
    const need = (n + 1) * (long ? 4 : 2);
    if (loca.length < need) {
      this.error("loca", `table is ${loca.length} bytes, ${n} glyphs need ${need}`);
      return;
    }
    const off = (i: number) => (long ? loca.u32(i * 4) : loca.u16(i * 2) * 2);
    let prev = off(0);
    if (prev !== 0) this.warn("loca", `first offset is ${prev}, expected 0`);
    const ranges: [number, number][] = [];
    let bad = false;
    for (let i = 0; i < n; i++) {
      const next = off(i + 1);
      if (next < prev) {
        this.error("loca", `offsets decrease at glyph ${i} (${prev} > ${next})`);
        bad = true;
      } else if (next > glyf.length) {
        this.error("loca", `glyph ${i} ends at ${next}, past glyf length ${glyf.length}`);
        bad = true;
      }
      ranges.push([prev, next]);
      prev = next;
    }
    if (bad) return;
    for (let g = 0; g < n; g++) {
      const [s, e] = ranges[g];
      if (e === s) continue;
      try {
        this.glyph(g, new View(this.dv, glyf.start + s, e - s));
      } catch (err) {
        if (err instanceof OutOfBounds) this.error("glyf", `glyph ${g}: data runs past its loca length`);
        else throw err;
      }
    }
  }

  private glyph(g: number, t: View): void {
    this.tick();
    if (t.length < 10) {
      this.error("glyf", `glyph ${g}: ${t.length} bytes, shorter than a glyph header`);
      return;
    }
    const nc = t.i16(0);
    const xMin = t.i16(2), yMin = t.i16(4), xMax = t.i16(6), yMax = t.i16(8);
    if (nc >= 0) {
      if (nc === 0) return;
      let last = -1;
      for (let i = 0; i < nc; i++) {
        const ep = t.u16(10 + i * 2);
        if (ep <= last && !(i === 0 && ep === 0 && last === -1)) {
          this.error("glyf", `glyph ${g}: endPtsOfContours not increasing at contour ${i}`);
          return;
        }
        last = ep;
      }
      const numPoints = last + 1;
      const insLen = t.u16(10 + nc * 2);
      let p = 12 + nc * 2 + insLen;
      const flags = new Uint8Array(numPoints);
      for (let i = 0; i < numPoints; ) {
        const f = t.u8(p++);
        flags[i++] = f;
        if (f & 8) {
          let rep = t.u8(p++);
          if (i + rep > numPoints) {
            this.error("glyf", `glyph ${g}: flag repeat runs past the point count`);
            return;
          }
          while (rep-- > 0) flags[i++] = f;
        }
      }
      this.tick(numPoints);
      const xs = new Int32Array(numPoints);
      let v = 0;
      for (let i = 0; i < numPoints; i++) {
        const f = flags[i];
        if (f & 2) { const d = t.u8(p++); v += f & 16 ? d : -d; } else if (!(f & 16)) { v += t.i16(p); p += 2; }
        xs[i] = v;
      }
      v = 0;
      let outside = false;
      for (let i = 0; i < numPoints; i++) {
        const f = flags[i];
        if (f & 4) { const d = t.u8(p++); v += f & 32 ? d : -d; } else if (!(f & 32)) { v += t.i16(p); p += 2; }
        if (xs[i] < xMin || xs[i] > xMax || v < yMin || v > yMax) outside = true;
      }
      if (outside) this.error("glyf", `glyph ${g}: points lie outside its bounding box`);
      return;
    }
    if (nc !== -1) this.warn("glyf", `glyph ${g}: numberOfContours ${nc}, composites use -1`);
    let p = 10;
    for (let k = 0; k < 0xffff; k++) {
      this.tick();
      const flags = t.u16(p);
      const gid = t.u16(p + 2);
      if (this.numGlyphs >= 0 && gid >= this.numGlyphs) this.error("glyf", `glyph ${g}: component refers to glyph ${gid}, past numGlyphs ${this.numGlyphs}`);
      if (gid === g) this.error("glyf", `glyph ${g}: component refers to itself`);
      p += 4 + (flags & 1 ? 4 : 2);
      if (flags & 8) p += 2;
      else if (flags & 0x40) p += 4;
      else if (flags & 0x80) p += 8;
      if (p > t.length) throw new OutOfBounds();
      if (!(flags & 0x20)) break;
    }
  }

  private cff(): void {
    const t = this.tables.get("CFF ");
    if (!t) {
      if (this.tables.has("CFF2")) this.warn("CFF2", "CFF2 is not checked");
      return;
    }
    if (t.u8(0) !== 1) this.error("CFF ", `major version ${t.u8(0)} is not 1`);
    const hdrSize = t.u8(2);
    const index = (o: number): { count: number; items: [number, number][]; end: number } => {
      const count = t.u16(o);
      if (count === 0) return { count, items: [], end: o + 2 };
      const offSize = t.u8(o + 2);
      if (offSize < 1 || offSize > 4) throw new Error(`INDEX offSize ${offSize}`);
      const readOff = (i: number) => {
        let v = 0;
        for (let k = 0; k < offSize; k++) v = v * 256 + t.u8(o + 3 + i * offSize + k);
        return v;
      };
      const base = o + 2 + 1 + (count + 1) * offSize - 1;
      const items: [number, number][] = [];
      let prev = readOff(0);
      if (prev !== 1) throw new Error("INDEX first offset is not 1");
      this.tick(count);
      for (let i = 1; i <= count; i++) {
        const next = readOff(i);
        if (next < prev) throw new Error("INDEX offsets decrease");
        items.push([base + prev, base + next]);
        prev = next;
      }
      if (!t.has(base, prev)) throw new OutOfBounds();
      return { count, items, end: base + prev };
    };
    const names = index(hdrSize);
    const tops = index(names.end);
    if (tops.count !== 1) this.error("CFF ", `Top DICT INDEX has ${tops.count} entries, expected 1`);
    if (tops.count === 0) return;
    const [ds, de] = tops.items[0];
    let charStrings = -1;
    const operands: number[] = [];
    for (let p = ds; p < de; ) {
      this.tick();
      const b0 = t.u8(p);
      if (b0 <= 21) {
        let op = b0;
        p++;
        if (b0 === 12) op = 1200 + t.u8(p++);
        if (op === 17) charStrings = operands[operands.length - 1] ?? -1;
        operands.length = 0;
      } else if (b0 === 28) { operands.push(t.i16(p + 1)); p += 3; }
      else if (b0 === 29) { operands.push(t.i32(p + 1)); p += 5; }
      else if (b0 === 30) {
        p++;
        for (;;) { const n = t.u8(p++); if ((n & 0xf) === 0xf || (n >> 4) === 0xf) break; }
        operands.push(0);
      } else if (b0 >= 32 && b0 <= 246) { operands.push(b0 - 139); p++; }
      else if (b0 >= 247 && b0 <= 250) { operands.push((b0 - 247) * 256 + t.u8(p + 1) + 108); p += 2; }
      else if (b0 >= 251 && b0 <= 254) { operands.push(-(b0 - 251) * 256 - t.u8(p + 1) - 108); p += 2; }
      else throw new Error(`bad DICT byte ${b0}`);
    }
    if (charStrings <= 0 || charStrings >= t.length) {
      this.error("CFF ", "Top DICT has no valid CharStrings offset");
      return;
    }
    const cs = index(charStrings);
    if (this.numGlyphs >= 0 && cs.count !== this.numGlyphs) this.error("CFF ", `${cs.count} charstrings, maxp numGlyphs is ${this.numGlyphs}`);
  }

  private glyphOk(table: string, what: string, gid: number): boolean {
    if (this.numGlyphs >= 0 && gid >= this.numGlyphs) {
      this.error(table, `${what} glyph ${gid} is not below numGlyphs ${this.numGlyphs}`);
      return false;
    }
    return true;
  }

  private cmap(): void {
    const t = this.tables.get("cmap");
    if (!t) return;
    if (t.u16(0) !== 0) this.error("cmap", `version ${t.u16(0)} is not 0`);
    const n = t.u16(2);
    let prevKey = -1;
    const seen = new Set<number>();
    for (let i = 0; i < n; i++) {
      const pid = t.u16(4 + i * 8), eid = t.u16(6 + i * 8), off = t.u32(8 + i * 8);
      const key = pid * 65536 + eid;
      if (key <= prevKey) this.warn("cmap", "encoding records are not sorted by platform and encoding");
      prevKey = key;
      if (off >= t.length) {
        this.error("cmap", `subtable ${pid}/${eid} offset ${off} is outside the table`);
        continue;
      }
      if (seen.has(off)) continue;
      seen.add(off);
      try {
        this.cmapSubtable(t, off, `${pid}/${eid}`);
      } catch (e) {
        if (e instanceof OutOfBounds) this.error("cmap", `subtable ${pid}/${eid} runs past the end of the table`);
        else throw e;
      }
    }
  }

  private cmapSubtable(t: View, o: number, id: string): void {
    const format = t.u16(o);
    const where = `subtable ${id} format ${format}`;
    if (format === 4) {
      const len = t.u16(o + 2);
      if (!t.has(o, len)) this.error("cmap", `${where}: length ${len} runs past the table`);
      const segX2 = t.u16(o + 6);
      if (segX2 === 0 || segX2 % 2) {
        this.error("cmap", `${where}: segCountX2 ${segX2} is not a positive even number`);
        return;
      }
      const seg = segX2 / 2;
      const ends = o + 14, starts = ends + segX2 + 2, deltas = starts + segX2, ros = deltas + segX2;
      if (!t.has(o, 16 + segX2 * 4)) throw new OutOfBounds();
      if (t.u16(ends + segX2) !== 0) this.warn("cmap", `${where}: reservedPad is not 0`);
      let prevEnd = -1;
      for (let i = 0; i < seg; i++) {
        const end = t.u16(ends + i * 2), start = t.u16(starts + i * 2);
        if (start > end) this.error("cmap", `${where}: segment ${i} starts after it ends`);
        if (start <= prevEnd) this.error("cmap", `${where}: segments are not sorted or overlap at ${i}`);
        prevEnd = Math.max(prevEnd, end);
      }
      if (t.u16(ends + (seg - 1) * 2) !== 0xffff) {
        this.error("cmap", `${where}: last segment does not end at 0xFFFF`);
      }
      let badGlyphs = 0;
      for (let i = 0; i < seg; i++) {
        const end = t.u16(ends + i * 2), start = t.u16(starts + i * 2);
        if (start > end) continue;
        const delta = t.u16(deltas + i * 2), ro = t.u16(ros + i * 2);
        this.tick(end - start + 1);
        for (let c = start; c <= end; c++) {
          let gid: number;
          if (ro === 0) gid = (c + delta) & 0xffff;
          else {
            const addr = ros + i * 2 + ro + 2 * (c - start);
            if (!t.has(addr, 2)) {
              this.error("cmap", `${where}: idRangeOffset of segment ${i} points outside the table`);
              break;
            }
            const raw = t.u16(addr);
            gid = raw === 0 ? 0 : (raw + delta) & 0xffff;
          }
          if (c === 0xffff) continue;
          if (this.numGlyphs >= 0 && gid >= this.numGlyphs && badGlyphs++ < 5) {
            this.error("cmap", `${where}: U+${c.toString(16).toUpperCase().padStart(4, "0")} maps to glyph ${gid}, past numGlyphs ${this.numGlyphs}`);
          }
        }
      }
    } else if (format === 12 || format === 13) {
      const len = t.u32(o + 4);
      if (!t.has(o, len)) this.error("cmap", `${where}: length ${len} runs past the table`);
      const groups = t.u32(o + 12);
      if (!t.has(o + 16, groups * 12)) throw new OutOfBounds();
      let prevEnd = -1;
      for (let i = 0; i < groups; i++) {
        this.tick();
        const s = t.u32(o + 16 + i * 12), e = t.u32(o + 20 + i * 12), g = t.u32(o + 24 + i * 12);
        if (s > e) this.error("cmap", `${where}: group ${i} starts after it ends`);
        if (s <= prevEnd) this.error("cmap", `${where}: groups are not sorted or overlap at ${i}`);
        if (e > 0x10ffff) this.error("cmap", `${where}: group ${i} goes past U+10FFFF`);
        const last = format === 12 ? g + (e - s) : g;
        if (this.numGlyphs >= 0 && last >= this.numGlyphs) this.error("cmap", `${where}: group ${i} maps to glyph ${last}, past numGlyphs ${this.numGlyphs}`);
        prevEnd = Math.max(prevEnd, e);
      }
    } else if (format === 0) {
      for (let i = 0; i < 256; i++) this.glyphOk("cmap", `${where}: mapped`, t.u8(o + 6 + i));
    } else if (format === 6) {
      const count = t.u16(o + 8);
      for (let i = 0; i < count; i++) if (!this.glyphOk("cmap", `${where}: mapped`, t.u16(o + 10 + i * 2))) break;
    } else if (format === 14) {
      t.u32(o + 2);
    } else {
      this.warn("cmap", `${where}: format is not checked`);
    }
  }

  private name(): void {
    const t = this.tables.get("name");
    if (!t) return;
    const format = t.u16(0);
    if (format > 1) this.error("name", `format ${format} is not 0 or 1`);
    const count = t.u16(2), storage = t.u16(4);
    if (storage > t.length) {
      this.error("name", `string storage offset ${storage} is past the table end`);
      return;
    }
    let prev = -1;
    let unsorted = false;
    for (let i = 0; i < count; i++) {
      const r = 6 + i * 12;
      const key = ((t.u16(r) * 65536 + t.u16(r + 2)) * 65536 + t.u16(r + 4)) * 65536 + t.u16(r + 6);
      if (key < prev) unsorted = true;
      prev = key;
      const len = t.u16(r + 8), off = t.u16(r + 10);
      if (storage + off + len > t.length) this.error("name", `record ${i} (nameID ${t.u16(r + 6)}) string runs past the table`);
    }
    if (unsorted) this.warn("name", "name records are not sorted");
    if (storage < 6 + count * 12) this.error("name", "string storage overlaps the name records");
  }

  private os2(): void {
    const t = this.tables.get("OS/2");
    if (!t) return;
    const v = t.u16(0);
    const need = [78, 86, 96, 96, 96, 100][v];
    if (need === undefined) this.error("OS/2", `unknown version ${v}`);
    else if (t.length < need) this.error("OS/2", `version ${v} needs ${need} bytes, has ${t.length}`);
    const weight = t.u16(4);
    if (weight < 1 || weight > 1000) this.warn("OS/2", `usWeightClass ${weight} is outside 1..1000`);
    const width = t.u16(6);
    if (width < 1 || width > 9) this.warn("OS/2", `usWidthClass ${width} is outside 1..9`);
  }

  private post(): void {
    const t = this.tables.get("post");
    if (!t) return;
    const v = t.u32(0);
    if (t.length < 32) this.error("post", `table is ${t.length} bytes, needs 32`);
    if (v === 0x00020000) {
      const n = t.u16(32);
      if (this.numGlyphs >= 0 && n !== this.numGlyphs) this.error("post", `numGlyphs ${n} differs from maxp numGlyphs ${this.numGlyphs}`);
      let maxIndex = 0;
      for (let i = 0; i < n; i++) maxIndex = Math.max(maxIndex, t.u16(34 + i * 2));
      let p = 34 + n * 2, names = 0;
      while (p < t.length) {
        this.tick();
        p += 1 + t.u8(p);
        names++;
      }
      if (p > t.length) this.error("post", "glyph name strings run past the table");
      if (maxIndex >= 258 + names) this.error("post", `glyphNameIndex ${maxIndex} refers past the ${names} names stored`);
    } else if (v !== 0x00010000 && v !== 0x00025000 && v !== 0x00030000) {
      this.error("post", `unknown version 0x${v.toString(16)}`);
    }
  }

  private coverage(table: string, t: View, o: number, seen: Set<number>): void {
    if (seen.has(o)) return;
    seen.add(o);
    const format = t.u16(o);
    const n = t.u16(o + 2);
    this.tick(n);
    if (format === 1) {
      let prev = -1;
      for (let i = 0; i < n; i++) {
        const g = t.u16(o + 4 + i * 2);
        if (g <= prev) { this.error(table, `coverage at ${o} is not sorted`); return; }
        if (!this.glyphOk(table, `coverage at ${o}:`, g)) return;
        prev = g;
      }
    } else if (format === 2) {
      let prevEnd = -1;
      for (let i = 0; i < n; i++) {
        const s = t.u16(o + 4 + i * 6), e = t.u16(o + 6 + i * 6);
        if (s > e || s <= prevEnd) { this.error(table, `coverage at ${o} ranges are not sorted`); return; }
        if (!this.glyphOk(table, `coverage at ${o}:`, e)) return;
        prevEnd = e;
      }
    } else this.error(table, `coverage at ${o} has unknown format ${format}`);
  }

  private classDef(table: string, t: View, o: number): void {
    const format = t.u16(o);
    if (format === 1) {
      const start = t.u16(o + 2), n = t.u16(o + 4);
      t.u16(o + 4 + n * 2);
      if (n > 0) this.glyphOk(table, `class definition at ${o}:`, start + n - 1);
    } else if (format === 2) {
      const n = t.u16(o + 2);
      this.tick(n);
      let prevEnd = -1;
      for (let i = 0; i < n; i++) {
        const s = t.u16(o + 4 + i * 6), e = t.u16(o + 6 + i * 6);
        if (s > e || s <= prevEnd) { this.error(table, `class definition at ${o} ranges are not sorted`); return; }
        if (!this.glyphOk(table, `class definition at ${o}:`, e)) return;
        prevEnd = e;
      }
    } else this.error(table, `class definition at ${o} has unknown format ${format}`);
  }

  private gdef(): void {
    const t = this.tables.get("GDEF");
    if (!t) return;
    const major = t.u16(0), minor = t.u16(2);
    if (major !== 1) { this.error("GDEF", `majorVersion ${major} is not 1`); return; }
    const offsets = [t.u16(4), t.u16(6), t.u16(8), t.u16(10)];
    const sub = (o: number, what: string) => {
      if (o !== 0 && o >= t.length) { this.error("GDEF", `${what} offset ${o} is outside the table`); return false; }
      return o !== 0;
    };
    if (sub(offsets[0], "GlyphClassDef")) this.classDef("GDEF", t, offsets[0]);
    sub(offsets[1], "AttachList");
    sub(offsets[2], "LigCaretList");
    if (sub(offsets[3], "MarkAttachClassDef")) this.classDef("GDEF", t, offsets[3]);
    if (minor >= 2) {
      const m = t.u16(12);
      if (sub(m, "MarkGlyphSetsDef")) {
        const n = t.u16(m + 2);
        const seen = new Set<number>();
        for (let i = 0; i < n; i++) {
          const co = m + t.u32(m + 4 + i * 4);
          if (co >= t.length) this.error("GDEF", `mark glyph set ${i} offset is outside the table`);
          else this.coverage("GDEF", t, co, seen);
        }
      }
    }
    if (minor >= 3) {
      const vs = t.u32(14);
      if (vs !== 0 && vs >= t.length) this.error("GDEF", `ItemVariationStore offset ${vs} is outside the table`);
    }
  }

  private layout(tag: "GSUB" | "GPOS"): void {
    const t = this.tables.get(tag);
    if (!t) return;
    const major = t.u16(0), minor = t.u16(2);
    if (major !== 1 || minor > 1) { this.error(tag, `version ${major}.${minor} is not 1.0 or 1.1`); return; }
    const scripts = t.u16(4), features = t.u16(6), lookups = t.u16(8);
    for (const [o, what] of [[scripts, "ScriptList"], [features, "FeatureList"], [lookups, "LookupList"]] as const) {
      if (o === 0 || o >= t.length) { this.error(tag, `${what} offset ${o} is outside the table`); return; }
    }
    if (minor === 1) {
      const fv = t.u32(10);
      if (fv !== 0 && fv >= t.length) this.error(tag, `FeatureVariations offset ${fv} is outside the table`);
    }
    // Scripts.
    const sc = t.u16(scripts);
    for (let i = 0; i < sc; i++) {
      const so = scripts + t.u16(scripts + 2 + i * 6 + 4);
      if (so >= t.length) this.error(tag, `script ${i} offset is outside the table`);
    }
    const lookupCount = t.u16(lookups);
    // Features.
    const fc = t.u16(features);
    for (let i = 0; i < fc; i++) {
      const fo = features + t.u16(features + 2 + i * 6 + 4);
      const n = t.u16(fo + 2);
      for (let k = 0; k < n; k++) {
        const li = t.u16(fo + 4 + k * 2);
        if (li >= lookupCount) this.error(tag, `feature ${i} refers to lookup ${li}, only ${lookupCount} exist`);
      }
    }
    const seen = new Set<number>();
    const ext = tag === "GSUB" ? 7 : 9;
    for (let i = 0; i < lookupCount; i++) {
      const lo = lookups + t.u16(lookups + 2 + i * 2);
      const type = t.u16(lo), flag = t.u16(lo + 2), n = t.u16(lo + 4);
      if (type === 0 || type > (tag === "GSUB" ? 8 : 9)) { this.error(tag, `lookup ${i} has unknown type ${type}`); continue; }
      if (flag & 0x10) t.u16(lo + 6 + n * 2);
      for (let k = 0; k < n; k++) {
        this.tick();
        let so = lo + t.u16(lo + 6 + k * 2);
        let st = type;
        if (type === ext) {
          if (t.u16(so) !== 1) { this.error(tag, `lookup ${i} extension subtable has format ${t.u16(so)}`); continue; }
          st = t.u16(so + 2);
          so = so + t.u32(so + 4);
          if (st === ext) { this.error(tag, `lookup ${i} extension points to another extension`); continue; }
        }
        if (so >= t.length) { this.error(tag, `lookup ${i} subtable ${k} offset is outside the table`); continue; }
        try {
          this.subtable(tag, t, so, st, lookupCount, seen);
        } catch (e) {
          if (e instanceof OutOfBounds) this.error(tag, `lookup ${i} subtable ${k} runs past the end of the table`);
          else throw e;
        }
      }
    }
  }

  private subtable(tag: "GSUB" | "GPOS", t: View, o: number, type: number, lookupCount: number, seen: Set<number>): void {
    const format = t.u16(o);
    const cov = (rel: number) => this.coverage(tag, t, o + t.u16(rel), seen);
    const glyphs = (at: number, n: number, what: string) => {
      this.tick(n);
      for (let i = 0; i < n; i++) if (!this.glyphOk(tag, what, t.u16(at + i * 2))) return;
    };
    const lookupRecords = (at: number, n: number) => {
      for (let i = 0; i < n; i++) {
        const li = t.u16(at + i * 4 + 2);
        if (li >= lookupCount) this.error(tag, `contextual subtable refers to lookup ${li}, only ${lookupCount} exist`);
      }
    };
    const isContext = (tag === "GSUB" && type === 5) || (tag === "GPOS" && type === 7);
    const isChain = (tag === "GSUB" && type === 6) || (tag === "GPOS" && type === 8);
    if (isContext && format === 3) {
      const gc = t.u16(o + 2), lc = t.u16(o + 4);
      for (let i = 0; i < gc; i++) cov(o + 6 + i * 2);
      lookupRecords(o + 6 + gc * 2, lc);
      return;
    }
    if (isChain && format === 3) {
      let p = o + 2;
      for (let part = 0; part < 3; part++) {
        const n = t.u16(p);
        for (let i = 0; i < n; i++) cov(p + 2 + i * 2);
        p += 2 + n * 2;
      }
      lookupRecords(p + 2, t.u16(p));
      return;
    }
    if (isContext || isChain) {
      if (format !== 1 && format !== 2) { this.error(tag, `contextual subtable has unknown format ${format}`); return; }
      cov(o + 2);
      if (format === 2) {
        if (isContext) this.classDef(tag, t, o + t.u16(o + 4));
        else for (let i = 0; i < 3; i++) { const c = t.u16(o + 4 + i * 2); if (c) this.classDef(tag, t, o + c); }
      }
      return;
    }
    cov(o + 2);
    if (tag === "GSUB") {
      if (type === 1) {
        if (format === 2) glyphs(o + 6, t.u16(o + 4), "single substitution output");
        else if (format !== 1) this.error(tag, `single substitution has unknown format ${format}`);
      } else if (type === 2 || type === 3) {
        const n = t.u16(o + 4);
        for (let i = 0; i < n; i++) {
          const so = o + t.u16(o + 6 + i * 2);
          glyphs(so + 2, t.u16(so), type === 2 ? "multiple substitution output" : "alternate");
        }
      } else if (type === 4) {
        const n = t.u16(o + 4);
        for (let i = 0; i < n; i++) {
          const so = o + t.u16(o + 6 + i * 2);
          const m = t.u16(so);
          for (let k = 0; k < m; k++) {
            const lo = so + t.u16(so + 2 + k * 2);
            this.glyphOk(tag, "ligature output", t.u16(lo));
            glyphs(lo + 4, Math.max(0, t.u16(lo + 2) - 1), "ligature component");
          }
        }
      } else if (type === 8) {
        let p = o + 4;
        for (let part = 0; part < 2; part++) {
          const n = t.u16(p);
          for (let i = 0; i < n; i++) cov(p + 2 + i * 2);
          p += 2 + n * 2;
        }
        glyphs(p + 2, t.u16(p), "reverse chaining substitute");
      }
    } else {
      if (type === 2 && format === 2) {
        this.classDef(tag, t, o + t.u16(o + 8));
        this.classDef(tag, t, o + t.u16(o + 10));
      } else if (type >= 4 && type <= 6) {
        cov(o + 4);
      }
    }
  }
}

/**
 * Checks the structure of a compiled sfnt (TTF or OTF). Returns every
 * problem found; never throws, and stops early on a work limit.
 */
export function validateFont(bytes: Uint8Array): ValidationReport {
  const v = new Validator(bytes);
  try {
    v.run();
  } catch (e) {
    if (e instanceof WorkLimit) v.warn("sfnt", "validation stopped early: work limit reached");
    else v.error("sfnt", e instanceof OutOfBounds ? "data runs past the end of the file" : `could not be read (${String(e)})`);
  }
  return { ok: v.errors.length === 0, errors: v.errors, warnings: v.warnings };
}
