/** The built-in compiler with the features and switches a project asks for. */
import { brotliCompressSync, constants as zlibConstants } from "node:zlib";
import {
  compileOTF,
  compileTTF,
  compileVariableOTF,
  compileVariableTTF,
  encodeWoff2,
  type CompileOTFOptions,
  type CompileResult as CompiledFont,
  type SubsetOptions,
} from "@ductus/compiler";
import type { FontProject } from "@ductus/shared";
import { generateFeatures, isLeftToGenerator } from "../features/index.js";

/** Options of compileStaticFont() and compileVariableFont(). */
export interface StaticFontOptions {
  /** Compile only these characters and glyphs; see SubsetOptions in @ductus/compiler. */
  subset?: SubsetOptions | undefined;
  /** How far TrueType curves may stray from the drawn ones, in font units; 1 by default. */
  quadraticTolerance?: number;
  /** Hint the letters for small sizes; see CompileOTFOptions in @ductus/compiler. */
  autohint?: boolean;
  /** Remove overlapping contours on static fonts; ignored for variable fonts. */
  removeOverlaps?: boolean;
}

/** Brotli as WOFF2 expects it: font mode, maximum quality. */
export function woff2Brotli(data: Uint8Array): Uint8Array {
  return brotliCompressSync(data, {
    params: {
      [zlibConstants.BROTLI_PARAM_MODE]: zlibConstants.BROTLI_MODE_FONT,
      [zlibConstants.BROTLI_PARAM_QUALITY]: 11,
      [zlibConstants.BROTLI_PARAM_SIZE_HINT]: data.length,
    },
  });
}

/** Feature code and data switches shared by the static and variable builds. */
function compileOptions(project: FontProject, options: StaticFontOptions): CompileOTFOptions {
  const fromData = (tag: string) => isLeftToGenerator(project, tag);
  return {
    features: generateFeatures(project),
    includeKerning: fromData("kern"),
    includeMarks: fromData("mark"),
    includeMarkToMark: fromData("mkmk"),
    includeCursive: fromData("curs"),
    includeVerticalKerning: fromData("vkrn"),
    ...options,
  };
}

/**
 * Compiles a static font with the built-in compiler. Layout rules come from
 * generateFeatures(): kern, vkrn, mark, mkmk and curs are built from the project's kerning
 * and anchors while they are enabled and generated automatically, and
 * hand-written feature code (including hand-written kern) is compiled from its
 * FEA. Statements the built-in compiler cannot compile are listed in
 * report.unsupportedFeatures, which makes compileAllFormats() use an external
 * compiler when it may.
 */
export function compileStaticFont(project: FontProject, format: "ttf" | "otf" | "woff2", options: StaticFontOptions = {}): CompiledFont {
  if (format === "otf") return compileOTF(project, compileOptions(project, options));
  const font = compileTTF(project, compileOptions(project, options));
  return format === "ttf" ? font : { ...font, bytes: encodeWoff2(font.bytes, woff2Brotli) };
}

/**
 * Compiles the project's masters into a variable font with the built-in
 * compiler, with TrueType outlines or with the cubic ones of `otf`, with the same feature handling as compileStaticFont().
 * Throws IncompatibleMastersError (from @ductus/compiler) when the masters
 * cannot be interpolated.
 */
export function compileVariableFont(project: FontProject, options: StaticFontOptions = {}, format: "ttf" | "otf" = "ttf"): CompiledFont {
  const { removeOverlaps: _ignored, ...variableOptions } = options;
  return (format === "otf" ? compileVariableOTF : compileVariableTTF)(project, compileOptions(project, variableOptions));
}
