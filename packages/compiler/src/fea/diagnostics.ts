/** What a feature compilation could not do. */
import { describe, type Statement } from "./statements.js";

/**
 * What became of a statement. `unsupported` statements are listed for the
 * caller, which may hand them to a full FEA compiler. A statement that is
 * understood but dropped (it names a glyph the font does not have, say) is
 * `done`, with a warning.
 */
export type Outcome = "done" | "unsupported";

export interface FeaDiagnostic {
  line: number;
  severity: "error" | "warning";
  message: string;
}

export class Diagnostics {
  /** Statements that were not compiled, with their line numbers unless omitted. */
  readonly unsupported: string[] = [];
  /** Non-fatal problems (unknown glyphs, conflicting rules). */
  readonly warnings: string[] = [];
  /** Structured diagnostics with line numbers for editors. */
  readonly entries: FeaDiagnostic[] = [];

  constructor(private readonly omitLineNumbers = false) {}

  /** Lists `statement` when its outcome is `unsupported`. */
  record(statement: Statement, outcome: Outcome): void {
    if (outcome === "unsupported") {
      const message = describe(statement, !this.omitLineNumbers);
      this.unsupported.push(message);
      this.entries.push({ line: statement.line, severity: "error", message: describe(statement, false) });
    }
  }

  /** Warns about `statement`; `table` names the table the problem is in. */
  warn(statement: Statement, problem: string, table?: "GSUB" | "GPOS"): void {
    this.warnings.push(`${table ? `${table} ` : ""}${describe(statement, !this.omitLineNumbers)} ${problem}`);
    this.entries.push({ line: statement.line, severity: "warning", message: `${describe(statement, false)} ${problem}` });
  }
}
