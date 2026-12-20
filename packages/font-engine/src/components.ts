import type {
  FontProject,
  GlyphComponent,
  GlyphContour,
  GlyphData,
  GlyphLayer
} from "@ductus/shared";
import { defaultMasterId, masterLayer } from "./interpolation.js";
import { contoursBounds, transformContours, type Matrix } from "./outline.js";

export interface DiacriticRecipe {
  name: string;
  unicode: number;
  base: string;
  marks: { glyph: string; anchor: string }[];
}

/**
 * Latin-1 Supplement + Latin Extended-A diacritic recipes, including full Turkish support
 * (Gbreve, gbreve, Idotaccent, Scedilla, scedilla, Ccedilla, ccedilla, Odieresis, odieresis,
 * Udieresis, udieresis, and dotlessi-based lowercase i composites).
 */
export const DIACRITIC_RECIPES: DiacriticRecipe[] = [
  // Latin-1 Supplement uppercase
  { name: "Agrave", unicode: 0x00c0, base: "A", marks: [{ glyph: "gravecomb", anchor: "top" }] },
  { name: "Aacute", unicode: 0x00c1, base: "A", marks: [{ glyph: "acutecomb", anchor: "top" }] },
  { name: "Acircumflex", unicode: 0x00c2, base: "A", marks: [{ glyph: "circumflexcomb", anchor: "top" }] },
  { name: "Atilde", unicode: 0x00c3, base: "A", marks: [{ glyph: "tildecomb", anchor: "top" }] },
  { name: "Adieresis", unicode: 0x00c4, base: "A", marks: [{ glyph: "dieresiscomb", anchor: "top" }] },
  { name: "Aring", unicode: 0x00c5, base: "A", marks: [{ glyph: "ringcomb", anchor: "top" }] },
  { name: "Ccedilla", unicode: 0x00c7, base: "C", marks: [{ glyph: "cedillacomb", anchor: "bottom" }] },
  { name: "Egrave", unicode: 0x00c8, base: "E", marks: [{ glyph: "gravecomb", anchor: "top" }] },
  { name: "Eacute", unicode: 0x00c9, base: "E", marks: [{ glyph: "acutecomb", anchor: "top" }] },
  { name: "Ecircumflex", unicode: 0x00ca, base: "E", marks: [{ glyph: "circumflexcomb", anchor: "top" }] },
  { name: "Edieresis", unicode: 0x00cb, base: "E", marks: [{ glyph: "dieresiscomb", anchor: "top" }] },
  { name: "Igrave", unicode: 0x00cc, base: "I", marks: [{ glyph: "gravecomb", anchor: "top" }] },
  { name: "Iacute", unicode: 0x00cd, base: "I", marks: [{ glyph: "acutecomb", anchor: "top" }] },
  { name: "Icircumflex", unicode: 0x00ce, base: "I", marks: [{ glyph: "circumflexcomb", anchor: "top" }] },
  { name: "Idieresis", unicode: 0x00cf, base: "I", marks: [{ glyph: "dieresiscomb", anchor: "top" }] },
  { name: "Ntilde", unicode: 0x00d1, base: "N", marks: [{ glyph: "tildecomb", anchor: "top" }] },
  { name: "Ograve", unicode: 0x00d2, base: "O", marks: [{ glyph: "gravecomb", anchor: "top" }] },
  { name: "Oacute", unicode: 0x00d3, base: "O", marks: [{ glyph: "acutecomb", anchor: "top" }] },
  { name: "Ocircumflex", unicode: 0x00d4, base: "O", marks: [{ glyph: "circumflexcomb", anchor: "top" }] },
  { name: "Otilde", unicode: 0x00d5, base: "O", marks: [{ glyph: "tildecomb", anchor: "top" }] },
  { name: "Odieresis", unicode: 0x00d6, base: "O", marks: [{ glyph: "dieresiscomb", anchor: "top" }] },
  { name: "Ugrave", unicode: 0x00d9, base: "U", marks: [{ glyph: "gravecomb", anchor: "top" }] },
  { name: "Uacute", unicode: 0x00da, base: "U", marks: [{ glyph: "acutecomb", anchor: "top" }] },
  { name: "Ucircumflex", unicode: 0x00db, base: "U", marks: [{ glyph: "circumflexcomb", anchor: "top" }] },
  { name: "Udieresis", unicode: 0x00dc, base: "U", marks: [{ glyph: "dieresiscomb", anchor: "top" }] },
  { name: "Yacute", unicode: 0x00dd, base: "Y", marks: [{ glyph: "acutecomb", anchor: "top" }] },

  // Latin-1 Supplement lowercase
  { name: "agrave", unicode: 0x00e0, base: "a", marks: [{ glyph: "gravecomb", anchor: "top" }] },
  { name: "aacute", unicode: 0x00e1, base: "a", marks: [{ glyph: "acutecomb", anchor: "top" }] },
  { name: "acircumflex", unicode: 0x00e2, base: "a", marks: [{ glyph: "circumflexcomb", anchor: "top" }] },
  { name: "atilde", unicode: 0x00e3, base: "a", marks: [{ glyph: "tildecomb", anchor: "top" }] },
  { name: "adieresis", unicode: 0x00e4, base: "a", marks: [{ glyph: "dieresiscomb", anchor: "top" }] },
  { name: "aring", unicode: 0x00e5, base: "a", marks: [{ glyph: "ringcomb", anchor: "top" }] },
  { name: "ccedilla", unicode: 0x00e7, base: "c", marks: [{ glyph: "cedillacomb", anchor: "bottom" }] },
  { name: "egrave", unicode: 0x00e8, base: "e", marks: [{ glyph: "gravecomb", anchor: "top" }] },
  { name: "eacute", unicode: 0x00e9, base: "e", marks: [{ glyph: "acutecomb", anchor: "top" }] },
  { name: "ecircumflex", unicode: 0x00ea, base: "e", marks: [{ glyph: "circumflexcomb", anchor: "top" }] },
  { name: "edieresis", unicode: 0x00eb, base: "e", marks: [{ glyph: "dieresiscomb", anchor: "top" }] },
  { name: "igrave", unicode: 0x00ec, base: "dotlessi", marks: [{ glyph: "gravecomb", anchor: "top" }] },
  { name: "iacute", unicode: 0x00ed, base: "dotlessi", marks: [{ glyph: "acutecomb", anchor: "top" }] },
  { name: "icircumflex", unicode: 0x00ee, base: "dotlessi", marks: [{ glyph: "circumflexcomb", anchor: "top" }] },
  { name: "idieresis", unicode: 0x00ef, base: "dotlessi", marks: [{ glyph: "dieresiscomb", anchor: "top" }] },
  { name: "ntilde", unicode: 0x00f1, base: "n", marks: [{ glyph: "tildecomb", anchor: "top" }] },
  { name: "ograve", unicode: 0x00f2, base: "o", marks: [{ glyph: "gravecomb", anchor: "top" }] },
  { name: "oacute", unicode: 0x00f3, base: "o", marks: [{ glyph: "acutecomb", anchor: "top" }] },
  { name: "ocircumflex", unicode: 0x00f4, base: "o", marks: [{ glyph: "circumflexcomb", anchor: "top" }] },
  { name: "otilde", unicode: 0x00f5, base: "o", marks: [{ glyph: "tildecomb", anchor: "top" }] },
  { name: "odieresis", unicode: 0x00f6, base: "o", marks: [{ glyph: "dieresiscomb", anchor: "top" }] },
  { name: "ugrave", unicode: 0x00f9, base: "u", marks: [{ glyph: "gravecomb", anchor: "top" }] },
  { name: "uacute", unicode: 0x00fa, base: "u", marks: [{ glyph: "acutecomb", anchor: "top" }] },
  { name: "ucircumflex", unicode: 0x00fb, base: "u", marks: [{ glyph: "circumflexcomb", anchor: "top" }] },
  { name: "udieresis", unicode: 0x00fc, base: "u", marks: [{ glyph: "dieresiscomb", anchor: "top" }] },
  { name: "yacute", unicode: 0x00fd, base: "y", marks: [{ glyph: "acutecomb", anchor: "top" }] },
  { name: "ydieresis", unicode: 0x00ff, base: "y", marks: [{ glyph: "dieresiscomb", anchor: "top" }] },

  // Latin Extended-A (including Turkish: Gbreve, gbreve, Idotaccent, Scedilla, scedilla)
  { name: "Amacron", unicode: 0x0100, base: "A", marks: [{ glyph: "macroncomb", anchor: "top" }] },
  { name: "amacron", unicode: 0x0101, base: "a", marks: [{ glyph: "macroncomb", anchor: "top" }] },
  { name: "Abreve", unicode: 0x0102, base: "A", marks: [{ glyph: "brevecomb", anchor: "top" }] },
  { name: "abreve", unicode: 0x0103, base: "a", marks: [{ glyph: "brevecomb", anchor: "top" }] },
  { name: "Aogonek", unicode: 0x0104, base: "A", marks: [{ glyph: "ogonekcomb", anchor: "ogonek" }] },
  { name: "aogonek", unicode: 0x0105, base: "a", marks: [{ glyph: "ogonekcomb", anchor: "ogonek" }] },
  { name: "Cacute", unicode: 0x0106, base: "C", marks: [{ glyph: "acutecomb", anchor: "top" }] },
  { name: "cacute", unicode: 0x0107, base: "c", marks: [{ glyph: "acutecomb", anchor: "top" }] },
  { name: "Ccircumflex", unicode: 0x0108, base: "C", marks: [{ glyph: "circumflexcomb", anchor: "top" }] },
  { name: "ccircumflex", unicode: 0x0109, base: "c", marks: [{ glyph: "circumflexcomb", anchor: "top" }] },
  { name: "Cdotaccent", unicode: 0x010a, base: "C", marks: [{ glyph: "dotaccentcomb", anchor: "top" }] },
  { name: "cdotaccent", unicode: 0x010b, base: "c", marks: [{ glyph: "dotaccentcomb", anchor: "top" }] },
  { name: "Ccaron", unicode: 0x010c, base: "C", marks: [{ glyph: "caroncomb", anchor: "top" }] },
  { name: "ccaron", unicode: 0x010d, base: "c", marks: [{ glyph: "caroncomb", anchor: "top" }] },
  { name: "Dcaron", unicode: 0x010e, base: "D", marks: [{ glyph: "caroncomb", anchor: "top" }] },
  { name: "dcaron", unicode: 0x010f, base: "d", marks: [{ glyph: "caroncomb", anchor: "top" }] },
  { name: "Emacron", unicode: 0x0112, base: "E", marks: [{ glyph: "macroncomb", anchor: "top" }] },
  { name: "emacron", unicode: 0x0113, base: "e", marks: [{ glyph: "macroncomb", anchor: "top" }] },
  { name: "Ebreve", unicode: 0x0114, base: "E", marks: [{ glyph: "brevecomb", anchor: "top" }] },
  { name: "ebreve", unicode: 0x0115, base: "e", marks: [{ glyph: "brevecomb", anchor: "top" }] },
  { name: "Edotaccent", unicode: 0x0116, base: "E", marks: [{ glyph: "dotaccentcomb", anchor: "top" }] },
  { name: "edotaccent", unicode: 0x0117, base: "e", marks: [{ glyph: "dotaccentcomb", anchor: "top" }] },
  { name: "Eogonek", unicode: 0x0118, base: "E", marks: [{ glyph: "ogonekcomb", anchor: "ogonek" }] },
  { name: "eogonek", unicode: 0x0119, base: "e", marks: [{ glyph: "ogonekcomb", anchor: "ogonek" }] },
  { name: "Ecaron", unicode: 0x011a, base: "E", marks: [{ glyph: "caroncomb", anchor: "top" }] },
  { name: "ecaron", unicode: 0x011b, base: "e", marks: [{ glyph: "caroncomb", anchor: "top" }] },
  { name: "Gcircumflex", unicode: 0x011c, base: "G", marks: [{ glyph: "circumflexcomb", anchor: "top" }] },
  { name: "gcircumflex", unicode: 0x011d, base: "g", marks: [{ glyph: "circumflexcomb", anchor: "top" }] },
  { name: "Gbreve", unicode: 0x011e, base: "G", marks: [{ glyph: "brevecomb", anchor: "top" }] },
  { name: "gbreve", unicode: 0x011f, base: "g", marks: [{ glyph: "brevecomb", anchor: "top" }] },
  { name: "Gdotaccent", unicode: 0x0120, base: "G", marks: [{ glyph: "dotaccentcomb", anchor: "top" }] },
  { name: "gdotaccent", unicode: 0x0121, base: "g", marks: [{ glyph: "dotaccentcomb", anchor: "top" }] },
  { name: "Gcommaaccent", unicode: 0x0122, base: "G", marks: [{ glyph: "commaaccentcomb", anchor: "bottom" }] },
  { name: "gcommaaccent", unicode: 0x0123, base: "g", marks: [{ glyph: "commaaccentcomb", anchor: "top" }] },
  { name: "Hcircumflex", unicode: 0x0124, base: "H", marks: [{ glyph: "circumflexcomb", anchor: "top" }] },
  { name: "hcircumflex", unicode: 0x0125, base: "h", marks: [{ glyph: "circumflexcomb", anchor: "top" }] },
  { name: "Itilde", unicode: 0x0128, base: "I", marks: [{ glyph: "tildecomb", anchor: "top" }] },
  { name: "itilde", unicode: 0x0129, base: "dotlessi", marks: [{ glyph: "tildecomb", anchor: "top" }] },
  { name: "Imacron", unicode: 0x012a, base: "I", marks: [{ glyph: "macroncomb", anchor: "top" }] },
  { name: "imacron", unicode: 0x012b, base: "dotlessi", marks: [{ glyph: "macroncomb", anchor: "top" }] },
  { name: "Ibreve", unicode: 0x012c, base: "I", marks: [{ glyph: "brevecomb", anchor: "top" }] },
  { name: "ibreve", unicode: 0x012d, base: "dotlessi", marks: [{ glyph: "brevecomb", anchor: "top" }] },
  { name: "Iogonek", unicode: 0x012e, base: "I", marks: [{ glyph: "ogonekcomb", anchor: "ogonek" }] },
  { name: "iogonek", unicode: 0x012f, base: "i", marks: [{ glyph: "ogonekcomb", anchor: "ogonek" }] },
  { name: "Idotaccent", unicode: 0x0130, base: "I", marks: [{ glyph: "dotaccentcomb", anchor: "top" }] },
  { name: "Jcircumflex", unicode: 0x0134, base: "J", marks: [{ glyph: "circumflexcomb", anchor: "top" }] },
  { name: "jcircumflex", unicode: 0x0135, base: "dotlessj", marks: [{ glyph: "circumflexcomb", anchor: "top" }] },
  { name: "Kcommaaccent", unicode: 0x0136, base: "K", marks: [{ glyph: "commaaccentcomb", anchor: "bottom" }] },
  { name: "kcommaaccent", unicode: 0x0137, base: "k", marks: [{ glyph: "commaaccentcomb", anchor: "bottom" }] },
  { name: "Lacute", unicode: 0x0139, base: "L", marks: [{ glyph: "acutecomb", anchor: "top" }] },
  { name: "lacute", unicode: 0x013a, base: "l", marks: [{ glyph: "acutecomb", anchor: "top" }] },
  { name: "Lcommaaccent", unicode: 0x013b, base: "L", marks: [{ glyph: "commaaccentcomb", anchor: "bottom" }] },
  { name: "lcommaaccent", unicode: 0x013c, base: "l", marks: [{ glyph: "commaaccentcomb", anchor: "bottom" }] },
  { name: "Lcaron", unicode: 0x013d, base: "L", marks: [{ glyph: "caroncomb", anchor: "top" }] },
  { name: "lcaron", unicode: 0x013e, base: "l", marks: [{ glyph: "caroncomb", anchor: "top" }] },
  { name: "Nacute", unicode: 0x0143, base: "N", marks: [{ glyph: "acutecomb", anchor: "top" }] },
  { name: "nacute", unicode: 0x0144, base: "n", marks: [{ glyph: "acutecomb", anchor: "top" }] },
  { name: "Ncommaaccent", unicode: 0x0145, base: "N", marks: [{ glyph: "commaaccentcomb", anchor: "bottom" }] },
  { name: "ncommaaccent", unicode: 0x0146, base: "n", marks: [{ glyph: "commaaccentcomb", anchor: "bottom" }] },
  { name: "Ncaron", unicode: 0x0147, base: "N", marks: [{ glyph: "caroncomb", anchor: "top" }] },
  { name: "ncaron", unicode: 0x0148, base: "n", marks: [{ glyph: "caroncomb", anchor: "top" }] },
  { name: "Omacron", unicode: 0x014c, base: "O", marks: [{ glyph: "macroncomb", anchor: "top" }] },
  { name: "omacron", unicode: 0x014d, base: "o", marks: [{ glyph: "macroncomb", anchor: "top" }] },
  { name: "Obreve", unicode: 0x014e, base: "O", marks: [{ glyph: "brevecomb", anchor: "top" }] },
  { name: "obreve", unicode: 0x014f, base: "o", marks: [{ glyph: "brevecomb", anchor: "top" }] },
  { name: "Ohungarumlaut", unicode: 0x0150, base: "O", marks: [{ glyph: "hungarumlautcomb", anchor: "top" }] },
  { name: "ohungarumlaut", unicode: 0x0151, base: "o", marks: [{ glyph: "hungarumlautcomb", anchor: "top" }] },
  { name: "Racute", unicode: 0x0154, base: "R", marks: [{ glyph: "acutecomb", anchor: "top" }] },
  { name: "racute", unicode: 0x0155, base: "r", marks: [{ glyph: "acutecomb", anchor: "top" }] },
  { name: "Rcommaaccent", unicode: 0x0156, base: "R", marks: [{ glyph: "commaaccentcomb", anchor: "bottom" }] },
  { name: "rcommaaccent", unicode: 0x0157, base: "r", marks: [{ glyph: "commaaccentcomb", anchor: "bottom" }] },
  { name: "Rcaron", unicode: 0x0158, base: "R", marks: [{ glyph: "caroncomb", anchor: "top" }] },
  { name: "rcaron", unicode: 0x0159, base: "r", marks: [{ glyph: "caroncomb", anchor: "top" }] },
  { name: "Sacute", unicode: 0x015a, base: "S", marks: [{ glyph: "acutecomb", anchor: "top" }] },
  { name: "sacute", unicode: 0x015b, base: "s", marks: [{ glyph: "acutecomb", anchor: "top" }] },
  { name: "Scircumflex", unicode: 0x015c, base: "S", marks: [{ glyph: "circumflexcomb", anchor: "top" }] },
  { name: "scircumflex", unicode: 0x015d, base: "s", marks: [{ glyph: "circumflexcomb", anchor: "top" }] },
  { name: "Scedilla", unicode: 0x015e, base: "S", marks: [{ glyph: "cedillacomb", anchor: "bottom" }] },
  { name: "scedilla", unicode: 0x015f, base: "s", marks: [{ glyph: "cedillacomb", anchor: "bottom" }] },
  { name: "Scaron", unicode: 0x0160, base: "S", marks: [{ glyph: "caroncomb", anchor: "top" }] },
  { name: "scaron", unicode: 0x0161, base: "s", marks: [{ glyph: "caroncomb", anchor: "top" }] },
  { name: "Tcommaaccent", unicode: 0x0162, base: "T", marks: [{ glyph: "commaaccentcomb", anchor: "bottom" }] },
  { name: "tcommaaccent", unicode: 0x0163, base: "t", marks: [{ glyph: "commaaccentcomb", anchor: "bottom" }] },
  { name: "Tcaron", unicode: 0x0164, base: "T", marks: [{ glyph: "caroncomb", anchor: "top" }] },
  { name: "tcaron", unicode: 0x0165, base: "t", marks: [{ glyph: "caroncomb", anchor: "top" }] },
  { name: "Utilde", unicode: 0x0168, base: "U", marks: [{ glyph: "tildecomb", anchor: "top" }] },
  { name: "utilde", unicode: 0x0169, base: "u", marks: [{ glyph: "tildecomb", anchor: "top" }] },
  { name: "Umacron", unicode: 0x016a, base: "U", marks: [{ glyph: "macroncomb", anchor: "top" }] },
  { name: "umacron", unicode: 0x016b, base: "u", marks: [{ glyph: "macroncomb", anchor: "top" }] },
  { name: "Ubreve", unicode: 0x016c, base: "U", marks: [{ glyph: "brevecomb", anchor: "top" }] },
  { name: "ubreve", unicode: 0x016d, base: "u", marks: [{ glyph: "brevecomb", anchor: "top" }] },
  { name: "Uring", unicode: 0x016e, base: "U", marks: [{ glyph: "ringcomb", anchor: "top" }] },
  { name: "uring", unicode: 0x016f, base: "u", marks: [{ glyph: "ringcomb", anchor: "top" }] },
  { name: "Uhungarumlaut", unicode: 0x0170, base: "U", marks: [{ glyph: "hungarumlautcomb", anchor: "top" }] },
  { name: "uhungarumlaut", unicode: 0x0171, base: "u", marks: [{ glyph: "hungarumlautcomb", anchor: "top" }] },
  { name: "Uogonek", unicode: 0x0172, base: "U", marks: [{ glyph: "ogonekcomb", anchor: "ogonek" }] },
  { name: "uogonek", unicode: 0x0173, base: "u", marks: [{ glyph: "ogonekcomb", anchor: "ogonek" }] },
  { name: "Wcircumflex", unicode: 0x0174, base: "W", marks: [{ glyph: "circumflexcomb", anchor: "top" }] },
  { name: "wcircumflex", unicode: 0x0175, base: "w", marks: [{ glyph: "circumflexcomb", anchor: "top" }] },
  { name: "Ycircumflex", unicode: 0x0176, base: "Y", marks: [{ glyph: "circumflexcomb", anchor: "top" }] },
  { name: "ycircumflex", unicode: 0x0177, base: "y", marks: [{ glyph: "circumflexcomb", anchor: "top" }] },
  { name: "Ydieresis", unicode: 0x0178, base: "Y", marks: [{ glyph: "dieresiscomb", anchor: "top" }] },
  { name: "Zacute", unicode: 0x0179, base: "Z", marks: [{ glyph: "acutecomb", anchor: "top" }] },
  { name: "zacute", unicode: 0x017a, base: "z", marks: [{ glyph: "acutecomb", anchor: "top" }] },
  { name: "Zdotaccent", unicode: 0x017b, base: "Z", marks: [{ glyph: "dotaccentcomb", anchor: "top" }] },
  { name: "zdotaccent", unicode: 0x017c, base: "z", marks: [{ glyph: "dotaccentcomb", anchor: "top" }] },
  { name: "Zcaron", unicode: 0x017d, base: "Z", marks: [{ glyph: "caroncomb", anchor: "top" }] },
  { name: "zcaron", unicode: 0x017e, base: "z", marks: [{ glyph: "caroncomb", anchor: "top" }] }
];

