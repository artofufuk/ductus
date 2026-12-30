/** Property lists, as UFO uses them for everything but glyphs and features. */
import { parseXml, xmlEscape, type XmlNode } from "./xml.js";

export type PlistValue = string | number | boolean | PlistValue[] | PlistDict;
export type PlistDict = { [key: string]: PlistValue };

const HEADER = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
`;

function serializeValue(value: PlistValue, indent = ""): string {
  if (typeof value === "string") return `${indent}<string>${xmlEscape(value)}</string>`;
  if (typeof value === "number") return `${indent}${Number.isInteger(value) ? `<integer>${value}</integer>` : `<real>${value}</real>`}`;
  if (typeof value === "boolean") return `${indent}<${value}/>`;
  const inside = `${indent}  `;
  const [tag, lines] = Array.isArray(value)
    ? ["array", value.map((item) => serializeValue(item, inside))]
    : ["dict", Object.entries(value).map(([key, item]) => `${inside}<key>${xmlEscape(key)}</key>\n${serializeValue(item, inside)}`)];
  return lines.length === 0 ? `${indent}<${tag}/>` : `${indent}<${tag}>\n${lines.join("\n")}\n${indent}</${tag}>`;
}

export function serializePlist(root: PlistValue): string {
  return `${HEADER}${serializeValue(root)}\n</plist>\n`;
}

const MAX_PLIST_DEPTH = 100;

function parseValue(node: XmlNode, depth = 0): PlistValue {
  if (depth > MAX_PLIST_DEPTH) throw new Error("Property list is nested too deep");
  switch (node.tag) {
    case "integer":
      return parseInt(node.text.trim(), 10);
    case "real":
      return parseFloat(node.text.trim());
    case "true":
      return true;
    case "false":
      return false;
    case "array":
      return node.children.map((child) => parseValue(child, depth + 1));
    case "dict": {
      const dict: PlistDict = {};
      for (let i = 0; i + 1 < node.children.length; i++) {
        if (node.children[i].tag !== "key") continue;
        Object.defineProperty(dict, node.children[i].text, {
          value: parseValue(node.children[i + 1], depth + 1),
          enumerable: true,
          writable: true,
          configurable: true,
        });
        i++;
      }
      return dict;
    }
    default:
      return node.text;
  }
}

/** A number that means something: damaged files can hold others. */
export function isNumber(value: PlistValue | undefined): value is number {
  return Number.isFinite(value);
}

export function isDict(value: PlistValue | undefined): value is PlistDict {
  return typeof value === "object" && !Array.isArray(value);
}

/** The value a property list holds; null when it is malformed or there is no `xml`. */
export function parsePlist(xml: string | undefined): PlistValue | null {
  const root = xml === undefined ? null : parseXml(xml);
  if (!root) return null;
  return parseValue(root.tag === "plist" && root.children.length > 0 ? root.children[0] : root);
}

/** The dictionary a property list holds; null when it holds something else, or when there is no `xml`. */
export function parsePlistDict(xml: string | undefined): PlistDict | null {
  const value = parsePlist(xml);
  return value !== null && isDict(value) ? value : null;
}

/** The entries of `dict` whose value is a string. */
export function stringEntries(dict: PlistDict): [string, string][] {
  return Object.entries(dict).filter((entry): entry is [string, string] => typeof entry[1] === "string");
}
