#!/usr/bin/env node
// Mühür, a typeface that an AI client designed through the MCP server. Its
// letters are solid blocks with slits cut into them, like carved seals, and the
// room between two letters is as wide as a slit. The weight axis changes the
// width of the slits, and nothing else.
//
//   npm run build && node examples/muhur/muhur.mjs [folder] [--illustrator]
//
// writes the fonts and sources into the folder, and with --illustrator draws the
// letters on artboards of the open document, where the Ductus panel has to be open.
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const [output = "muhur-fonts"] = process.argv.slice(2).filter((argument) => !argument.startsWith("--"));
const server = fileURLToPath(new URL("../../packages/mcp-server/dist/index.js", import.meta.url));
const client = new Client({ name: "muhur", version: "1" });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [server], env: process.env }));

/** What a tool answers. */
async function call(name, args = {}) {
  const { content, isError } = await client.callTool({ name, arguments: args }, undefined, { timeout: 300_000 });
  const answer = content.find(({ type }) => type === "text").text;
  if (isError) throw new Error(`${name}: ${answer}`);
  try {
    return JSON.parse(answer);
  } catch {
    return answer;
  }
}

const lower = (n) => (n.length === 1 && /[A-Z]/.test(n) ? (n === "I" ? [0x131] : [n.toLowerCase().codePointAt(0)]) : undefined);