function multiplyMatrix(m1: Matrix, m2: Matrix): Matrix {
  const [a1, b1, c1, d1, e1, f1] = m1;
  const [a2, b2, c2, d2, e2, f2] = m2;
  return [
    a1 * a2 + c1 * b2,
    b1 * a2 + d1 * b2,
    a1 * c2 + c1 * d2,
    b1 * c2 + d1 * d2,
    a1 * e2 + c1 * f2 + e1,
    b1 * e2 + d1 * f2 + f1
  ];
}

function componentMatrix(comp: GlyphComponent): Matrix {
  return [
    comp.xScale ?? 1,
    comp.yxScale ?? 0,
    comp.xyScale ?? 0,
    comp.yScale ?? 1,
    comp.xOffset,
    comp.yOffset
  ];
}

/**
 * Recursively resolves own contours + components for a glyph in the given master.
 */
export function decomposeGlyph(
  project: FontProject,
  glyphName: string,
  masterId?: string
): GlyphContour[] {
  const targetMaster = masterId ?? defaultMasterId(project);
  const identity: Matrix = [1, 0, 0, 1, 0, 0];
  return decomposeRecursive(project, glyphName, targetMaster, identity, new Set());
}

function decomposeRecursive(
  project: FontProject,
  glyphName: string,
  masterId: string,
  parentMatrix: Matrix,
  visited: Set<string>
): GlyphContour[] {
  if (visited.has(glyphName)) return [];
  const layer = masterLayer(project, glyphName, masterId);
  if (!layer) return [];

  const nextVisited = new Set(visited);
  nextVisited.add(glyphName);

  const out: GlyphContour[] = transformContours(layer.contours, parentMatrix);
  for (const comp of layer.components ?? []) {
    const combined = multiplyMatrix(parentMatrix, componentMatrix(comp));
    out.push(...decomposeRecursive(project, comp.baseGlyph, masterId, combined, nextVisited));
  }
  return out;
}

