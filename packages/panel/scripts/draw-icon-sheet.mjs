#!/usr/bin/env node
// Draws docs/icons.svg: every icon of the panel, enlarged on its pixel grid,
// with the icon in its real size beside the name. Draws the icons of the
// collapsed panels, cep/icons, as well.
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { FIELD_ICONS, TOOL_ICONS } from "./icon-bounds.mjs";
import { panelIcons } from "./panel-icons.mjs";

const path = (relative) => fileURLToPath(new URL(relative, import.meta.url));

const COLUMNS = 10;
const CELL = 131;
const ROW = 152;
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

/** `scale` is a whole number, so that the lines of the grid are as sharp as the icons. */
function section(icons, box, scale, top) {
  const art = box * scale;
  const grid = Array.from({ length: box - 1 }, (_, i) => `M${i + 1} 0v${box}M0 ${i + 1}h${box}`).join("");
  const cells = Object.entries(icons).map(([name, drawing], i) => {
    const x = MARGIN + (i % COLUMNS) * CELL;
    const y = top + Math.floor(i / COLUMNS) * ROW;
    return `<g id="${name}">
<rect x="${x}" y="${y}" width="${art}" height="${art}" fill="#474747"/>
<path d="${grid}" transform="translate(${x} ${y}) scale(${scale})" stroke="#5c5c5c" stroke-width=".05" fill="none"/>
<g transform="translate(${x} ${y}) scale(${scale})" fill="none" stroke="#dcdcdc">${paths(drawing)}</g>
<g transform="translate(${x} ${y + art + 5})" fill="none" stroke="#dcdcdc">${paths(drawing)}</g>
<text x="${x + box + 6}" y="${y + art + 5 + box / 2 + 3}" font-family="sans-serif" font-size="9" fill="#bcbcbc">${name}</text>
</g>`;
  });
  return { svg: cells.join("\n"), bottom: top + Math.ceil(cells.length / COLUMNS) * ROW };
}

const tools = section(TOOL_ICONS, 13, 9, MARGIN);
const fields = section(FIELD_ICONS, 17, 7, tools.bottom + MARGIN);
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
for (const [name, { data }] of panelIcons()) writeFileSync(path(`../../../cep/icons/${name}`), data);
