/**
 * As much of a browser as React needs to show a view, and hands to use it:
 * buttons are pressed, fields filled in and keys pressed as a person does, so
 * that a test of a view knows nothing of how it is made. Nothing has a size.
 */
import { createRequire } from "node:module";
import { after } from "node:test";
import { keepModules } from "./load.mjs";

class Target {
  #listeners = [];

  addEventListener(type, listener, options) {
    const capture = options === true || Boolean(options?.capture);
    if (listener && !this.#listeners.some((own) => own.type === type && own.listener === listener && own.capture === capture)) this.#listeners.push({ type, listener, capture, once: Boolean(options?.once) });
  }

  removeEventListener(type, listener, options) {
    const capture = options === true || Boolean(options?.capture);
    this.#listeners = this.#listeners.filter((own) => own.type !== type || own.listener !== listener || own.capture !== capture);
  }

  hear(event, capture) {
    for (const own of [...this.#listeners]) {
      if (own.type !== event.type || own.capture !== capture || event.isStoppedAtOnce) continue;
      if (own.once) this.removeEventListener(own.type, own.listener, own.capture);
      event.currentTarget = this;
      if (typeof own.listener === "function") own.listener.call(this, event);
      else own.listener.handleEvent(event);
    }
  }

  dispatchEvent(event) {
    event.target = this;
    const path = [];
    for (let own = this; own; own = own.parentNode ?? (own === document ? page : null)) path.push(own);
    for (const own of [...path].reverse()) if (!event.isStopped) own.hear(event, true);
    for (const own of event.bubbles ? path : [this]) if (!event.isStopped) own.hear(event, false);
    return !event.defaultPrevented;
  }
}

class PageEvent {
  bubbles = true;
  defaultPrevented = false;
  eventPhase = 0;
  isStopped = false;
  isStoppedAtOnce = false;
  timeStamp = performance.now();

  constructor(type, more = {}) {
    Object.assign(this, { type, ...more });
  }

  preventDefault() {
    this.defaultPrevented = true;
  }

  stopPropagation() {
    this.isStopped = true;
  }

  stopImmediatePropagation() {
    this.isStopped = this.isStoppedAtOnce = true;
  }
}

class Node extends Target {
  parentNode = null;
  childNodes = [];

  constructor(nodeType, nodeName) {
    super();
    this.nodeType = nodeType;
    this.nodeName = nodeName;
  }

  get ownerDocument() {
    return this === document ? null : document;
  }

  get parentElement() {
    return this.parentNode?.nodeType === 1 ? this.parentNode : null;
  }

  get firstChild() {
    return this.childNodes[0] ?? null;
  }

  get lastChild() {
    return this.childNodes.at(-1) ?? null;
  }

  get nextSibling() {
    const siblings = this.parentNode?.childNodes ?? [];
    return siblings[siblings.indexOf(this) + 1] ?? null;
  }

  get nextElementSibling() {
    let next = this.nextSibling;
    while (next && next.nodeType !== 1) next = next.nextSibling;
    return next;
  }

  get textContent() {
    return this.childNodes.map(({ textContent }) => textContent).join("");
  }

  set textContent(text) {
    for (const child of [...this.childNodes]) this.removeChild(child);
    if (text !== "") this.appendChild(document.createTextNode(text));
  }

  get isConnected() {
    return this === document || Boolean(this.parentNode?.isConnected);
  }

  appendChild(child) {
    return this.insertBefore(child, null);
  }

  insertBefore(child, next) {
    child.parentNode?.removeChild(child);
    this.childNodes.splice(next ? this.childNodes.indexOf(next) : this.childNodes.length, 0, child);
    child.parentNode = this;
    return child;
  }

  removeChild(child) {
    const at = this.childNodes.indexOf(child);
    if (at < 0) throw new Error("The node to be removed is not a child of this node");
    if (child.contains(document.activeElement)) document.activeElement = document.body;
    this.childNodes.splice(at, 1);
    child.parentNode = null;
    return child;
  }

  contains(other) {
    for (let own = other; own; own = own.parentNode) if (own === this) return true;
    return false;
  }
}

class Text extends Node {
  constructor(text) {
    super(3, "#text");
    this.nodeValue = String(text);
  }

  get data() {
    return this.nodeValue;
  }

  get textContent() {
    return this.nodeValue;
  }

  set textContent(text) {
    this.nodeValue = String(text);
  }
}

const kebab = (name) => name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);

class Element extends Node {
  #attributes = new Map();
  style = { setProperty: (name, value) => (this.style[name] = value), removeProperty: (name) => delete this.style[name], getPropertyValue: (name) => this.style[name] ?? "" };
  dataset = new Proxy({}, { get: (_, name) => (typeof name === "string" ? (this.getAttribute(`data-${kebab(name)}`) ?? undefined) : undefined) });
  scrollTop = 0;
  scrollLeft = 0;
  clientWidth = 0;
  clientHeight = 0;
  offsetWidth = 0;
  offsetHeight = 0;