function resolveMarkGlyphName(project: FontProject, markName: string): string | null {
  if (project.glyphs[markName]) return markName;
  // Fallback between combining ("acutecomb") and spacing ("acute") names
  if (markName.endsWith("comb")) {
    const spacing = markName.slice(0, -4);
    if (project.glyphs[spacing]) return spacing;
  } else {
    const combining = `${markName}comb`;
    if (project.glyphs[combining]) return combining;
  }
  return null;
}

function computeMarkOffset(
  project: FontProject,
  baseName: string,
  markName: string,
  anchorName: string,
  masterId: string
): { xOffset: number; yOffset: number } {
  const baseLayer = masterLayer(project, baseName, masterId);
  const markLayer = masterLayer(project, markName, masterId);

  if (baseLayer && markLayer) {
    const baseAnchor = baseLayer.anchors.find((a) => a.name === anchorName);
    const markAnchor = markLayer.anchors.find((a) => a.name === `_${anchorName}`);
    if (baseAnchor && markAnchor) {
      return {
        xOffset: Math.round(baseAnchor.x - markAnchor.x),
        yOffset: Math.round(baseAnchor.y - markAnchor.y)
      };
    }
  }

  // Geometric fallback when anchors are absent
  const baseBounds = contoursBounds(decomposeGlyph(project, baseName, masterId));
  const markBounds = contoursBounds(decomposeGlyph(project, markName, masterId));
  if (!baseBounds || !markBounds) {
    return { xOffset: 0, yOffset: 0 };
  }

  const baseCenterX = (baseBounds.xMin + baseBounds.xMax) / 2;
  const markCenterX = (markBounds.xMin + markBounds.xMax) / 2;
  const gap = Math.round(project.metrics.unitsPerEm * 0.05);

  if (anchorName === "bottom" || anchorName === "cedilla") {
    return {
      xOffset: Math.round(baseCenterX - markCenterX),
      yOffset: Math.round(baseBounds.yMin - markBounds.yMax)
    };
  }
  if (anchorName === "ogonek") {
    return {
      xOffset: Math.round(baseBounds.xMax - markBounds.xMax),
      yOffset: Math.round(baseBounds.yMin - markBounds.yMax)
    };
  }
  if (anchorName === "center" || anchorName === "overlay") {
    const baseCenterY = (baseBounds.yMin + baseBounds.yMax) / 2;
    const markCenterY = (markBounds.yMin + markBounds.yMax) / 2;
    return {
      xOffset: Math.round(baseCenterX - markCenterX),
      yOffset: Math.round(baseCenterY - markCenterY)
    };
  }

  // Default: "top"
  return {
    xOffset: Math.round(baseCenterX - markCenterX),
    yOffset: Math.round(baseBounds.yMax + gap - markBounds.yMin)
  };
}

