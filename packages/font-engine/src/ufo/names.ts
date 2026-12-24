/** File and group names in UFO sources. */

/** `name` with everything but ASCII letters, digits, `_` and `-` as single underscores. */
export function fileSegment(name: string, fallback = "Font"): string {
  return name.replace(/[^A-Za-z0-9_-]/g, "_").replace(/_+/g, "_").replace(/^_|_$/g, "") || fallback;
}

/** UFO v3 `.glif` file name of a glyph: capitals get an underscore, for file systems that ignore case. */
export function ufoGlyphFileName(name: string): string {
  const safe = name.replace(/([A-Z])/g, "$1_").replace(/[^A-Za-z0-9._-]/g, "_");
  return `${safe.replace(/^\./, "_")}.glif`;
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
