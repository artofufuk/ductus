/**
 * OpenStep property lists, which .glyphs files are: `{ key = value; }`,
 * `( item, item )`, and strings that need quotes only when they hold more
 * than letters, digits and a few signs. Values that look like numbers are
 * numbers when they stand without quotes.
 */
export type Value = string | number | Value[] | Dict;
export interface Dict {
  [key: string]: Value;
}

const isSpace = (code: number) => code === 32 || (code >= 9 && code <= 13);
/** What ends a string without quotes. */
const ENDS = new Set(["{", "}", "(", ")", "=", ";", ",", '"', "<", ">"].map((c) => c.charCodeAt(0)));
const NUMBER = /^-?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i;

const isListOf = (value: Value | undefined): value is Value[] => Array.isArray(value);
export const isDict = (value: Value | undefined): value is Dict => typeof value === "object" && !Array.isArray(value);
export const dictOf = (value: Value | undefined): Dict => (isDict(value) ? value : {});
export const listOf = (value: Value | undefined): Value[] => (isListOf(value) ? value : []);
export const dictsOf = (value: Value | undefined): Dict[] => listOf(value).filter(isDict);
export const textOf = (value: Value | undefined): string | undefined =>
  typeof value === "string" ? value : typeof value === "number" ? String(value) : undefined;
export function numberOf(value: Value | undefined, fallback = 0): number {
  const number = typeof value === "number" ? value : typeof value === "string" ? parseFloat(value) : NaN;
  return Number.isFinite(number) ? number : fallback;
}

export function parseOpenStep(source: string): Value {
  let at = source.charCodeAt(0) === 0xfeff ? 1 : 0;
  const fail = (what: string): never => {
    throw new Error(`Line ${source.slice(0, at).split("\n").length}: ${what}`);
  };
  const skip = () => {
    for (;;) {
      while (isSpace(source.charCodeAt(at))) at++;
      if (source.startsWith("//", at)) at = source.indexOf("\n", at) < 0 ? source.length : source.indexOf("\n", at);
      else if (source.startsWith("/*", at)) {
        const end = source.indexOf("*/", at + 2);
        at = end < 0 ? source.length : end + 2;
      }
      else return;
    }
  };
  const take = (sign: string) => {
    skip();
    if (source[at] !== sign) fail(`'${sign}' expected`);
    at++;
  };
  const quoted = (): string => {
    let text = "";
    for (at++; ; ) {
      if (at >= source.length) fail("a string does not end");
      const char = source[at++];
      if (char === '"') return text;
      if (char !== "\\") {
        text += char;
        continue;
      }
      if (at >= source.length) fail("a string does not end");
      const next = source[at++];
      const octal = /^[0-7]{1,3}/.exec(source.slice(at - 1, at + 2))?.[0];
      if (octal) {
        text += String.fromCharCode(parseInt(octal, 8));
        at += octal.length - 1;
      } else if (next === "U" || next === "u") {
        const hex = source.slice(at, at + 4);
        if (hex.length < 4 || !/^[0-9A-Fa-f]{4}$/.test(hex)) fail("invalid unicode escape");
        text += String.fromCharCode(parseInt(hex, 16));
        at += 4;
      } else text += { n: "\n", t: "\t", r: "\r" }[next] ?? next;
    }
  };
  const plain = (): string => {
    const start = at;
    while (at < source.length && !isSpace(source.charCodeAt(at)) && !ENDS.has(source.charCodeAt(at))) at++;
    if (at === start) fail("a value expected");
    return source.slice(start, at);
  };
  const value = (depth: number): Value => {
    if (depth > 100) fail("the file is nested too deep");
    skip();
    const char = source[at];
    if (char === "{") {
      const dict: Dict = {};
      for (at++; ; ) {
        skip();
        if (source[at] === "}") return at++, dict;
        const key = source[at] === '"' ? quoted() : plain();
        take("=");
        // A key such as __proto__ is data like any other
        Object.defineProperty(dict, key, { value: value(depth + 1), enumerable: true, configurable: true, writable: true });
        take(";");
      }
    }
    if (char === "(") {
      const list: Value[] = [];
      for (at++; ; ) {
        skip();
        if (source[at] === ")") return at++, list;
        list.push(value(depth + 1));
        skip();
        if (source[at] === ",") at++;
        else if (source[at] !== ")") fail("',' or ')' expected");
      }
    }
    if (char === '"') return quoted();
    if (char === "<") {
      const end = source.indexOf(">", at);
      if (end < 0) fail("data does not end");
      const data = source.slice(at, end + 1);
      at = end + 1;
      return data;
    }
    const text = plain();
    return NUMBER.test(text) ? Number(text) : text;
  };
  const root = value(0);
  skip();
  if (at < source.length) fail("more than one value");
  return root;
}

const PLAIN = /^[A-Za-z_.][\w.]*$/;

function writeString(text: string): string {
  return PLAIN.test(text)
    ? text
    : `"${text
        .replace(/\\/g, "\\\\")
        .replace(/"/g, '\\"')
        .replace(/\n/g, "\\n")
        .replace(/\r/g, "\\r")
        .replace(/\t/g, "\\t")}"`;
}

/** A list on one line, as Glyphs writes points. */
export class Tuple {
  constructor(readonly items: (string | number)[]) {}
}

export type Writable = string | number | Tuple | Writable[] | { [key: string]: Writable | undefined };

/** Keys in alphabetical order and one item per line, as Glyphs saves them. */
export function writeOpenStep(value: Writable): string {
  if (typeof value === "number") return Number.isFinite(value) ? String(Math.round(value * 1000) / 1000) : "0";
  if (typeof value === "string") return writeString(value);
  if (value instanceof Tuple) return `(${value.items.map(writeOpenStep).join(",")})`;
  if (Array.isArray(value)) return `(\n${value.map(writeOpenStep).join(",\n")}\n)`;
  const keys = Object.keys(value)
    .filter((key) => value[key] !== undefined)
    .sort((a, b) => (a < b ? -1 : 1));
  return `{\n${keys.map((key) => `${writeString(key)} = ${writeOpenStep(value[key]!)};\n`).join("")}}`;
}