  constructor(name, namespaceURI = "http://www.w3.org/1999/xhtml") {
    super(1, namespaceURI.endsWith("xhtml") ? name.toUpperCase() : name);
    this.localName = name;
    this.namespaceURI = namespaceURI;
  }

  get tagName() {
    return this.nodeName;
  }

  get className() {
    return this.getAttribute("class") ?? "";
  }

  get classList() {
    const names = () => this.className.split(/\s+/).filter(Boolean);
    const set = (own) => this.setAttribute("class", own.join(" "));
    return {
      contains: (name) => names().includes(name),
      add: (...more) => set([...new Set([...names(), ...more])]),
      remove: (...gone) => set(names().filter((name) => !gone.includes(name))),
      toggle: (name, isOn) => set([...names().filter((own) => own !== name), ...(isOn ? [name] : [])]),
    };
  }

  getAttribute(name) {
    return this.#attributes.get(name) ?? null;
  }

  setAttribute(name, value) {
    this.#attributes.set(name, String(value));
  }

  setAttributeNS(_, name, value) {
    this.setAttribute(name, value);
  }

  removeAttribute(name) {
    this.#attributes.delete(name);
  }

  hasAttribute(name) {
    return this.#attributes.has(name);
  }

  get disabled() {
    return this.hasAttribute("disabled");
  }

  get title() {
    return this.getAttribute("title") ?? "";
  }

  focus() {
    const before = document.activeElement;
    if (before === this || this.disabled) return;
    if (before && before !== document.body) blur(before, this);
    document.activeElement = this;
    this.dispatchEvent(new PageEvent("focusin", { relatedTarget: before }));
  }

  blur() {
    if (document.activeElement === this) blur(this, null);
  }

  selectionStart = 0;
  selectionEnd = 0;

  select() {
    this.selectionStart = 0;
    this.selectionEnd = this.value?.length ?? 0;
  }

  setSelectionRange() {}

  setPointerCapture() {}

  scrollIntoView() {}

  /** Of a canvas: nothing is drawn. */
  getContext() {
    return null;
  }

  getBoundingClientRect() {
    return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0 };
  }

  /** Only what the panel looks for: a tag or a class. */
  querySelectorAll(selector) {
    const matches = selector.startsWith(".") ? (own) => own.classList.contains(selector.slice(1)) : (own) => own.localName === selector;
    return elementsIn(this).filter(matches);
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  closest(selector) {
    for (let own = this; own?.nodeType === 1; own = own.parentNode) if (selector.startsWith(".") ? own.classList.contains(selector.slice(1)) : own.localName === selector) return own;
    return null;
  }
}

function blur(element, next) {
  document.activeElement = document.body;
  element.dispatchEvent(new PageEvent("focusout", { relatedTarget: next }));
}

/** React watches `value` and `checked`, and finds them where a browser has them. */
class Input extends Element {
  #value = "";
  #isChecked = false;

  get value() {
    return this.#value;
  }

  set value(value) {
    // As in a browser, another text puts the cursor at its end, and nothing is selected any more
    if (String(value) !== this.#value) this.selectionStart = this.selectionEnd = String(value).length;
    this.#value = String(value);
  }

  get checked() {
    return this.#isChecked;
  }

  set checked(isChecked) {
    this.#isChecked = Boolean(isChecked);
  }

  get options() {
    return this.querySelectorAll("option");
  }

  get type() {
    return this.getAttribute("type") ?? "text";
  }

  set type(type) {
    this.setAttribute("type", type);
  }
}

class SelectOption extends Element {
  selected = false;

  get value() {
    return this.getAttribute("value") ?? this.textContent;
  }

  set value(next) {
    this.setAttribute("value", next);
  }
}

class PageDocument extends Node {
  defaultView = globalThis;
  readyState = "complete";
  oninput = null;

