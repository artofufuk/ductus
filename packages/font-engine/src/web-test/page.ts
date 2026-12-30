/** What the web test looks like and does. It runs in a browser, by itself. */

export const STYLE = `
:root { color-scheme: light; --sheet: #fff; --ink: #111; --soft: #777; --line: #ddd; --bar: #f0f0f0; --bar-ink: #222; --field: #fff; --edge: #b4b4b4; --press: #d9d9d9; }
:root[data-tone="dark"] { color-scheme: dark; --sheet: #1b1b1b; --ink: #f2f2f2; --soft: #8c8c8c; --line: #333; --bar: #323232; --bar-ink: #ddd; --field: #262626; --edge: #5e5e5e; --press: #4a4a4a; }
* { box-sizing: border-box; }
body { margin: 0; background: var(--sheet); color: var(--ink); font: 12px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif; }
.bar { position: sticky; top: 0; z-index: 2; background: var(--bar); color: var(--bar-ink); border-bottom: 1px solid var(--line); padding: 8px 16px; display: flex; flex-wrap: wrap; gap: 8px 14px; align-items: center; }
.bar b { font-weight: 600; }
label { display: inline-flex; gap: 6px; align-items: center; white-space: nowrap; }
button, input[type="number"] { font: inherit; color: inherit; background: var(--field); border: 1px solid var(--edge); border-radius: 2px; height: 24px; padding: 0 6px; }
input[type="number"] { width: 64px; }
.menu { position: relative; }
.menu > button { min-width: 112px; max-width: 220px; display: flex; align-items: center; gap: 8px; text-align: left; }
.menu > button span { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.menu > button::after { content: ""; flex: none; width: 0; border: 4px solid transparent; border-top-color: currentColor; margin-top: 4px; }
.menu ul { position: absolute; z-index: 3; top: 25px; left: 0; min-width: 100%; max-height: min(420px, 70vh); overflow-y: auto; margin: 0; padding: 4px 0; list-style: none; background: var(--field); border: 1px solid var(--edge); border-radius: 2px; box-shadow: 0 4px 14px rgba(0, 0, 0, .25); }
.menu li { padding: 4px 14px 4px 24px; white-space: nowrap; cursor: pointer; position: relative; }
.menu li[aria-selected="true"]::before { content: "\u2713"; position: absolute; left: 8px; }
.menu li:focus, .menu li:hover { background: var(--press); outline: none; }
:focus-visible { outline: 2px solid var(--soft); outline-offset: 1px; }
input[type="range"] { width: 96px; accent-color: #808080; }
button { cursor: pointer; }
button[aria-pressed="true"], nav button[aria-selected="true"] { background: var(--press); }
nav { display: flex; }
nav button { border-radius: 0; margin-left: -1px; }
main { margin: 0 auto; padding: 28px 24px 80px; }
.set { font-family: "Tested Font", "Adobe Blank", system-ui; font-synthesis: none; }
.row { display: grid; grid-template-columns: 44px minmax(0, 1fr); gap: 12px; align-items: baseline; border-bottom: 1px solid var(--line); padding: 8px 0; }
.row > small, h2 { color: var(--soft); font: 11px system-ui, sans-serif; }
h2 { margin: 28px 0 6px; font-weight: 600; }
.line { overflow: hidden; white-space: nowrap; outline: none; }
.text { outline: none; max-width: 68ch; margin: 0 0 6px; }
.columns { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 12px 36px; }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(76px, 1fr)); border-top: 1px solid var(--line); border-left: 1px solid var(--line); }
.cell { border-right: 1px solid var(--line); border-bottom: 1px solid var(--line); text-align: center; padding: 10px 2px 5px; overflow: hidden; }
.cell .set { font-size: 34px; line-height: 1.35; }
.cell small { color: var(--soft); font-size: 10px; display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sample { border: 1px solid var(--line); border-radius: 6px; padding: 16px; }
.sample p { margin: 4px 0; }
.chip { display: inline-block; border: 1px solid var(--ink); border-radius: 99px; padding: 6px 14px; margin: 6px 6px 0 0; }
.chip.is-solid { background: var(--ink); color: var(--sheet); }
.missing { padding: 40px 0; color: var(--soft); }
`;

