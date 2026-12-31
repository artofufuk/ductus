/** The page that opens in the browser: its lists, fields and sample text, in a document that has as much as the page needs. */
import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { loadModules } from "./load.mjs";
import { smallFont, withMasters } from "./letters-for-tests.mjs";

const [{ createBlankProject }, engine, { buildWebTest }] = await loadModules("/src/state/project-store.tsx", "@ductus/font-engine", "@ductus/font-engine/web-test");

let document;
class Element {
  children = [];
  parent = null;
  attributes = {};
  dataset = {};
  listeners = {};
  textContentOwn = "";
  style = { setProperty() {} };
  constructor(tag) {
    this.tag = tag;
  }
  append(...nodes) {
    for (const node of nodes) typeof node === "string" ? this.children.push(Object.assign(new Element("#text"), { textContentOwn: node })) : ((node.parent = this), this.children.push(node));
  }
  replaceChildren(...nodes) {
    this.children = [];
    this.append(...nodes);
  }
  remove() {
    this.parent.children.splice(this.parent.children.indexOf(this), 1);
  }
  get textContent() {
    return this.textContentOwn + this.children.map((own) => own.textContent).join("");
  }
  set textContent(text) {
    this.children = [];
    this.textContentOwn = String(text);
  }
  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }
  addEventListener(type, listener) {
    (this.listeners[type] ??= []).push(listener);
  }
  fire(type, more = {}) {
    let prevented = false;
    const event = { target: this, preventDefault: () => (prevented = true), ...more };
    for (let node = this; node; node = node.parent) for (const listener of [...(node.listeners[type] ?? []), node[`on${type}`]].filter(Boolean)) listener(event);
    return prevented;
  }
  focus() {
    document.activeElement = this;
  }
  contains(other) {
    for (let node = other; node; node = node.parent) if (node === this) return true;
    return false;
  }
  all() {
    return this.children.flatMap((own) => [own, ...own.all()]);
  }
  querySelectorAll(selector) {
    return this.all().filter((own) => (selector === ".set" ? (own.className ?? "").split(" ").includes("set") : own.contentEditable));
  }
}

const font = (() => {
  const own = withMasters(engine, smallFont(createBlankProject()));
  const letter = (char) => ({ ...own.glyphs.A, name: engine.glyphNameForCodepoint(char.codePointAt(0)), character: char, unicode: char.codePointAt(0) });
  const alphabet = Object.fromEntries([..."ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"].map((char) => [letter(char).name, letter(char)]));
  return { ...own, sampleText: "Only my own words", glyphs: { ...own.glyphs, ...alphabet } };
})();

function open(shown = font) {
  document = { body: new Element("body"), documentElement: new Element("html"), listeners: {}, createElement: (tag) => new Element(tag), addEventListener: Element.prototype.addEventListener };
  const html = buildWebTest(shown, { source: "font.ttf", format: "truetype", features: "feature kern { } kern;", isVariable: true });
  const script = /<script>([^]*?)<\/script>/.exec(html)[1];
  new Function("document", "matchMedia", script)(document, () => ({ matches: false }));
  const all = () => document.body.all();
  const button = (title) => all().find((own) => own.tag === "button" && own.title === title);
  return {
    all, button,
    options: () => all().filter((own) => own.attributes.role === "option"),
    lines: () => document.body.querySelectorAll("editable").map((own) => own.textContent),
    set: () => document.body.querySelectorAll(".set")[0],
    field: (name) => all().find((own) => own.tag === "input" && own.attributes["aria-label"] === name),
    labelled: (name) => all().find((own) => own.tag === "label" && own.textContent.startsWith(name)).children.find((own) => own.tag === "input"),
    key: (key) => document.activeElement.fire("keydown", { key })
  };
}

describe("the web test", () => {
  let page;
  beforeEach(() => (page = open()));

  it("goes back to the sample text, and not to the first language", () => {
    assert.equal(page.lines()[0], "Only my own words");
    page.button("Text").fire("click");
    const [sample, first] = page.options();
    assert.equal(sample.attributes["aria-selected"], "true");
    first.fire("click");
    const inLanguage = page.lines()[0];
    assert.notEqual(inLanguage, "Only my own words");
    assert.equal(page.button("Text").textContent, first.textContent);
    page.button("Text").fire("click");
    page.options()[0].fire("click");
    assert.equal(page.lines()[0], "Only my own words");
    assert.equal(page.button("Text").textContent, "Sample text");
  });

  it("keeps what was typed for when the sample text comes back", () => {
    const line = document.body.querySelectorAll("editable")[0];
    line.textContent = "Mine";
    line.fire("input");
    page.button("Text").fire("click");
    page.options()[1].fire("click");
    page.button("Text").fire("click");
    page.options()[0].fire("click");
    assert.equal(page.lines()[0], "Mine");
  });

  it("has lists that are alike and work with the keyboard", () => {
    for (const title of ["Text", "Width of the page", "Style"]) {
      const button = page.button(title);
      assert.equal(button.attributes["aria-haspopup"], "listbox", title);
      button.focus();
      assert.ok(page.key("ArrowDown"), "the page does not scroll");
      assert.equal(button.attributes["aria-expanded"], "true");
      assert.equal(document.activeElement.attributes["aria-selected"], "true", `${title} begins at what is chosen`);
      page.key("End");
      assert.equal(document.activeElement, page.options().at(-1));
      page.key("ArrowDown");
      assert.equal(document.activeElement, page.options().at(-1));
      page.key("Home");
      page.key("Escape");
      assert.deepEqual([page.options().length, document.activeElement], [0, button]);
    }
    page.button("Width of the page").focus();
    page.key("ArrowUp");
    page.key("p");
    page.key("Enter");
    assert.equal(page.button("Width of the page").textContent, "Phone, 390");
    // A click elsewhere closes it and chooses nothing
    page.button("Style").fire("click");
    for (const listener of document.listeners.mousedown) listener({ target: document.body });
    assert.equal(page.options().length, 0);
  });

  it("lists the drawn weights as styles, too, in the order of the axis", () => {
    page = open({ ...font, instances: [{ name: "Medium", location: { wght: 500 } }] });
    assert.equal(page.button("Style").textContent, "Regular");
    page.button("Style").fire("click");
    assert.deepEqual(page.options().map((own) => own.textContent), ["Regular", "Italic", "Medium", "Bold"]);
  });

  it("takes any tracking, leading and place on an axis, and says when that is no style", () => {
    const tracking = page.labelled("Tracking");
    tracking.value = "37";
    tracking.fire("input");
    assert.equal(page.set().style.letterSpacing, "0.037em");
    const leading = page.labelled("Leading");
    leading.value = "1.37";
    leading.fire("input");
    assert.equal(page.set().style.lineHeight, 1.37);
    assert.equal(page.button("Style").textContent, "Regular");
    const [axis] = font.axes;
    const field = page.field(`${axis.name}, exact`);
    field.value = "523.5";
    field.fire("input");
    assert.match(page.set().style.fontVariationSettings, /"wght" 523\.5/);
    assert.equal(page.button("Style").textContent, "Custom");
    page.button("Style").fire("click");
    page.options().find((own) => own.textContent === "Bold").fire("click");
    assert.equal(Number(field.value), 700);
    assert.match(page.set().style.fontVariationSettings, /"wght" 700/);
    field.value = "99999";
    field.fire("input");
    assert.match(page.set().style.fontVariationSettings, new RegExp(`"wght" ${axis.max}`));
    assert.equal(page.set().style.letterSpacing, "0.037em");
  });
});
