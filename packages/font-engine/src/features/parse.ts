/** Feature code that was written elsewhere, taken apart into the features of a project. */
import type { FontProject, OpenTypeFeatureSpec } from "@ductus/shared";

/** Built from the kerning and the anchors of the project. */
const FROM_DATA = new Set(["kern", "mark", "mkmk"]);

/** `code` with comments and strings blanked out, so that braces in them do not count. */
const withoutComments = (code: string) => code.replace(/#[^\n]*|"[^"]*"/g, (text) => " ".repeat(text.length));

/** The features of a feature file, and in `header` what stands outside of them. */
export function parseFeatureCode(code: string): Pick<FontProject, "features"> & { header: string } {
  const plain = withoutComments(code);
  const start = /\bfeature\s+([A-Za-z0-9]{1,4})\s*(?:useExtension\s*)?\{/g;
  const blocks = new Map<string, string[]>();
  let header = "";
  let from = 0;
  for (let match = start.exec(plain); match; match = start.exec(plain)) {
    const [opening, tag] = match;
    const inside = match.index + opening.length;
    const closing = new RegExp(`\\}\\s*${tag}\\s*;`, "g");
    closing.lastIndex = inside;
    const end = closing.exec(plain);
    if (!end) break;
    header += code.slice(from, match.index);
    from = start.lastIndex = end.index + end[0].length;
    blocks.set(tag, [...(blocks.get(tag) ?? []), dedent(code.slice(inside, end.index))]);
  }
  header += code.slice(from);
  const features = [...blocks]
    .filter(([tag]) => !FROM_DATA.has(tag))
    .map(([tag, codes]): OpenTypeFeatureSpec => ({
      tag,
      title: tag,
      enabled: true,
      autoGenerate: false,
      // Every block starts anew with its scripts and lookup flags
      code: codes.length === 1 ? codes[0] : codes.map((own) => `feature ${tag} {\n${own}\n} ${tag};`).join("\n"),
    }));
  // These two are written for every font
  const own = header.replace(/languagesystem\s+(DFLT|latn)\s+dflt\s*;/g, "").replace(/\n{3,}/g, "\n\n");
  return { header: own.trim(), features };
}

function dedent(code: string): string {
  const lines = code.replace(/^\s*\n|\s+$/g, "").split("\n");
  const indent = Math.min(...lines.filter((line) => line.trim()).map((line) => /^\s*/.exec(line)![0].length));
  return lines.map((line) => line.slice(Number.isFinite(indent) ? indent : 0)).join("\n");
}