  constructor() {
    super(9, "#document");
  }

  createElement(name) {
    if (name === "option") return new SelectOption(name);
    return ["input", "textarea", "select"].includes(name) ? new Input(name) : new Element(name);
  }

  createElementNS(namespace, name) {
    return new Element(name, namespace);
  }

  createTextNode(text) {
    return new Text(text);
  }

  createComment() {
    return new Node(8, "#comment");
  }

  hasFocus() {
    return true;
  }
}

const elementsIn = (node) => node.childNodes.flatMap((child) => (child.nodeType === 1 ? [child, ...elementsIn(child)] : []));

// It would keep a test from coming to its end
delete globalThis.BroadcastChannel;

const page = new Target();
const document = new PageDocument();
document.documentElement = document.appendChild(document.createElement("html"));
document.body = document.documentElement.appendChild(document.createElement("body"));
document.activeElement = document.body;

const stored = new Map();
export const localStorage = { getItem: (name) => stored.get(name) ?? null, setItem: (name, value) => stored.set(name, String(value)), removeItem: (name) => stored.delete(name) };
/** What was put on the clipboard last. */
export const clipboard = { text: "", writeText: async (text) => void (clipboard.text = text) };
/** The questions and messages of the panel, and the answers to the next questions; "yes" when there is none. */
export const dialogs = { shown: [], answers: [] };

Object.defineProperty(globalThis, "navigator", { value: { clipboard, userAgent: "a test", platform: "MacIntel" }, configurable: true });
Object.assign(globalThis, {
  window: globalThis,
  document,
  localStorage,
  location: { search: "", href: "file:///index.html", protocol: "file:" },
  HTMLIFrameElement: class {},
  HTMLElement: Element,
  Element,
  Node,
  ResizeObserver: class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
  innerWidth: 640,
  innerHeight: 480,
  requestAnimationFrame: (run) => setTimeout(() => run(performance.now()), 0),
  cancelAnimationFrame: clearTimeout,
  getComputedStyle: () => ({ overflowX: "visible", overflowY: "visible", display: "block", gridTemplateColumns: "", rowGap: "" }),
  getSelection: () => ({ anchorNode: null, focusNode: null, anchorOffset: 0, focusOffset: 0, rangeCount: 0 }),
  alert: (text) => dialogs.shown.push(text),
  confirm: (text) => (dialogs.shown.push(text), dialogs.answers.shift() ?? true),
  addEventListener: page.addEventListener.bind(page),
  removeEventListener: page.removeEventListener.bind(page),
  dispatchEvent: page.dispatchEvent.bind(page),
  IS_REACT_ACT_ENVIRONMENT: true,
});

const require = createRequire(import.meta.url);
const React = require("react");
const { createRoot } = require("react-dom/client");
const { act } = React;

const labelOf = (element) => element.getAttribute("aria-label") ?? (element.textContent.trim() || element.title);

/** Hands and eyes for what `container` shows. A name is a label, or a part of it as a regular expression. */
function screenOf(container) {
  const find = (what, name, isIt) => {
    const all = elementsIn(container).filter(isIt);
    const found = all.filter((element) => [labelOf(element), element.title].some((label) => (name instanceof RegExp ? name.test(label) : label === name)));
    if (found.length === 0) throw new Error(`No ${what} ${name}. There are: ${all.map(labelOf).join(" | ")}`);
    return found[0];
  };
  const press = async (element, more) => {
    if (element.disabled) throw new Error(`${labelOf(element)} cannot be pressed`);
    await act(async () => {
      element.dispatchEvent(new PageEvent("mousedown", { button: 0, ...more }));
      if (["button", "input"].includes(element.localName)) element.focus();
      else document.activeElement.blur?.();
      element.dispatchEvent(new PageEvent("mouseup", { button: 0, ...more }));
      if (element.type === "checkbox") Object.getOwnPropertyDescriptor(Input.prototype, "checked").set.call(element, !element.checked);
      element.dispatchEvent(new PageEvent("click", { button: 0, detail: 1, ...more }));
    });
  };
  /** A field stands in its label, or in the row that has a title. */
  const isField = ({ localName }) => localName === "input" || localName === "textarea";
  const field = (name) => {
    const own = elementsIn(container).find((element) => isField(element) && [element.getAttribute("aria-label"), element.title, element.getAttribute("placeholder")].includes(name));
    const around = own ?? elementsIn(container).find((element) => (element.localName === "label" ? element.textContent.trim() === name : element.title === name) && elementsIn(element).some(isField));
    if (!around) throw new Error(`No field ${name}`);
    return own ?? elementsIn(around).find(isField);
  };
  const type = async (element, text) => {
    await act(async () => element.focus());
    await act(async () => {
      Object.getOwnPropertyDescriptor(Input.prototype, "value").set.call(element, text);
      element.dispatchEvent(new PageEvent("input"));
    });
  };
  const key = (name, more = {}) => act(async () => void document.activeElement.dispatchEvent(new PageEvent("keydown", { key: name, ...more })));
  return {
    container,
    elements: () => elementsIn(container),
    text: () => container.textContent,
    button: (name) => find("button", name, ({ localName }) => localName === "button"),
    press: (name, more) => press(find("button", name, ({ localName }) => localName === "button"), more),
    pressOn: press,
    async doublePressOn(element) {
      await press(element);
      await act(async () => void element.dispatchEvent(new PageEvent("dblclick", { button: 0, detail: 2 })));
    },
    typeIn: type,
    field,
    /** Types over what is in the field, one letter after the other, and leaves it with Enter. */
    async fill(name, text, last = "Enter") {
      const element = field(name);
      for (let i = 0; i <= text.length; i++) if (i > 0 || text === "") await type(element, text.slice(0, i));
      if (last) await key(last);
    },
    /** Goes into a field with the Tab key and types: what is selected there then gives way. */
    async tabInto(name, text) {
      const element = field(name);
      await act(async () => {
        element.select();
        element.focus();
      });
      const { value, selectionStart, selectionEnd } = element;
      const [before, after] = [value.slice(0, selectionStart), value.slice(selectionEnd)];
      for (let i = 1; i <= text.length; i++) await type(element, before + text.slice(0, i) + after);
    },
    key,
    leave: () => act(async () => document.activeElement.blur?.()),
    /** Opens a menu by what it shows, and chooses. */
    async choose(shown, option) {
      const menu = elementsIn(container).find((element) => element.classList.contains("ai-menu-trigger") && (shown instanceof RegExp ? shown.test(element.textContent) : element.textContent === shown));
      if (!menu) throw new Error(`No menu shows ${shown}`);
      await press(menu);
      const item = elementsIn(container).find((element) => element.classList.contains("ai-menu-item") && (option instanceof RegExp ? option.test(element.textContent) : element.textContent === option));
      if (!item) throw new Error(`The menu has no ${option}: ${elementsIn(container).filter((element) => element.classList.contains("ai-menu-item")).map(({ textContent }) => textContent).join(" | ")}`);
      await press(item);
    },
    rows: () => elementsIn(container).filter((element) => element.classList.contains("ai-term-row")),
  };
}

let store;

/** Modules of the panel, the one of the font first. What is shown has to come from the same call. */
export async function loadViews(...paths) {
  const { modules, close } = await keepModules("/src/state/project-store.tsx", ...paths);
  after(close);
  [store] = modules;
  return modules;
}

/** Shows a view with `project`. `font()` is the font as the view has left it, `state()` all that the panel knows. */
export async function show(View, project, { props = {}, selected } = {}) {
  localStorage.setItem("ductus.project.v1", JSON.stringify(project));
  let studio;
  const Watch = () => ((studio = store.useStudio()), null);
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  await act(async () => root.render(React.createElement(store.StudioProvider, null, React.createElement(Watch), React.createElement(View, props))));
  const run = (action) => act(async () => studio.dispatch(action));
  if (selected) await run({ type: "SELECT_GLYPH", name: selected });
  return {
    ...screenOf(container),
    all: (selector) => container.querySelectorAll(selector),
    state: () => studio.state,
    font: () => studio.state.project,
    run,
    /** Until what a view does in the background is done. */
    settle: (ms = 0) => act(() => new Promise((resolve) => setTimeout(resolve, ms))),
    async close() {
      await act(async () => root.unmount());
      document.body.removeChild(container);
      dialogs.shown.length = dialogs.answers.length = 0;
    },
  };
}

/** The mouse over an element or the window, at a place of the screen. */
export const pointer = (type, target, clientX, clientY) => act(async () => void target.dispatchEvent(new PageEvent(type, { button: 0, clientX, clientY })));
