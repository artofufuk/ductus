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

function xmlUnescape(text: string): string {
  return text
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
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
  return Number.isNaN(parsed) ? fallback : parsed;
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

/** The root element, or null when there is none. Declarations, doctypes and comments are skipped. */
export function parseXml(xml: string): XmlNode | null {
  const source = xml
    .replace(/<\?[\s\S]*?\?>/g, "")
    .replace(/<!DOCTYPE[\s\S]*?>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "");
  const open: XmlNode[] = [];
  let root: XmlNode | null = null;
  for (const [, close, tag, attrs, selfClose, text] of source.matchAll(/<(\/?)([A-Za-z0-9_.:-]+)([^>]*?)(\/?)>|([^<]+)/g)) {
    const parent = open[open.length - 1];
    if (text !== undefined) {
      if (parent) parent.text += xmlUnescape(text);
    } else if (close) {
      open.pop();
    } else {
      const node: XmlNode = { tag, attrs: parseAttributes(attrs), children: [], text: "" };
      if (parent) parent.children.push(node);
      else root = node;
      if (!selfClose) open.push(node);
    }
  }
  return root;
}