/**
 * Builds a composite GlyphData from a DiacriticRecipe using anchor-based placement
 * with geometric fallback. Returns null if the base or any mark glyph is missing.
 */
export function buildComposite(
  project: FontProject,
  recipe: DiacriticRecipe
): GlyphData | null {
  const baseGlyph = project.glyphs[recipe.base];
  if (!baseGlyph) return null;

  const resolvedMarks: { glyph: string; anchor: string }[] = [];
  for (const mark of recipe.marks) {
    const resolved = resolveMarkGlyphName(project, mark.glyph);
    if (!resolved) return null;
    resolvedMarks.push({ glyph: resolved, anchor: mark.anchor });
  }

  const defId = defaultMasterId(project);
  const buildComponentsForMaster = (mId: string): GlyphComponent[] => {
    const comps: GlyphComponent[] = [{ baseGlyph: recipe.base, xOffset: 0, yOffset: 0 }];
    for (const mark of resolvedMarks) {
      const { xOffset, yOffset } = computeMarkOffset(
        project,
        recipe.base,
        mark.glyph,
        mark.anchor,
        mId
      );
      comps.push({ baseGlyph: mark.glyph, xOffset, yOffset });
    }
    return comps;
  };

  const defaultComponents = buildComponentsForMaster(defId);

  // Also construct per-master layers if multi-master
  let layers: Record<string, GlyphLayer> | undefined;
  const nonDefaultMasters = project.masters.filter((m) => m.id !== defId);
  if (nonDefaultMasters.length > 0) {
    layers = {};
    for (const m of nonDefaultMasters) {
      const baseMaster = masterLayer(project, recipe.base, m.id);
      if (!baseMaster) continue;
      layers[m.id] = {
        advanceWidth: baseMaster.advanceWidth,
        contours: [],
        anchors: [],
        components: buildComponentsForMaster(m.id)
      };
    }
    if (Object.keys(layers).length === 0) layers = undefined;
  }

  return {
    name: recipe.name,
    unicode: recipe.unicode,
    character: String.fromCodePoint(recipe.unicode),
    status: "draft",
    advanceWidth: baseGlyph.advanceWidth,
    contours: [],
    anchors: [],
    components: defaultComponents,
    ...(layers ? { layers } : {})
  };
}

/**
 * Builds all available composites from DIACRITIC_RECIPES for the project.
 */
export function buildAllComposites(
  project: FontProject,
  opts?: { overwrite?: boolean }
): { project: FontProject; built: string[]; skipped: string[] } {
  const overwrite = opts?.overwrite ?? false;
  const nextGlyphs: Record<string, GlyphData> = { ...project.glyphs };
  const built: string[] = [];
  const skipped: string[] = [];

  for (const recipe of DIACRITIC_RECIPES) {
    if (nextGlyphs[recipe.name] && !overwrite) {
      skipped.push(recipe.name);
      continue;
    }
    const composite = buildComposite(project, recipe);
    if (!composite) {
      skipped.push(recipe.name);
      continue;
    }
    nextGlyphs[recipe.name] = composite;
    built.push(recipe.name);
  }

  return {
    project: {
      ...project,
      glyphs: nextGlyphs
    },
    built,
    skipped
  };
}
