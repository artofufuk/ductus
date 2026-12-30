#!/usr/bin/env node
// Measures how a font comes onto artboards, with the stand-in of the tests in the
// place of Illustrator:
//
//   node packages/panel/scripts/measure-artboards.mjs [glyphs…] [--runs 3] [--root <another copy of the repository>]
//
// What it says compares two versions of Ductus on one computer. Illustrator
// itself takes far longer for the same questions, so `questions`, how often the
// script asks it for something, says more than the seconds do.
import { performance } from "node:perf_hooks";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const args = process.argv.slice(2);
const option = (name, usual) => (args.includes(name) ? args.splice(args.indexOf(name), 2)[1] : usual);
const runs = Number(option("--runs", 3));
const root = resolve(option("--root", fileURLToPath(new URL("../../..", import.meta.url))));
const counts = args.length > 0 ? args.map(Number) : [300, 301, 600, 1000, 1001, 3000];
const from = (path) => import(pathToFileURL(resolve(root, "packages", path)).href);

const { bundle } = await from("host-jsx/scripts/build.mjs");
// The same instrument for both versions
const { illustrator } = await import("../../host-jsx/test/stand-in.mjs");
const { loadModules } = await from("panel/test/load.mjs");

/** One question takes this long on the clock of the stand-in, which is about what it takes in Illustrator at least. */
const CALL_MS = 0.01;
delete globalThis.BroadcastChannel;
let ai;
let calls = [];
globalThis.window = Object.assign(globalThis, {
  localStorage: { getItem: () => null, setItem() {} },
  addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
  __adobe_cep__: {
    evalScript: (script, done) => setTimeout(() => {
      const [, name, json] = /^DuctusHost\.(\w+)\((.*)\)$/s.exec(script) ?? [];
      if (!name) return done("");
      const [began, clock] = [performance.now(), ai.clock.now];
      let answer;
      try {
        answer = JSON.stringify({ ok: true, result: ai.call(name, JSON.parse(json || "null")) });
      } catch (error) {
        answer = JSON.stringify({ ok: false, error: error.message });
      }
      calls.push({ name, ms: performance.now() - began, questions: (ai.clock.now - clock) / CALL_MS, at: performance.now() });
      done(answer);
    }, 0),
    addEventListener() {}, dispatchEvent() {},
  },
});
const [{ ArtboardSession }, { createBlankProject }, { showOpened, openFontFile }, letters] = await loadModules("/src/session/artboard-session.ts", "/src/state/project-store.tsx", "/src/session/open-font.ts", "/src/lib/letters.ts");

const point = (x, y) => ({ x, y, inX: x, inY: y, outX: x, outY: y, degree: 1 });
/** A letter with a counter and a dot: 24 points. */
const drawing = (right, seed) => [[50, 0, right, 700], [120, 90, right - 70, 600], [200, 720 + (seed % 40), 280, 800]].map(([x0, y0, x1, y1]) => ({ closed: true, nodes: [point(x0, y0), point((x0 + x1) / 2, y0), point(x1, y0), point(x1, (y0 + y1) / 2), point(x1, y1), point((x0 + x1) / 2, y1), point(x0, y1), point(x0, (y0 + y1) / 2)] }));
/** Latin and Turkish letters, Greek, Cyrillic and Han; every fifth is made of others and every seventh has no character. */
function fontWith(count) {
  const blank = createBlankProject();
  const plain = [0x41, 0x61, 0x391, 0x410, 0x4e00];
  const glyphs = {};
  for (let i = 0; i < count; i++) {
    const unicode = i % 7 === 6 ? null : i < 26 ? 0x41 + i : i < 52 ? 0x61 + i - 26 : i < 180 ? 0x100 + i - 52 : plain[(i % 2) + 3] + i;
    const name = unicode === null ? `alt.${i}` : `uni${unicode.toString(16).toUpperCase().padStart(4, "0")}`;
    const right = 300 + ((i * 53) % 600);
    const isMade = i % 5 === 4 && i > 10;
    glyphs[name] = { name, unicode, ...(unicode && { character: String.fromCodePoint(unicode) }), status: "draft", advanceWidth: right + 50, contours: isMade ? [] : drawing(right, i), anchors: [], components: isMade ? [{ baseGlyph: "uni0041", xOffset: 0, yOffset: 0 }, { baseGlyph: "uni0042", xOffset: 200, yOffset: 300 }] : [] };
  }
  return { ...blank, familyName: "Measured", axes: [], masters: [{ ...blank.masters[0], location: {} }], glyphs: { ...blank.glyphs, ...glyphs } };
}