function glyphs(s) {
  const h = s / 2,
    w = s * 0.95,
    a = (x, y, f = 0) => `A${h} ${h} 0 0 ${f} ${x} ${y}`;
  const B = (c, y) => `H${c - h}V${y - h}${a(c + h, y - h)}V0`,
    T = (c, y) => `H${c + h}V${y + h}${a(c - h, y + h)}V700`,
    R = (c, x, W) => `V${c - h}H${x + h}${a(x + h, c + h)}H${W}`,
    L = (c, x) => `V${c + h}H${x - h}${a(x - h, c - h)}H0`;
  const VS = (x, y1, y2) => `M${x - h} ${y1 + h}${a(x + h, y1 + h, 1)}V${y2 - h}${a(x - h, y2 - h, 1)}Z`,
    HS = (y, x1, x2) => `M${x1 + h} ${y + h}${a(x1 + h, y - h, 1)}H${x2 - h}${a(x2 - h, y + h, 1)}Z`;
  const dot = (x, y, r) => `M${x - r} ${y}A${r} ${r} 0 0 1 ${x + r} ${y}A${r} ${r} 0 0 1 ${x - r} ${y}Z`,
    box = (x, y, W, H) => `M${x} ${y}h${W}v${H}h${-W}Z`;
  const st = (W, ry, right = "", left = "") =>
    `M${W / 2} 0A${W / 2} ${ry} 0 0 1 ${W} ${ry}${right}V${700 - ry}A${W / 2} ${ry} 0 0 1 ${W / 2} 700A${W / 2} ${ry} 0 0 1 0 ${700 - ry}${left}V${ry}A${W / 2} ${ry} 0 0 1 ${W / 2} 0Z`;
  const G = {
    A: [600, `M0 0${B(300, 215)}H600V400A300 300 0 0 1 0 400Z${VS(300, 335, 545)}`],
    B: [570, `M0 0H380A190 190 0 0 1 380 380H360A160 160 0 0 1 360 700H0Z${HS(190, 190, 375)}${HS(540, 190, 350)}`],
    C: [600, st(600, 290, R(350, 240, 600))],
    D: [600, `M0 0H250A350 350 0 0 1 250 700H0Z${VS(275, 165, 535)}`],
    E: [500, `M0 0H500${R(233, 180, 500)}${R(467, 180, 500)}V700H0Z`],
    F: [500, `M0 0H262V205H440V${455 - h}H${180 + h}${a(180 + h, 455 + h)}H500V700H0Z`],
    G: [600, `M300 0H600${R(375, 240, 600)}V430A300 270 0 0 1 300 700A300 270 0 0 1 0 430V270A300 270 0 0 1 300 0Z${VS(400, 95, 265)}`],
    H: [600, `M0 0${B(300, 280)}H600V700${T(300, 420)}H0Z`],
    I: [262, box(0, 0, 262, 700)],
    J: [500, `M250 0A250 250 0 0 1 500 250V700H238V${185 + h}${a(238 - s, 185 + h)}V330H0V250A250 250 0 0 1 250 0Z`],
    K: [600, `M0 0${B(240 + h, 300)}H600L440 350L600 700${T(240 + h, 400)}H0Z`],
    L: [480, `M0 0H480V235H262V700H0Z`],
    M: [840, `M0 0${B(280, 430)}${B(560, 430)}H840V700H600L420 490L240 700H0Z`],
    N: [620, `M0 0${B(215, 475)}H620V700${T(405, 225)}H0Z`],
    O: [600, st(600, 300) + VS(300, 180, 520)],
    P: [577, `M0 0H262V215H334.5A242.5 242.5 0 0 1 334.5 700H0Z${HS(458, 190, 355)}`],
    Q: [600, st(600, 300) + VS(300, 180, 520) + `M330 130H470L650 -120H400L270 20Z`],
    R: [590, `M0 0${B(262, 225)}H590L444 277A222 222 0 0 1 572 478A222 222 0 0 1 350 700H0Z${HS(478, 190, 360)}`],
    S: [
      560,
      `M200 0H360A200 200 0 0 1 560 200${R(450, 190, 560)}V500A200 200 0 0 1 360 700H200A200 200 0 0 1 0 500${L(250, 370)}V200A200 200 0 0 1 200 0Z`,
    ],
    T: [560, `M149 0H411V445H560V700H0V445H149Z`],
    U: [600, `M300 0A300 300 0 0 1 600 300V700${T(300, 230)}H0V300A300 300 0 0 1 300 0Z`],
    V: [600, `M185 0H415L600 700H${300 + w}L300 230L${300 - w} 700H0Z`],
    W: [840, `M240 0L420 210L600 0H840V700${T(560, 270)}${T(280, 270)}H0V0Z`],
    X: [600, `M0 0H${300 - w}L300 175L${300 + w} 0H600L450 350L600 700H${300 + w}L300 525L${300 - w} 700H0L150 350Z`],
    Y: [600, `M169 0H431V290L600 700H${300 + w}L300 415L${300 - w} 700H0L169 290Z`],
    Z: [540, `M0 0H540${R(240, 180, 540)}V700H0${L(460, 360)}Z`],
    "A.ss01": [600, `M0 0${B(300, 215)}H600V700H0Z${VS(300, 335, 545)}`],
    "O.ss01": [600, st(600, 300) + HS(350, 130, 470)],
    "O_O.dlig": [
      1100,
      `M300 0H800A300 300 0 0 1 1100 300V400A300 300 0 0 1 800 700H300A300 300 0 0 1 0 400V300A300 300 0 0 1 300 0Z${HS(350, 220, 880)}`,
    ],
    zero: [540, st(540, 270) + VS(270, 170, 315) + VS(270, 385, 530)],
    one: [352, `M90 0H352V700H190L0 575V430H90Z`],
    two: [540, `M0 0H540${R(240, 180, 540)}V480A220 220 0 0 1 320 700H0${L(460, 360)}Z`],
    three: [540, `M0 0H350A190 190 0 0 1 350 380H340A160 160 0 0 1 340 700H0${L(535, 320)}${L(190, 335)}Z`],
    four: [560, `M298 0H560V700H298V${320 + h}${a(298 - s, 320 + h)}V700H0V160H298Z`],
    five: [540, `M0 0H320A220 220 0 0 1 540 220${R(470, 180, 540)}V700H0${L(240, 360)}Z`],
    six: [560, st(560, 230, R(415, 190, 560)) + HS(205, 190, 370)],
    seven: [540, `M90 0H350L540 480V700H0V450H255Z`],
    eight: [560, st(560, 230) + HS(205, 190, 370) + HS(495, 190, 370)],
    nine: [560, st(560, 230, "", L(285, 370)) + HS(495, 190, 370)],
    period: [190, dot(95, 95, 95)],
    comma: [190, `M95 190A95 95 0 0 1 0 95A95 95 0 0 1 72 3L25 -130H120L190 60V95A95 95 0 0 1 95 190Z`],
    colon: [190, dot(95, 95, 95) + dot(95, 415, 95)],
    semicolon: [190, `M95 190A95 95 0 0 1 0 95A95 95 0 0 1 72 3L25 -130H120L190 60V95A95 95 0 0 1 95 190Z` + dot(95, 415, 95)],
    exclam: [240, `M55 240H185L240 700H0Z` + dot(120, 95, 95)],
    question: [
      480,
      `M125 235H345V302A205 205 0 0 1 480 495A205 205 0 0 1 275 700H0V${490 + h}H${290 - h}${a(290 - h, 490 - h)}H0V390H125Z` +
        dot(235, 95, 95),
    ],
    hyphen: [300, box(0, 285, 300, 130)],
    endash: [460, box(0, 285, 460, 130)],
    plus: [400, `M135 150H265V285H400V415H265V550H135V415H0V285H135Z`],
    equal: [380, box(0, 200, 380, 120) + box(0, 380, 380, 120)],
    quotesingle: [130, `M25 440H105L130 700H0Z`],
    quotedbl: [310, `M25 440H105L130 700H0ZM205 440H285L310 700H180Z`],
    parenleft: [230, `M230 -110V810A420 480 0 0 1 230 -110Z`],
    parenright: [230, `M0 -110A420 480 0 0 1 0 810Z`],
    slash: [430, `M0 -60H190L430 760H240Z`],
    liraTurkish: [540, `M110 0H290A250 250 0 0 1 540 250V310H372V700H110Z` + `M0 285L470 400V480L0 365ZM0 425L470 540V620L0 505Z`],
  };
  const M = {
    dotaccentcomb: dot(150, 845, 85),
    dieresiscomb: dot(45, 845, 80) + dot(255, 845, 80),
    acutecomb: `M85 760H205L300 930H140Z`,
    gravecomb: `M95 760H215L160 930H0Z`,
    circumflexcomb: `M0 760H105L150 820L195 760H300L215 930H85Z`,
    caroncomb: `M85 760H215L300 930H195L150 870L105 930H0Z`,
    brevecomb: `M0 930A150 170 0 0 1 300 930H195A45 60 0 0 0 105 930Z`,
    tildecomb: `M-10 765H165V835H310V935H135V865H-10Z`,
    ringcomb: dot(150, 850, 95) + dot(150, 850, 34),
    cedillacomb: `M100 20H200V-90A100 100 0 0 0 100 -190H40V-100H100Z`,
  };
  return { G, M };
}
// The room between letters is a slit, too: straight sides get half of one, round ones less, diagonals next to none.
const KIND = {
  A: "RR",
  B: "SR",
  C: "RR",
  D: "SR",
  E: "SF",
  F: "SF",
  G: "RS",
  J: "FS",
  K: "SF",
  L: "SF",
  O: "RR",
  P: "SR",
  Q: "RR",
  R: "SF",
  S: "MM",
  T: "FF",
  V: "DD",
  X: "DD",
  Y: "DD",
  zero: "RR",
  one: "FS",
  three: "FR",
  five: "SR",
  six: "MM",
  seven: "FF",
  eight: "MM",
  nine: "MM",
  "A.ss01": "SS",
};
function inputs(s) {
  const { G, M } = glyphs(s);
  const v = { S: s * 0.5, M: s * 0.36, R: s * 0.26, F: s * 0.3, D: s * 0.04 };
  const g = Object.entries(G).map(([name, [W, path]]) => {
    const k = KIND[name] ?? KIND[name.split(/[._]/)[0]] ?? "SS";
    return { name, W, l: Math.round(v[k[0]]), r: Math.round(v[k[1]]), path };
  });
  return { g, m: Object.entries(M).map(([name, path]) => ({ name, path })) };
}