export const CLIENT = String.raw`
const el = (tag, { attributes = {}, ...props } = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  node.append(...children);
  return node;
};
const state = { view: "Sizes", text: font.sample, sample: "", rtl: false, tracking: 0, leading: 1.3, width: "100%", features: Object.fromEntries(font.features.map(({ tag, on }) => [tag, on])), location: Object.fromEntries(font.axes.map(({ tag, initial }) => [tag, initial])) };
const SIZES = [8, 9, 10, 11, 12, 13, 14, 16, 18, 20, 24, 28, 32, 40, 48, 64, 80, 96, 128, 160];
const root = document.documentElement;
root.dataset.tone = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";

const main = el("main");
const settings = () => {
  main.style.maxWidth = state.width;
  main.style.setProperty("--tracking", state.tracking / 1000 + "em");
  main.style.letterSpacing = "0";
  for (const node of main.querySelectorAll(".set")) {
    node.style.letterSpacing = state.tracking / 1000 + "em";
    node.style.fontFeatureSettings = Object.entries(state.features).map(([tag, on]) => '"' + tag + '" ' + (on ? 1 : 0)).join(", ") || "normal";
    node.style.fontVariationSettings = Object.entries(state.location).map(([tag, value]) => '"' + tag + '" ' + value).join(", ") || "normal";
    if (!node.dataset.fixed) node.style.lineHeight = state.leading;
  }
};

const typed = (node) => {
  node.contentEditable = "plaintext-only";
  if (node.contentEditable !== "plaintext-only") node.contentEditable = "true";
  node.spellcheck = false;
  node.addEventListener("input", () => {
    state.text = node.textContent;
    for (const other of main.querySelectorAll("[contenteditable]")) if (other !== node) other.textContent = state.text;
  });
  return node;
};
const set = (tag, size, text, props = {}) => {
  const node = el(tag, { textContent: text, ...props, className: "set " + (props.className ?? "") });
  node.style.fontSize = size + "px";
  return node;
};
const paragraph = () => {
  const base = state.text.trim();
  let text = base;
  while (text.length < 420) text += " " + base;
  return text;
};

const views = {
  Sizes: () => SIZES.map((size) => el("div", { className: "row" }, el("small", { textContent: size + " px" }), typed(set("div", size, state.text, { className: "line", dir: state.rtl ? "rtl" : "ltr" })))),
  Text: () => [
    ...[32, 24].flatMap((size) => [el("h2", { textContent: size + " px" }), typed(set("p", size, state.text, { className: "text", dir: state.rtl ? "rtl" : "ltr" }))]),
    el("div", { className: "columns" }, ...[20, 18, 16, 15, 14, 13, 12, 11].map((size) => el("section", {}, el("h2", { textContent: size + " px" }), set("p", size, paragraph(), { className: "text", dir: state.rtl ? "rtl" : "ltr" }))))
  ],
  Interface: () => {
    const [first, ...rest] = state.text.split(/(?<=[.!?。।])\s+|\n/);
    const words = state.text.split(/\s+/).filter(Boolean);
    const card = (width) => {
      const box = el("div", { className: "sample", dir: state.rtl ? "rtl" : "ltr" }, set("p", 11, words.slice(0, 2).join(" ").toLocaleUpperCase()), set("p", 22, words.slice(0, 5).join(" ")), set("p", 14, [first, ...rest].join(" ")), set("span", 13, words[0] ?? "", { className: "chip is-solid" }), set("span", 13, words.slice(1, 3).join(" "), { className: "chip" }), set("p", 12, "0123456789  12:45  %50  +90 (212)"));
      box.style.maxWidth = width + "px";
      return el("section", {}, el("h2", { textContent: width + " px wide" }), box);
    };
    return [el("div", { className: "columns" }, card(320), card(390), card(520))];
  },
  Languages: () => (font.languages.length === 0 ? [el("p", { className: "missing", textContent: "No language has all of its letters yet." })] : font.languages.map(({ tag, name, text, rtl }) => el("section", {}, el("h2", { textContent: name }), set("p", 24, text, { className: "text", lang: tag, dir: rtl ? "rtl" : "ltr" })))),
  Characters: () => [el("div", { className: "grid" }, ...font.characters.map(([cp, name]) => el("div", { className: "cell", title: name }, set("div", 34, String.fromCodePoint(cp), { attributes: { "data-fixed": "1" } }), el("small", { textContent: "U+" + cp.toString(16).toUpperCase().padStart(4, "0") }))))],
  Kerning: () => (font.pairs.length === 0 ? [el("p", { className: "missing", textContent: "The font has no kerning between single letters." })] : [el("div", { className: "grid" }, ...font.pairs.map(([text, value]) => el("div", { className: "cell" }, set("div", 34, text, { attributes: { "data-fixed": "1" } }), el("small", { textContent: value }))))])
};
const show = () => {
  main.replaceChildren(...views[state.view]());
  for (const button of tabs.children) button.setAttribute("aria-selected", String(button.textContent === state.view));
  settings();
};

const tabs = el("nav", { attributes: { role: "tablist" } }, ...Object.keys(views).map((name) => el("button", { textContent: name, attributes: { role: "tab" }, onclick: () => { state.view = name; show(); } })));
/** A list to choose from, alike in every browser: arrows, Home, End, the first letters, Return and Escape. The value of the choice need not be in the list. */
const menu = (title, options, chosen, onChoose, other = "Custom") => {
  let value = chosen, typedAt = 0, typed = "";
  const shown = el("span");
  const button = el("button", { type: "button", title, attributes: { "aria-haspopup": "listbox", "aria-expanded": "false" } }, shown);
  const root = el("div", { className: "menu" }, button);
  let list = null;
  const update = () => {
    const own = options.find(([key]) => key === value);
    shown.textContent = own ? own[1] : other;
    button.setAttribute("aria-label", title + ": " + shown.textContent);
  };
  const close = (focus) => {
    if (!list) return;
    list.remove();
    list = null;
    button.setAttribute("aria-expanded", "false");
    if (focus) button.focus();
  };
  const choose = (key) => {
    value = key;
    update();
    close(true);
    onChoose(key);
  };
  const open = () => {
    const items = options.map(([key, name]) => el("li", { textContent: name, tabIndex: -1, onclick: () => choose(key), attributes: { role: "option", "aria-selected": String(key === value) } }));
    list = el("ul", { attributes: { role: "listbox", "aria-label": title } }, ...items);
    list.addEventListener("keydown", (e) => {
      const at = items.indexOf(document.activeElement);
      const go = (i) => { e.preventDefault(); items[Math.max(0, Math.min(items.length - 1, i))].focus(); };
      if (e.key === "ArrowDown") go(at + 1);
      else if (e.key === "ArrowUp") go(at - 1);
      else if (e.key === "Home") go(0);
      else if (e.key === "End") go(items.length - 1);
      else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); if (at >= 0) choose(options[at][0]); }
      else if (e.key === "Escape") { e.preventDefault(); close(true); }
      else if (e.key === "Tab") close(false);
      else if (e.key.length === 1 && !e.metaKey && !e.ctrlKey) {
        typed = Date.now() - typedAt > 700 ? e.key.toLowerCase() : typed + e.key.toLowerCase();
        typedAt = Date.now();
        const from = typed.length > 1 ? at : at + 1;
        for (let i = 0; i < options.length; i++) {
          const next = (from + i + options.length) % options.length;
          if (options[next][1].toLowerCase().startsWith(typed)) { go(next); break; }
        }
      }
    });
    root.append(list);
    button.setAttribute("aria-expanded", "true");
    (items[options.findIndex(([key]) => key === value)] ?? items[0])?.focus();
  };
  button.addEventListener("click", () => (list ? close(true) : open()));
  button.addEventListener("keydown", (e) => { if (!list && (e.key === "ArrowDown" || e.key === "ArrowUp")) { e.preventDefault(); open(); } });
  document.addEventListener("mousedown", (e) => { if (list && !root.contains(e.target)) close(false); });
  update();
  return { root, set: (key) => { value = key; update(); } };
};

const number = (name, key, min, max, step) => el("label", {}, name, el("input", { type: "number", min, max, step, value: state[key], oninput: (e) => { state[key] = Number(e.target.value) || 0; settings(); } }));
/** The text that somebody typed before a language was chosen comes back with "Sample text". */
let ownText = font.sample;
const samples = menu("Text", [["", "Sample text"], ...font.languages.map(({ name }, i) => [String(i), name])], "", (key) => {
  if (state.sample === "" && key !== "") ownText = state.text;
  state.sample = key;
  const own = key === "" ? undefined : font.languages[Number(key)];
  state.text = own ? own.text : ownText;
  state.rtl = Boolean(own?.rtl);
  show();
});
const widths = menu("Width of the page", [["100%", "Full width"], ["1200px", "Desktop, 1200"], ["768px", "Tablet, 768"], ["390px", "Phone, 390"]], "100%", (key) => { state.width = key; settings(); });
const isAt = ({ location }) => Object.entries(location).every(([tag, value]) => Math.abs((state.location[tag] ?? value) - value) < 0.05);
const styleAt = () => { const at = font.instances.findIndex(isAt); return at < 0 ? null : String(at); };
const sliders = [];
const styles = font.instances.length === 0 ? null : menu("Style", font.instances.map(({ name }, i) => [String(i), name]), styleAt(), (key) => { Object.assign(state.location, font.instances[Number(key)].location); for (const update of sliders) update(); settings(); });
const axes = font.axes.map(({ tag, name, minimum, initial, maximum }) => {
  const step = (maximum - minimum) / 500 || 1;
  const slider = el("input", { type: "range", min: minimum, max: maximum, step, value: initial, title: name || tag });
  const field = el("input", { type: "number", min: minimum, max: maximum, step: "any", value: initial, attributes: { "aria-label": (name || tag) + ", exact" } });
  const put = (value) => { state.location[tag] = Math.max(minimum, Math.min(maximum, value)); styles?.set(styleAt()); settings(); };
  const round = (value) => Math.round(value * 100) / 100;
  slider.addEventListener("input", () => { put(Number(slider.value)); field.value = round(state.location[tag]); });
  // What is typed stays as it is until the field is left
  field.addEventListener("input", () => { if (field.value === "" || Number.isNaN(Number(field.value))) return; put(Number(field.value)); slider.value = state.location[tag]; });
  field.addEventListener("change", () => { field.value = round(state.location[tag]); });
  sliders.push(() => { slider.value = state.location[tag]; field.value = round(state.location[tag]); });
  return el("label", {}, name || tag, slider, field);
});
const features = font.features.map(({ tag }) => el("button", { textContent: tag, attributes: { "aria-pressed": String(state.features[tag]) }, onclick: (e) => { state.features[tag] = !state.features[tag]; e.target.setAttribute("aria-pressed", String(state.features[tag])); settings(); } }));
const tone = el("button", { textContent: "Light / Dark", onclick: () => { root.dataset.tone = root.dataset.tone === "dark" ? "light" : "dark"; } });
document.body.append(el("div", { className: "bar" }, el("b", { textContent: font.family + " " + font.style }), tabs, samples.root, number("Tracking", "tracking", -200, 500, 5), number("Leading", "leading", 0.8, 3, 0.05), widths.root, ...(styles ? [styles.root] : []), ...axes, ...features, tone), main);
show();
`;
