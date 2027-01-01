/** What all panels share: buttons that say what they do, a toolbar that fits, and fields that hide and clear. */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { afterEach, describe, it } from "node:test";
import { loadViews, show } from "./dom.mjs";
import { smallFont, withMasters } from "./letters-for-tests.mjs";

const NAMES = ["Accents", "Alternates", "Anchors", "Diagnostics", "Features", "Kerning", "Languages", "Masters", "Metrics", "OpenType", "Outline", "Proof", "Spacing", "Unicode"];
const { act } = createRequire(import.meta.url)("react");
const [{ createBlankProject }, engine, { StudioShell }, { settlePanel }, ...modules] = await loadViews("@ductus/font-engine", "/src/components/StudioShell.tsx", "/src/lib/panel-window.ts", ...NAMES.map((name) => `/src/views/${name}View.tsx`));
const one = smallFont(createBlankProject());
const three = withMasters(engine, one);

let shown = null;
afterEach(async () => {
  await shown?.close();
  shown = null;
});

it("gives Spacing time to appear and reports a panel that stays hidden just once", (t) => {
  const width = window.innerWidth;
  const sized = window.localStorage.getItem("ductus.sized.v1");
  const messages = [];
  let receive;
  let closed = 0;
  t.mock.timers.enable({ apis: ["setInterval"] });
  window.__adobe_cep__ = {
    addEventListener: (_, listener) => { receive = listener; },
    closeExtension: () => closed++,
    dispatchEvent: ({ data }) => messages.push(JSON.parse(data))
  };
  t.after(() => {
    delete window.__adobe_cep__;
    window.innerWidth = width;
    if (sized === null) window.localStorage.removeItem("ductus.sized.v1");
  });
  window.innerWidth = 0;
  const stop = settlePanel("spacing");
  t.mock.timers.tick(1400);
  assert.deepEqual(messages, []);
  window.innerWidth = 340;
  t.mock.timers.tick(200);
  stop();
  assert.deepEqual(messages, [{ type: "opened", view: "spacing", width: 340 }]);
  window.innerWidth = 0;
  const close = settlePanel("spacing");
  t.mock.timers.tick(4000);
  assert.deepEqual(messages.slice(1), [{ type: "opened", view: "spacing", width: 0 }]);
  const request = { data: JSON.stringify({ type: "close", view: "spacing" }) };
  window.innerWidth = 340;
  receive(request);
  assert.equal(closed, 0);
  window.innerWidth = 0;
  receive(request);
  assert.equal(closed, 1);
  close();
});

describe("every button and field", () => {
  for (const [name, View] of [["the main panel", StudioShell], ...NAMES.map((own, i) => [own, modules[i][`${own}View`]])]) {
    it(`of ${name} says what it is`, async () => {
      shown = await show(View, three, { selected: "A" });
      await shown.settle(30);
      const nameless = shown.elements().filter((element) => {
        const label = element.getAttribute("aria-label") || element.getAttribute("placeholder") || element.title;
        if (element.localName === "button") return !(label || element.textContent.trim());
        if (element.localName !== "input" && element.localName !== "textarea") return false;
        return !label && !element.closest("label") && !element.closest(".ai-char-field");
      });
      assert.deepEqual(nameless.map((element) => element.outerHTML ?? element.className), []);
      // An icon alone says it to those who point at it, too
      const silent = shown.elements().filter((element) => element.localName === "button" && element.classList.contains("ai-flat-icon-btn") && !element.textContent.trim() && !element.title);
      assert.deepEqual(silent.map((element) => element.getAttribute("aria-label")), []);
    });
  }
});

describe("a toolbar", () => {
  it("gives its buttons less room before it takes a second row, and keeps them alike", async () => {
    shown = await show(modules[NAMES.indexOf("Outline")].OutlineView, one, { selected: "A" });
    const [footer] = shown.all(".ai-native-footer");
    const icons = shown.all(".ai-native-footer")[0].querySelectorAll("button").length;
    const widthIn = async (room) => {
      footer.clientWidth = room;
      await act(() => { window.dispatchEvent({ type: "resize" }); });
      await shown.run({ type: "SET_STATUS", message: `${room}` });
      return footer.style.getPropertyValue?.("--button-width") ?? footer.style["--button-width"];
    };
    const need = (width) => 20 + icons * (width + 1) - 1;
    for (const width of [23, 21, 19, 17, 15]) assert.equal(await widthIn(need(width)), `${width}px`, `${width}`);
    assert.equal(await widthIn(need(23) - 1), "21px");
    // Not even the narrowest ones fit: two rows of whole buttons
    assert.equal(await widthIn(need(15) - 1), "23px");
  });

  it("has a frame of the same size around a button whatever its state", () => {
    const css = readFileSync(new URL("../src/styles/panels.css", import.meta.url), "utf8");
    const rule = (selector) => css.slice(css.indexOf(`\n${selector}`)).split("}")[0];
    assert.match(rule(".ai-flat-icon-btn {"), /border: 1px solid transparent/);
    for (const state of [".ai-flat-icon-btn:hover {", ".ai-flat-icon-btn:active,"]) {
      assert.doesNotMatch(rule(state), /\b(width|height|padding|margin|border-width)\b/);
      assert.match(rule(state), /border-color/);
    }
    assert.match(rule(".ai-flat-icon-btn:active,"), /box-shadow: inset/);
  });
});

describe("the fields for vertical text", () => {
  const Metrics = modules[NAMES.indexOf("Metrics")].MetricsView;
  const ADVANCE = "Vertical Advance (UPM) — distance to the next letter";
  const ORIGIN = "Vertical Origin (UPM) — height at which the letter begins";

  it("are there for a font that has it only", async () => {
    shown = await show(Metrics, one, { selected: "A" });
    assert.throws(() => shown.field(ADVANCE));
    await shown.close();
    shown = await show(Metrics, { ...one, verticalText: true }, { selected: "A" });
    assert.ok(shown.field(ADVANCE) && shown.field(ORIGIN));
  });

  it("keep what somebody sets, below the baseline too, and nothing that is as usual", async () => {
    shown = await show(Metrics, { ...one, verticalText: true }, { selected: "A" });
    const [advance, origin] = [ADVANCE, ORIGIN].map((name) => shown.field(name).value);
    await shown.fill(ORIGIN, "-120");
    await shown.fill(ADVANCE, "1400");
    const { advanceHeight, verticalOrigin } = shown.font().glyphs.A;
    assert.deepEqual([advanceHeight, verticalOrigin], [1400, -120]);
    await shown.press(`${ADVANCE} presets`);
    await shown.press("Default");
    await shown.fill(ORIGIN, origin);
    assert.equal(shown.field(ADVANCE).value, advance);
    assert.deepEqual(["advanceHeight" in shown.font().glyphs.A, "verticalOrigin" in shown.font().glyphs.A], [false, false]);
  });
});