async function openOnce(font) {
  ai = illustrator(bundle(), { callMs: CALL_MS });
  ai.document.XMPString = "<xmpMM:DocumentID>one</xmpMM:DocumentID>";
  calls = [];
  const session = new ArtboardSession(createBlankProject(), (action) => { if (action.project) session.font = action.project; });
  session.liveFont.installLater = () => {};
  globalThis.gc?.();
  const before = process.memoryUsage().heapUsed;
  let peak = before;
  const watch = setInterval(() => (peak = Math.max(peak, process.memoryUsage().heapUsed)), 5);
  const began = performance.now();
  let first = 0;
  const report = session.report;
  session.report = (...said) => { if (!first && /^Drawing/.test(said[0])) first = performance.now() - began; report(...said); };
  if (showOpened) await showOpened(session, font, { fileName: "Measured.otf", warnings: [] });
  else {
    // As this was before it had a name of its own
    const drawable = letters.drawableLetters ? letters.drawableLetters(font) : Object.values(font.glyphs).filter(({ contours }) => contours.length > 0);
    await session.draw(font, drawable.length > letters.MOST_ARTBOARDS ? letters.lettersToBeginWith(drawable) : drawable.map(({ name }) => name), true);
  }
  const whole = performance.now() - began;
  // Until nothing more is read
  await new Promise((done) => setTimeout(done, 30));
  while (session.isBusyNow()) await new Promise((done) => setTimeout(done, 5));
  const settled = performance.now() - began;
  clearInterval(watch);
  const wanted = Object.values(font.glyphs).filter(({ contours, components }) => contours.length + components.length > 0);
  return {
    first, whole, settled,
    peakMb: (Math.max(peak, process.memoryUsage().heapUsed) - before) / 1e6,
    longestMs: Math.max(...calls.map(({ ms }) => ms)),
    calls: calls.length,
    questions: calls.reduce((sum, call) => sum + call.questions, 0),
    longestQuestions: Math.max(...calls.map(({ questions }) => questions)),
    longestCall: calls.reduce((most, call) => (call.questions > most.questions ? call : most)).name,
    artboards: ai.document.artboards.length,
    // Of those that would fit
    withoutArtboard: Math.min(wanted.length, 1000) - wanted.filter(({ name }) => session.font.glyphs[name]?.sourceDrawing).length,
    lost: wanted.filter(({ name }) => !session.font.glyphs[name]).length,
  };
}

const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const rows = [];
for (const count of counts) {
  const font = fontWith(count);
  const timed = [];
  for (let run = 0; run < runs; run++) timed.push(await openOnce(font));
  const of = (key) => median(timed.map((run) => run[key]));
  rows.push({ glyphs: count, firstMs: Math.round(of("first")), allMs: Math.round(of("whole")), settledMs: Math.round(of("settled")), peakMb: Math.round(of("peakMb")), longestMs: Math.round(of("longestMs")), calls: of("calls"), questions: Math.round(of("questions")), longestQuestions: Math.round(of("longestQuestions")), longestCall: timed[0].longestCall, artboards: of("artboards"), withoutArtboard: of("withoutArtboard"), lost: of("lost") });
  console.log(JSON.stringify(rows.at(-1)));
}
process.exit(0);
