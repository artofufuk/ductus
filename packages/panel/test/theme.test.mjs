/** The yellow of warnings, in each of Illustrator's four brightness settings. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const THEMES = ["darkest", "medium-dark", "medium-light", "lightest"];

/** The variables of every theme, from both files that set them. */
const themes = Object.fromEntries(THEMES.map((theme) => [theme, {}]));
for (const file of ["theme", "themes"]) {
  const css = readFileSync(new URL(`../src/styles/${file}.css`, import.meta.url), "utf8");
  for (const [, theme, body] of css.matchAll(/\[data-ai-theme="([\w-]+)"\]\s*\{([^}]*)\}/g)) {
    for (const [, name, value] of body.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6}|transparent)/g)) themes[theme][name] = value;
  }
}

const channels = (color) => [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16) / 255);
const luminance = (color) => {
  const [r, g, b] = channels(color).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (one, other) => {
  const [dark, light] = [luminance(one), luminance(other)].sort((a, b) => a - b);
  return (light + 0.05) / (dark + 0.05);
};
const hue = (color) => {
  const [r, g, b] = channels(color);
  assert.ok(r > g && g > b, `${color} is not between red and green`);
  return (60 * (g - b)) / (r - b);
};

describe("warnings", () => {
  for (const theme of THEMES) {
    it(`are yellow and can be read on the ${theme} panel`, () => {
      const colors = themes[theme];
      const surfaces = ["ai-bg-panel", "ai-bg-well", "face-42", "face-3a"].map((name) => colors[name]);
      for (const name of ["ai-warning", "ai-warning-text"]) {
        assert.ok(hue(colors[name]) > 36 && hue(colors[name]) < 54, `${name} ${colors[name]} has the hue ${Math.round(hue(colors[name]))}`);
      }
      const outline = colors["ai-warning-edge"] === "transparent" ? colors["ai-warning"] : colors["ai-warning-edge"];
      for (const surface of surfaces) {
        assert.ok(contrast(colors["ai-warning-text"], surface) >= 4.5, `text on ${surface}: ${contrast(colors["ai-warning-text"], surface).toFixed(1)}`);
        assert.ok(contrast(outline, surface) >= 3, `triangle on ${surface}: ${contrast(outline, surface).toFixed(1)}`);
      }
      assert.ok(contrast(colors["ai-warning"], "#2b2b2b") >= 4.5, "the mark in the triangle");
    });
  }
});
