/** The XML that UFO sources use: elements, attributes and text. */

export interface XmlNode {
  tag: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  text: string;
}

export function xmlEscape(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

const ENTITIES: Readonly<Record<string, string>> = { quot: '"', apos: "'", lt: "<", gt: ">", amp: "&" };

/** Named and numeric character references; one that means nothing stays as it is. */
function xmlUnescape(text: string): string {
  return text.replace(/&(?:#(\d+)|#x([0-9A-Fa-f]+)|(\w+));/g, (reference, decimal, hex, name) => {
    if (name !== undefined) return Object.prototype.hasOwnProperty.call(ENTITIES, name) ? ENTITIES[name] : reference;
    const codepoint = decimal !== undefined ? parseInt(decimal, 10) : parseInt(hex, 16);
    return codepoint <= 0x10ffff ? String.fromCodePoint(codepoint) : reference;
  });
}

/** Attributes as ` name="value"`, each after a space; undefined ones are left out. */
export function xmlAttributes(attrs: Record<string, string | undefined>): string {
  return Object.entries(attrs)
    .map(([name, value]) => (value === undefined ? "" : ` ${name}="${xmlEscape(value)}"`))
    .join("");
}

/** A number as UFO writes it: at most four decimals, and no negative zero. */
export function formatNumber(value: number): string {
  return Math.abs(value) < 1e-9 ? "0" : String(Number(value.toFixed(4)));
}

/** A number in an attribute, or `fallback` when it is missing or not a number. */
export function parseNumber(value: string | undefined, fallback = 0): number {
  const parsed = parseFloat(value ?? "");
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function childOf(node: XmlNode, tag: string): XmlNode | undefined {
  return node.children.find((child) => child.tag === tag);
}

/** The children of `node`'s first `list` element that are `item` elements. */
export function listOf(node: XmlNode, list: string, item: string): XmlNode[] {
  return (childOf(node, list)?.children ?? []).filter((child) => child.tag === item);
}

function parseAttributes(source: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  for (const [, name, double, single] of source.matchAll(/([A-Za-z0-9_.:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    attrs[name] = xmlUnescape(double ?? single ?? "");
  }
  return attrs;
}

/** Strips XML processing instructions, DOCTYPE declarations, and comments without backtracking regexes. */
function stripPreamble(xml: string): string {
  let out = "";
  let i = 0;
  while (i < xml.length) {
    const start = xml.indexOf("<", i);
    if (start < 0) {
      out += xml.slice(i);
      break;
    }
    out += xml.slice(i, start);
    if (xml.startsWith("<!--", start)) {
      const end = xml.indexOf("-->", start + 4);
      if (end < 0) break;
      i = end + 3;
    } else if (xml.startsWith("<?", start)) {
      const end = xml.indexOf("?>", start + 2);
      if (end < 0) break;
      i = end + 2;
    } else if (xml.slice(start, start + 9).toUpperCase() === "<!DOCTYPE") {
      const end = xml.indexOf(">", start + 9);
      if (end < 0) break;
      i = end + 1;
    } else {
      out += "<";
      i = start + 1;
    }
  }
  return out;
}

const MAX_XML_DEPTH = 256;

/** A tag with its attributes, whose values can hold `>`; or CDATA; or text. */
const TOKEN = /<(\/?)([A-Za-z0-9_.:-]+)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>|<!\[CDATA\[([\s\S]*?)\]\]>|([^<]+)/g;

/** The root element, or null when there is none. Declarations, doctypes and comments are skipped. */
export function parseXml(xml: string): XmlNode | null {
  const source = stripPreamble(xml);
  const open: XmlNode[] = [];
  let root: XmlNode | null = null;
  for (const [, close, tag, attrs, selfClose, cdata, text] of source.matchAll(TOKEN)) {
    const parent = open[open.length - 1];
    if (tag === undefined) {
      if (parent) parent.text += cdata ?? xmlUnescape(text);
    } else if (close) {
      if (parent?.tag === tag) open.pop();
    } else {
      const node: XmlNode = { tag, attrs: parseAttributes(attrs), children: [], text: "" };
      if (parent) parent.children.push(node);
      else root = node;
      if (!selfClose) {
        if (open.length >= MAX_XML_DEPTH) throw new Error("XML nesting is too deep");
        open.push(node);
      }
    }
  }
  return root;
}
