/** The statement tree of feature code: `...;` statements and `... { ... } name;` blocks. */
import { tokenize, type Token } from "./lexer.js";

export interface Statement {
  /** The tokens before `;` or `{`. */
  tokens: Token[];
  /** The statements between the braces of a block. */
  block?: Statement[];
  /** Tokens after the closing brace: the block's name. */
  trailer?: Token[];
  line: number;
}

function parse(tokens: Token[], start: number, untilBrace: boolean): { list: Statement[]; next: number } {
  const list: Statement[] = [];
  let current: Token[] = [];
  const finish = () => {
    if (current.length > 0) list.push({ tokens: current, line: current[0].line });
    current = [];
  };
  let i = start;
  while (i < tokens.length) {
    const token = tokens[i];
    if (token.text === "}" && untilBrace) break;
    if (token.text === ";") {
      finish();
      i++;
      continue;
    }
    if (token.text === "{") {
      const inner = parse(tokens, i + 1, true);
      i = inner.next + 1; // skip "}"
      const trailer: Token[] = [];
      while (i < tokens.length && tokens[i].text !== ";") trailer.push(tokens[i++]);
      i++; // skip ";"
      list.push({ tokens: current, block: inner.list, trailer, line: current.length > 0 ? current[0].line : token.line });
      current = [];
      continue;
    }
    current.push(token);
    i++;
  }
  finish();
  return { list, next: i };
}

export function parseFea(source: string): Statement[] {
  return parse(tokenize(source), 0, false).list;
}

/** The statement as written, with each run of whitespace or comments as one space, and optionally its line. */
export function describe(statement: Statement, withLine = true): string {
  const text = statement.tokens.map((t, i) => (i > 0 && t.gap ? " " : "") + t.text).join("");
  const body = statement.block ? `${text} { ... }` : `${text};`;
  return withLine ? `line ${statement.line}: ${body}` : body;
}
