/** Tokens of OpenType feature code (FEA). */

export interface Token {
  text: string;
  line: number;
  /** Whitespace or a comment came before this token in the source. */
  gap: boolean;
}

/** Characters that are tokens of their own and end the token before them. */
const SPECIALS = new Set([";", "{", "}", "[", "]", "<", ">", "=", ",", "'", "(", ")", ":"]);

export function isSpecial(text: string): boolean {
  return SPECIALS.has(text);
}

/** The value of an integer such as `12` or `-40`; null for any other token. */
export function integer(token: Token | undefined): number | null {
  return token !== undefined && /^-?\d+$/.test(token.text) ? Number(token.text) : null;
}

export function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let line = 1;
  let i = 0;
  let gap = true;
  const push = (text: string) => {
    tokens.push({ text, line, gap });
    gap = false;
  };
  while (i < source.length) {
    const ch = source[i];
    if (ch === "\n") {
      line++;
      i++;
      gap = true;
    } else if (/\s/.test(ch)) {
      // Not only those of a keyboard: code from a web page has spaces that do not break, and a file may begin with a byte order mark
      i++;
      gap = true;
    } else if (ch === "#") {
      while (i < source.length && source[i] !== "\n") i++;
      gap = true;
    } else if (ch === '"') {
      let j = i + 1;
      while (j < source.length && source[j] !== '"') {
        if (source[j] === "\n") line++;
        j++;
      }
      push(source.slice(i, j + 1));
      i = j + 1;
    } else if (SPECIALS.has(ch)) {
      push(ch);
      i++;
    } else {
      let j = i;
      while (j < source.length && !/\s/.test(source[j]) && !SPECIALS.has(source[j]) && source[j] !== "#" && source[j] !== '"') j++;
      push(source.slice(i, j));
      i = j;
    }
  }
  return tokens;
}