// an SVG path moved to its left sidebearing: absolute commands only
const move = (d, dx) =>
  d.replace(/([MLHVAZhv])([^MLHVAZhv]*)/g, (_, k, v) => {
    const n = v.trim()
      ? v
          .trim()
          .split(/[\s,]+|(?<=\d)(?=-)/)
          .map(Number)
      : [];
    if (k === "M" || k === "L") for (let i = 0; i < n.length; i += 2) n[i] += dx;
    if (k === "H") n[0] += dx;
    if (k === "A") n[5] += dx;
    return k + n.join(" ");
  });
const REG = 92,
  BLACK = 30;
await call("studio_new_font", {
  familyName: "Mühür",
  names: {
    styleName: "Regular",
    versionMajor: 1,
    versionMinor: 0,
    designer: "Ductus · Claude",
    description: "Solid blocks with incised slits, after carved seals. The weight axis changes the width of the slits only.",
    sampleText: "MÜHÜR TAŞI ĞÜŞİÖÇ 1453",
  },
  metrics: { ascender: 950, descender: -210, capHeight: 700, xHeight: 700 },
});
await call("studio_set_design_space", {
  axes: [{ tag: "wght", name: "Weight", min: 400, default: 400, max: 900 }],
  masters: [
    { id: "regular", name: "Regular", location: { wght: 400 } },
    { id: "black", name: "Black", location: { wght: 900 } },
  ],
  instances: [
    { name: "Regular", location: { wght: 400 } },
    { name: "SemiBold", location: { wght: 600 } },
    { name: "Black", location: { wght: 900 } },
  ],
});
let issues = [];
for (const [id, s] of [
  ["regular", REG],
  ["black", BLACK],
]) {
  const { g, m } = inputs(s);
  const base = id === "regular";
  const r = await call("studio_set_glyphs", {
    masterId: id,
    glyphs: [
      ...g.map(({ name, W, l, r, path }) => ({
        name,
        path: move(path, l),
        advanceWidth: W + l + r,
        ...(base && lower(name) ? { unicodes: lower(name) } : {}),
        ...(name.length === 1
          ? {
              anchors: [
                { name: "top", x: l + W / 2, y: 735 },
                { name: "bottom", x: l + W / 2, y: 0 },
                { name: "cedilla", x: l + W / 2, y: 0 },
              ],
            }
          : {}),
      })),
      ...m.map(({ name, path }) => ({
        name,
        path,
        advanceWidth: 300,
        anchors: [name === "cedillacomb" ? { name: "_cedilla", x: 150, y: 0 } : { name: "_top", x: 150, y: 735 }],
      })),
    ],
  });
  issues.push(...r.filter((x) => x.problems.length).map((x) => id + " " + x.name + ": " + x.problems.join(" | ")));
}
console.log("problems:", issues.join("\n") || "none");

