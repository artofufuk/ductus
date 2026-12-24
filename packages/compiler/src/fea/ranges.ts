/** Glyph ranges and CIDs in glyph classes, spelled out as fontTools feaLib does. */

/** A CID written `\123`, which names the glyph `cid00123`. */
export const CID = /^\\\d+$/;

/** The glyph name of a `\123` token. */
export function cidGlyph(token: string): string {
  return cidName(Number(token.slice(1)));
}

function cidName(cid: number): string {
  return `cid${String(cid).padStart(5, "0")}`;
}

/** The glyphs of `\7-\9`; null when the range runs backwards or past 65,536 glyphs. */
export function cidRange(start: string, limit: string): string[] | null {
  const from = Number(start.slice(1));
  const to = Number(limit.slice(1));
  if (from > to || to - from > 0xffff) return null;
  return Array.from({ length: to - from + 1 }, (_, i) => cidName(from + i));
}

/**
 * The glyphs of a range such as `a-z`, `A.sc-Z.sc` or `a01-a10`, as feaLib's
 * make_glyph_range_ spells them out: the ends have the same length and differ
 * in one letter of the same case or in a number of up to three digits; null
 * for anything else.
 */
export function glyphRange(start: string, limit: string): string[] | null {
  if (start.length !== limit.length) return null;
  let p = 0;
  while (p < start.length && start[p] === limit[p]) p++;
  let q = 0;
  while (q < start.length && start[start.length - 1 - q] === limit[limit.length - 1 - q]) q++;
  const prefix = start.slice(0, p);
  const suffix = start.slice(start.length - q);
  const a = start.slice(p, start.length - q);
  const b = limit.slice(p, limit.length - q);
  if (a >= b) return null;
  const out: string[] = [];
  if ((/^[A-Z]$/.test(a) && /^[A-Z]$/.test(b)) || (/^[a-z]$/.test(a) && /^[a-z]$/.test(b))) {
    for (let c = a.charCodeAt(0); c <= b.charCodeAt(0); c++) out.push(prefix + String.fromCharCode(c) + suffix);
    return out;
  }
  if (/^[0-9]{1,3}$/.test(a) && /^[0-9]{1,3}$/.test(b)) {
    for (let n = Number(a); n <= Number(b); n++) out.push(prefix + String(n).padStart(a.length, "0") + suffix);
    return out;
  }
  return null;
}
