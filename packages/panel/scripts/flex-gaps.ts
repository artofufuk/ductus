/**
 * Margins in place of the gaps between flex items, for the browser of
 * Illustrator 25.0 to 25.2, which has gaps in grids only. The style sheet is
 * made from the panel's own when it is built, and only that browser loads it.
 */
interface FlexBox {
  /** Between rows, and between columns if that is another. */
  gap?: string[];
  display?: string;
  direction?: string;
}

const MARGINS: Record<string, string> = { row: "margin-left", "row-reverse": "margin-right", column: "margin-top", "column-reverse": "margin-bottom" };

/** The rules of a style sheet, with the at-rule they are in, in their order. */
function* rulesOf(css: string, within = ""): Generator<{ within: string; selectors: string[]; body: string }> {
  let from = 0;
  while (from < css.length) {
    const open = css.indexOf("{", from);
    if (open < 0) return;
    // An at-rule without a block, like @import, ends before it
    const head = css.slice(css.lastIndexOf(";", open) >= from ? css.lastIndexOf(";", open) + 1 : from, open).trim();
    let depth = 1;
    let end = open + 1;
    for (; end < css.length && depth > 0; end++) {
      if (css[end] === "{") depth++;
      else if (css[end] === "}") depth--;
    }
    const body = css.slice(open + 1, end - 1);
    if (/^@(media|supports)\b/.test(head)) yield* rulesOf(body, head);
    else if (!head.startsWith("@")) yield { within, selectors: head.split(",").map((own) => own.trim()), body };
    from = end;
  }
}

function read(body: string): FlexBox {
  const box: FlexBox = {};
  for (const declaration of body.split(";")) {
    const colon = declaration.indexOf(":");
    const [name, value] = [declaration.slice(0, colon).trim(), declaration.slice(colon + 1).trim()];
    if (name === "gap") box.gap = value.split(/\s+/);
    else if (name === "display") box.display = value;
    else if (name === "flex-direction") box.direction = value;
  }
  return box;
}

export function flexGapMargins(css: string): string {
  const known = new Map<string, FlexBox>();
  const lines: string[] = [];
  for (const { within, selectors, body } of rulesOf(css.replace(/\/\*[^]*?\*\//g, ""))) {
    const own = read(body);
    if (own.gap === undefined && own.display === undefined && own.direction === undefined) continue;
    for (const selector of selectors) {
      const box = { ...known.get(selector), ...own };
      if (!within) known.set(selector, box);
      if (!box.gap || !box.display?.endsWith("flex")) continue;
      const direction = box.direction ?? "row";
      const gap = direction.startsWith("column") ? box.gap[0] : box.gap[box.gap.length - 1];
      const rule = `${selector}>*+*{${MARGINS[direction]}:${gap}}`;
      lines.push(within ? `${within}{${rule}}` : rule);
    }
  }
  return lines.join("\n");
}
