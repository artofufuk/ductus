/** A page that shows a font as browsers do: in every size, as text, in its languages, and with its features and axes to try. */
import type { FontInstance, FontProject } from "@ductus/shared";
import { isRightToLeft, projectLanguages, sampleText } from "../languages/index.js";
import { CLIENT, STYLE } from "./page.js";

export interface WebTestOptions {
  /** The font file: a data URI, so that the page needs nothing else, or a relative path. */
  source: string;
  format: "woff2" | "truetype" | "opentype";
  /** The generated feature code. */
  features: string;
  /** Only a font that was compiled with its axes has sliders for them. */
  isVariable: boolean;
}

/** Features that programs apply by themselves, and that nobody switches. */
const ALWAYS_ON = /^(ccmp|locl|mark|mkmk|init|medi|med2|fina|fin2|fin3|isol|rlig|rclt|rvrn|abv[fms]|blw[fms]|akhn|half|haln|nukt|pref|pres|psts|pstf|rkrf|rphf|vatu|cjct|dist|curs|size|aalt|ljmo|vjmo|tjmo)$/;
/** Of the others, those that are on until somebody switches them off. */
const DEFAULT_ON = new Set(["kern", "liga", "clig", "calt"]);

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
/** In a script element nothing may look like its end. */
const toScript = (data: unknown) => JSON.stringify(data).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");

const nameOf = (type: "language", code: string) => {
  try {
    return new Intl.DisplayNames(["en"], { type }).of(code) ?? code;
  } catch {
    return code;
  }
};

/** The drawn weights and the styles between them, from one end of the axes to the other. Each says where it is on every axis. */
function stylesOf({ axes, masters, instances = [] }: FontProject): Pick<FontInstance, "name" | "location">[] {
  const styles: { name: string; place: number[] }[] = [];
  for (const { name, location } of [...instances, ...masters]) {
    const place = axes.map(({ tag, default: initial }) => location[tag] ?? initial);
    if (!styles.some((style) => style.place.every((value, i) => value === place[i]))) styles.push({ name, place });
  }
  // A slant is below zero, and the upright style comes before it
  const stepBetween = (a: number[], b: number[]) => a.map((value, i) => Math.abs(value) - Math.abs(b[i])).find((step) => step !== 0) ?? 0;
  return styles
    .sort((a, b) => stepBetween(a.place, b.place))
    .map(({ name, place }) => ({ name, location: Object.fromEntries(axes.map(({ tag }, i) => [tag, place[i]])) }));
}

export function buildWebTest(project: FontProject, { source, format, features, isVariable }: WebTestOptions): string {
  const family = project.familyName || "Untitled";
  const style = project.styleName || "Regular";
  const languages = projectLanguages(project, features)
    .filter(({ missing }) => missing.length === 0)
    .map(({ language }) => ({ tag: language.tag, name: nameOf("language", language.tag), text: sampleText(language), rtl: isRightToLeft(language) }));
  const tags = [...new Set([...features.matchAll(/\bfeature\s+(\w{4})\s*\{/g)].map(([, tag]) => tag))].filter((tag) => !ALWAYS_ON.test(tag));
  if ((project.kerning.length > 0 || (isVariable && project.masters.some(({ kerning }) => kerning?.length))) && !tags.includes("kern")) tags.unshift("kern");
  const characters = Object.values(project.glyphs)
    .flatMap(({ name, unicode, unicodes }) => [unicode, ...(unicodes ?? [])].filter((cp): cp is number => typeof cp === "number" && cp > 0x20).map((cp) => [cp, name] as const))
    .sort(([a], [b]) => a - b);
  const byName = new Map(Object.values(project.glyphs).map((glyph) => [glyph.name, glyph.unicode]));
  const pairs = project.kerning
    .flatMap(({ left, right, value }) => {
      const [a, b] = [byName.get(left), byName.get(right)];
      return typeof a === "number" && typeof b === "number" ? [[String.fromCodePoint(a, b), value] as const] : [];
    })
    .slice(0, 400);
  const data = {
    family,
    style,
    axes: isVariable ? project.axes.map(({ tag, name, min, default: initial, max }) => ({ tag, name, minimum: min, initial, maximum: max })) : [],
    instances: isVariable ? stylesOf(project) : [],
    features: tags.map((tag) => ({ tag, on: DEFAULT_ON.has(tag) })),
    languages,
    characters,
    pairs,
    sample: project.sampleText?.trim() || (languages.find(({ tag }) => tag === "en") ?? languages[0])?.text || String.fromCodePoint(...characters.slice(0, 60).map(([cp]) => cp))
  };
  // The address stands in a style sheet, in quotes
  const address = source.replace(/["\\\n<]/g, (char) => encodeURIComponent(char));
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(`${family} ${style}`)} – Web Test</title>
<style>
@font-face { font-family: "Tested Font"; src: url("${address}") format("${format}"); ${isVariable ? "font-weight: 1 1000; " : ""}font-display: block; }
${STYLE}
</style>
</head>
<body>
<noscript>This page needs JavaScript.</noscript>
<script>
const font = ${toScript(data)};
${CLIENT}
</script>
</body>
</html>
`;
}
