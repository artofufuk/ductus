/** Opens fonts and font sources from disk. */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { listFonts, type FontFaceSummary } from "@ductus/compiler";
import { openFont, type OpenFontOptions } from "../import/open.js";
import type { OpenedFont } from "../import/opened.js";
import { filesOfSource } from "../import/source-files.js";

const nodeDecoders = {
  inflate: (data: Uint8Array, maxOutputLength?: number) => new Uint8Array(zlib.inflateSync(data, maxOutputLength !== undefined ? { maxOutputLength } : undefined)),
  brotliDecompress: (data: Uint8Array, maxOutputLength?: number) => new Uint8Array(zlib.brotliDecompressSync(data, maxOutputLength !== undefined ? { maxOutputLength } : undefined)),
};

/** Lists all fonts in a binary font or collection file (.otf, .ttf, .ttc, .otc, .woff, .woff2). */
export function listFontFile(file: string): FontFaceSummary[] {
  const bytes = new Uint8Array(fs.readFileSync(path.resolve(file)));
  return listFonts(bytes, nodeDecoders);
}

export function openFontFile(file: string, options?: OpenFontOptions): OpenedFont {
  return openFont(path.resolve(file), {
    readText: (own) => fs.readFileSync(own, "utf8"),
    readBytes: (own) => new Uint8Array(fs.readFileSync(own)),
    list: (own, leaveOut) => filesOfSource(own, fs, leaveOut),
    realPath: (own) => fs.realpathSync(own),
    ...nodeDecoders,
  }, options);
}
