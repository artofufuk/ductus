/** File and group names in UFO sources. */

const RESERVED_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

/** `name` without accents, and with everything but ASCII letters, digits, `_` and `-` as single underscores. */
export function fileSegment(name: string, fallback = "Font"): string {
  const plain = name.normalize("NFD").replace(/\p{M}/gu, "").replace(/ı/g, "i");
  const clean = plain.replace(/[^A-Za-z0-9_-]/g, "_").replace(/_+/g, "_").replace(/^_|_$/g, "") || fallback;
  return RESERVED_NAME.test(clean) ? `_${clean}` : clean;
}

/** UFO v3 `.glif` file name of a glyph: capitals get an underscore, for file systems that ignore case. */
export function ufoGlyphFileName(name: string): string {
  const safe = name.replace(/([A-Z])/g, "$1_").replace(/[^A-Za-z0-9._-]/g, "_").replace(/^\./, "_");
  const escaped = safe.split(".").map((part) => (RESERVED_NAME.test(part) ? `_${part}` : part)).join(".");
  return `${escaped}.glif`;
}

/**
 * A function that returns the name it is given, with a number when it has
 * returned that name before; capitals make no difference, as on many disks.
 */
export function uniqueNames(): (name: string) => string {
  const used = new Set<string>();
  return (name) => {
    let unique = name;
    for (let n = 1; used.has(unique.toLowerCase()); n++) unique = `${name}_${n}`;
    used.add(unique.toLowerCase());
    return unique;
  };
}

const GROUP_PREFIXES: readonly [ductus: string, ufo: string][] = [
  ["@MMK_L_", "public.kern1."],
  ["@MMK_R_", "public.kern2."],
];

/** The UFO name of a kerning group; other names stay as they are. */
export function ufoGroupName(name: string): string {
  const prefixes = GROUP_PREFIXES.find(([ductus]) => name.startsWith(ductus));
  return prefixes ? prefixes[1] + name.slice(prefixes[0].length) : name;
}