const comp = await call("studio_build_composites", {});
console.log("composites", comp.built.length, comp.built.join(" "));
const lc = {};
for (const n of comp.built) {
  const ch = String.fromCodePoint((await call("studio_get_glyphs", { names: [n] }))[0].unicode);
  const l = ch.toLocaleLowerCase("tr");
  if ([...l].length === 1 && l !== ch) lc[n] = l.codePointAt(0);
}
await call("studio_set_glyphs", { glyphs: Object.entries(lc).map(([name, u]) => ({ name, unicodes: [u] })) });
// classes, so that accented letters kern as their base
const by = (b) => [b, ...comp.built.filter((n) => n[0] === b && n !== "Dcaron")];
for (const b of "ADFKLOPRTUVWXY".split(""))
  for (const side of ["left", "right"])
    await call("studio_set_kerning_class", { side, className: `@MMK_${side === "left" ? "L" : "R"}_${b}`, glyphNames: by(b) });
const pairs = {
  "L T": -150,
  "L V": -100,
  "L Y": -130,
  "T A": -20,
  "A T": -20,
  "F A": -20,
  "P A": -8,
  "V A": -40,
  "A V": -40,
  "Y A": -45,
  "A Y": -45,
  "Y O": -25,
  "O Y": -25,
  "V O": -18,
  "O V": -18,
  "K O": -18,
  "R T": -15,
  "R V": -15,
  "R Y": -25,
  "X O": -20,
  "O X": -20,
};
for (const [k, value] of Object.entries(pairs)) {
  const [l, r] = k.split(" ");
  await call("studio_set_kerning", { left: `@MMK_L_${l}`, right: `@MMK_R_${r}`, value });
}
const fea = await call("studio_generate_features");
console.log("features:", [...new Set([...fea.matchAll(/^feature (\w{4})/gm)].map((m) => m[1]))].join(" "));
await call("studio_preview", { text: "MÜHÜR\nTAŞ BASKI\n0123456789", size: 160, outputPath: output + "/muhur.png" });
const a = await call("studio_audit_project");
const real = a.diagnostics.filter((d) => d.severity !== "info");
console.log("audit: errors/warnings", real.length, [...new Set(real.map((d) => d.glyphName + " " + d.code))].slice(0, 8).join(", "));
const out = await call("studio_compile_all", {
  outputDir: output,
  formats: ["ttf", "otf", "woff2", "variable-ttf", "variable-woff2", "ufo"],
});
for (const r of out)
  console.log(
    r.format,
    r.ok ? "ok" : "FAILED",
    r.byteLength ?? r.bytes ?? "",
    (r.warnings ?? r.report?.warnings ?? []).slice(0, 2).join(" | "),
    r.error ?? "",
  );
if (process.argv.includes("--illustrator")) console.log(await call("illustrator_send_font"));
await client.close();
