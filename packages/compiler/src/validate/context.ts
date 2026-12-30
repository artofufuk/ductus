/** What the checks share: bounds-checked reads, a limit on work, and the report. */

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
/** Points, glyphs, code points and records looked at before the checks stop. */
const WORK_LIMIT = 4_000_000;

/** A read past the end of a table. */
export class OutOfBounds extends Error {}
/** The font asks for more work than WORK_LIMIT. */
export class WorkLimit extends Error {}

/** Bounds-checked big-endian reads relative to the start of a table or part of one. */
export class View {
  constructor(
    private readonly data: DataView,
    private readonly start: number,
    readonly length: number
  ) {}

  private at(offset: number, size: number): number {
    if (!this.has(offset, size)) throw new OutOfBounds();
    return this.start + offset;
  }

  has(offset: number, size: number): boolean {
    return offset >= 0 && size >= 0 && offset + size <= this.length;
  }

  /** Verifies that `count` records of `itemSize` bytes fit starting at `offset`. */
  checkCount(offset: number, count: number, itemSize: number): void {
    if (!Number.isInteger(count) || count < 0 || !Number.isFinite(itemSize) || itemSize < 0) throw new OutOfBounds();
    if (count > 0 && (itemSize > 0 ? count > Math.floor((this.length - offset) / itemSize) : offset < 0 || offset > this.length)) {
      throw new OutOfBounds();
    }
    if (offset < 0 || offset > this.length) throw new OutOfBounds();
  }

  /** The bytes from `offset` on as a view of their own. */
  part(offset: number, length: number): View {
    if (!(offset >= 0 && length >= 0 && offset + length <= this.length)) throw new OutOfBounds();
    return new View(this.data, this.start + offset, length);
  }

  u8(offset: number): number {
    return this.data.getUint8(this.at(offset, 1));
  }

  u16(offset: number): number {
    return this.data.getUint16(this.at(offset, 2));
  }

  i16(offset: number): number {
    return this.data.getInt16(this.at(offset, 2));
  }

  u32(offset: number): number {
    return this.data.getUint32(this.at(offset, 4));
  }

  i32(offset: number): number {
    return this.data.getInt32(this.at(offset, 4));
  }
}

export class Validation {
  readonly errors: Issue[] = [];
  readonly warnings: Issue[] = [];
  readonly tables = new Map<string, View>();
  /** From maxp; -1 until it has been read. */
  numGlyphs = -1;
  private work = 0;

  error(table: string, message: string): void {
    if (this.errors.length < MAX_ISSUES) this.errors.push({ table, message });
  }

  warn(table: string, message: string): void {
    if (this.warnings.length < MAX_ISSUES) this.warnings.push({ table, message });
  }

  /** Counts work done, and throws WorkLimit when it is too much. */
  tick(amount = 1): void {
    this.work += amount;
    if (this.work > WORK_LIMIT) throw new WorkLimit();
  }

  hasGlyph(gid: number): boolean {
    return this.numGlyphs < 0 || gid < this.numGlyphs;
  }

  /** hasGlyph(), reporting an error when it is false. */
  checkGlyph(table: string, what: string, gid: number): boolean {
    if (this.hasGlyph(gid)) return true;
    this.error(table, `${what} glyph ${gid} is not below numGlyphs ${this.numGlyphs}`);
    return false;
  }
}

/** Runs `check`, and calls `report` when it reads past the end. */
export function withinBounds(check: () => void, report: () => void): void {
  try {
    check();
  } catch (error) {
    if (!(error instanceof OutOfBounds)) throw error;
    report();
  }
}
