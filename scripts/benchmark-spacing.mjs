// Run after npm run build, on the same machine for both revisions.
// Time whole operations, including preparation of any per-operation indexes.
import { createHash } from "node:crypto";
import { performance } from "node:perf_hooks";
import { applyMetricsKeys, autoKernProject, autoKerningClasses, autoSpaceProject } from "@ductus/font-engine";
import { makeBaseProject, makeGlyph, rectCCW } from "../packages/font-engine/dist/__tests__/helpers.js";
import { loadModules } from "../packages/panel/test/load.mjs";

const [{ pairRows }, { displayPairs }] = await loadModules("/src/views/spacing/rows.ts", "/src/views/kerning/pairs.ts");
const letters = Array.from({ length: 2000 }, (_, i) => {
  const inset = 20 + (i % 15) * 7;
  return makeGlyph(`g${i}`, 0x4e00 + i, 600, [rectCCW(inset, 0, 600 - inset, 700)]);
});
const project = makeBaseProject(Object.fromEntries(letters.map((g) => [g.name, g])));
const classes = (side) => Object.fromEntries(Array.from({ length: 200 }, (_, i) =>
  [`@MMK_${side}_${i}`, letters.slice(i * 10, i * 10 + 10).map((g) => g.name)]
));
project.kerningClasses = { left: classes("L"), right: classes("R") };
project.kerning = Array.from({ length: 10000 }, (_, i) => ({
  left: `@MMK_L_${i % 200}`, right: `@MMK_R_${(i + Math.floor(i / 200)) % 200}`, value: -10 - i % 60
}));
const keyed = { ...project, glyphs: Object.fromEntries(letters.map((g) => [g.name, { ...g, widthMetricsKey: "=625" }])) };
const withoutClasses = makeBaseProject(project.glyphs);
// Latin and its alternates, with existing exceptions among the alternates.
const latin = letters.slice(0, 252).map((g, i) => {
  const cp = i < 52 ? (i < 26 ? 65 : 71) + i : null;
  return makeGlyph(g.name, cp, g.advanceWidth, g.contours);
});
const short = makeBaseProject(Object.fromEntries(latin.map((g) => [g.name, g])));
short.kerning = Array.from({ length: 10000 }, (_, i) => ({
  left: latin[52 + i % 200].name, right: latin[52 + Math.floor(i / 200)].name, value: -10 - i % 60
}));

function measure(label, run) {
  run();
  let result;
  const samples = [];
  for (let i = 0; i < 5; i++) {
    const start = performance.now();
    result = run();
    samples.push(performance.now() - start);
  }
  const digest = createHash("sha256").update(JSON.stringify(result)).digest("hex").slice(0, 16);
  console.log(label, samples.sort((a, b) => a - b)[2].toFixed(2), "ms", digest);
}

measure("Spacing pairs", () => pairRows(project.glyphs, project, "g0"));
measure("Kerning selection", () => displayPairs(project, letters, letters.slice(0, 300).map((g) => g.name)));
measure("Auto space", () => autoSpaceProject(project));
measure("Width keys", () => applyMetricsKeys(keyed));
measure("Auto classes", () => autoKerningClasses(withoutClasses));
measure("Auto kern", () => autoKernProject(short));
