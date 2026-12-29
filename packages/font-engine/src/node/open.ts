/** Opens fonts and font sources from disk. */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { openFont } from "../import/open.js";
import type { OpenedFont } from "../import/opened.js";

function filesUnder(directory: string, prefix = ""): string[] {
  return fs.readdirSync(path.join(directory, prefix), { withFileTypes: true }).flatMap((entry) => {
    const own = `${prefix}${entry.name}`;
    return entry.isDirectory() ? filesUnder(directory, `${own}/`) : [own];
  });
}

export function openFontFile(file: string): OpenedFont {
  return openFont(path.resolve(file), {
    readText: (own) => fs.readFileSync(own, "utf8"),
    readBytes: (own) => new Uint8Array(fs.readFileSync(own)),
    list: filesUnder,
    inflate: (data, maxOutputLength) => new Uint8Array(zlib.inflateSync(data, maxOutputLength !== undefined ? { maxOutputLength } : undefined)),
    brotliDecompress: (data, maxOutputLength) => new Uint8Array(zlib.brotliDecompressSync(data, maxOutputLength !== undefined ? { maxOutputLength } : undefined)),
  });
}
