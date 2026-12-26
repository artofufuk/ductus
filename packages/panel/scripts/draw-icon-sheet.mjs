#!/usr/bin/env node
// Draws docs/icons.svg: every icon of the panel, enlarged on its pixel grid,
// with the icon in its real size beside the name.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const path = (relative) => fileURLToPath(new URL(relative, import.meta.url));
const { outputText } = ts.transpileModule(readFileSync(path("../src/components/icon-paths.ts"), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
});
const { TOOL_ICONS, FIELD_ICONS } = await import(`data:text/javascript,${encodeURIComponent(outputText)}`);

const COLUMNS = 10;
const CELL = 126;
const ROW = 146;
const ART = 112;
const MARGIN = 12;

const paths = ({ fill, line, dash, dots }) =>
  [
    fill && `<path d="${fill}" fill="#dcdcdc" fill-rule="evenodd" stroke="none"/>`,
    line && `<path d="${line}"/>`,
    dash && `<path d="${dash}" stroke-dasharray="2 1"/>`,
    dots && `<path d="${dots}" stroke-dasharray="1.4137"/>`,
  ]
    .filter(Boolean)
    .join("");

function section(icons, box, top) {
  const scale = ART / box;
  const grid = Array.from({ length: box - 1 }, (_, i) => `M${i + 1} 0v${box}M0 ${i + 1}h${box}`).join("");
  const cells = Object.entries(icons).map(([name, drawing], i) => {
    const x = MARGIN + (i % COLUMNS) * CELL;
    const y = top + Math.floor(i / COLUMNS) * ROW;
    return `<g id="${name}">
<rect x="${x}" y="${y}" width="${ART}" height="${ART}" fill="#474747"/>
<path d="${grid}" transform="translate(${x} ${y}) scale(${scale})" stroke="#5c5c5c" stroke-width=".05" fill="none"/>
<g transform="translate(${x} ${y}) scale(${scale})" fill="none" stroke="#dcdcdc">${paths(drawing)}</g>
<g transform="translate(${x} ${y + ART + 5})" fill="none" stroke="#dcdcdc">${paths(drawing)}</g>
<text x="${x + box + 6}" y="${y + ART + 5 + box / 2 + 3}" font-family="sans-serif" font-size="9" fill="#bcbcbc">${name}</text>
</g>`;
  });
  return { svg: cells.join("\n"), bottom: top + Math.ceil(cells.length / COLUMNS) * ROW };
}

const tools = section(TOOL_ICONS, 14, MARGIN);
const fields = section(FIELD_ICONS, 18, tools.bottom + MARGIN);
const width = MARGIN + COLUMNS * CELL;
writeFileSync(
  path("../../../docs/icons.svg"),
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${fields.bottom}" viewBox="0 0 ${width} ${fields.bottom}">
<rect width="100%" height="100%" fill="#535353"/>
${tools.svg}
${fields.svg}
</svg>
`
);
