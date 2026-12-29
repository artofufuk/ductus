/** Letters that are changed together stay the letters they are. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { bundle } from "../scripts/build.mjs";
import { illustrator } from "./stand-in.mjs";

const EM = 1000;
const at = (x, y) => ({ x, y, inX: x, inY: y, outX: x, outY: y });
const contour = (...points) => ({ closed: true, nodes: points.map(([x, y]) => at(x, y)) });
/** Letters that can be told from each other by their boxes: a stroke with a foot and, on some, a dot. */
const LETTERS = Array.from({ length: 160 }, (_, i) => {
  const [width, height] = [300 + ((i * 37) % 500), 400 + ((i * 53) % 350)];
  const contours = [contour([50, i % 7 === 0 ? -180 : 0], [50 + width, 0], [50 + width, 90], [140, height])];
  if (i % 3 === 0) contours.push(contour([60, height + 60], [150, height + 60], [150, height + 140]));
  return { glyphName: `g${i}`, advanceWidth: width + 110, contours };
});
const boxOf = (points) => [Math.min(...points.map(([x]) => x)), Math.min(...points.map(([, y]) => y)), Math.max(...points.map(([x]) => x)), Math.max(...points.map(([, y]) => y))];
const roomOf = (contours) => {
  const [left, bottom, right, top] = boxOf(contours.flatMap(({ nodes }) => nodes.map(({ x, y }) => [x, y])));
  return { left, right, top, bottom: -bottom, above: 900, below: 250 };
};
const metrics = { unitsPerEm: EM, ascender: 800, capHeight: 720, xHeight: 520, baseline: 0, descender: -200 };

for (const hasIds of [true, false]) {
  describe(`letters changed together, ${hasIds ? "with" : "without"} ids of their paths`, () => {
    /** A document with LETTERS, and what the panel does with it. */
    const open = ({ isFitting = true } = {}) => {
      const ai = illustrator(bundle(), { hasIds });
      ai.call("setAutoFit", { enabled: isFitting });
      ai.call("prepareDocument", { layerName: "Master_Regular" });
      ai.call("drawGlyphs", { isNew: true, isLast: true, layerName: "Master_Regular", metrics, glyphs: LETTERS.map((letter) => ({ ...letter, room: roomOf(letter.contours) })) });
      const sync = () => {
        if (isFitting) ai.call("autoFitArtboards", { unitsPerEm: EM, descender: -200, padPt: 10, gapX: 24 });
        const { artboards } = ai.call("pullArtboards", { unitsPerEm: EM, descender: -200, layerName: "Master_Regular" });
        return Object.fromEntries(artboards.map(({ glyphName, advanceWidthPt, drawing: { origin: [ox, oy], unitsPerPoint: k, paths } }) => {
          const points = paths.flatMap(({ points: v }) => Array.from({ length: v.length / 7 }, (_, i) => [(v[i * 7] - ox) * k, (v[i * 7 + 1] - oy) * k]));
          return [glyphName, { width: advanceWidthPt * k, paths: paths.length, points }];
        }));
      };
      sync();
      const { list } = ai.layer("Master_Regular");
      const items = (names) => list.filter((item) => names === undefined || names.has(byItem.get(item)));
      const byItem = new Map(list.map((item, i) => [item, LETTERS[LETTERS.length - 1 - i].glyphName]));
      const middleOf = (chosen) => {
        const [x0, y0, x1, y1] = boxOf(chosen.flatMap((item) => item.anchors()));
        return [(x0 + x1) / 2, (y0 + y1) / 2];
      };
      /** Object > Transform of what is selected, around its middle. */
      const transform = ([a, b, c, d], chosen = items()) => ai.edit(() => {
        const [mx, my] = middleOf(chosen);
        for (const item of chosen) item.change(([x, y]) => [mx + a * (x - mx) + c * (y - my), my + b * (x - mx) + d * (y - my)]);
      });
      return { ai, sync, items, transform, middleOf };
    };
    const place = (letter, map, width = letter.advanceWidth) => ({ width, points: letter.contours.flatMap(({ nodes }) => nodes.map(({ x, y }) => map(x, y, letter))) });
    const check = (read, expected) => {
      for (const letter of LETTERS) {
        const [own, wanted] = [read[letter.glyphName], expected(letter)];
        assert.equal(own.paths, letter.contours.length, `${letter.glyphName} has all of its parts and none of others`);
        assert.ok(Math.abs(own.width - wanted.width) < 0.6, `${letter.glyphName} is ${own.width} wide and not ${wanted.width}`);
        own.points.forEach(([x, y], i) => assert.ok(Math.abs(x - wanted.points[i][0]) < 0.6 && Math.abs(y - wanted.points[i][1]) < 0.6, `${letter.glyphName}: ${[x, y]} is not ${wanted.points[i]}`));
      }
    };
    const same = (letter) => place(letter, (x, y) => [x, y]);
    const scaled = (sx, sy = sx) => (letter) => place(letter, (x, y) => [x * sx, y * sy], letter.advanceWidth * sx);

    for (const [sx, sy] of [[1.1, 1.1], [1.5, 1.5], [2, 2], [0.5, 0.5], [1.3, 1], [1, 1.4]]) {
      it(`scales all to ${sx * 100}% x ${sy * 100}%`, () => {
        const { sync, transform } = open();
        transform([sx, 0, 0, sy]);
        check(sync(), scaled(sx, sy));
        check(sync(), scaled(sx, sy));
      });
    }

    it("leaves widths alone when artboards do not follow the letters", () => {
      const { sync, transform } = open({ isFitting: false });
      transform([1.5, 0, 0, 1.5]);
      check(sync(), (letter) => place(letter, (x, y) => [letter.advanceWidth / 2 + (x - letter.advanceWidth / 2) * 1.5, y * 1.5]));
    });

    it("scales some letters and leaves the others", () => {
      const { sync, transform, items } = open();
      const some = new Set(LETTERS.slice(20, 90).map(({ glyphName }) => glyphName));
      transform([1.6, 0, 0, 1.6], items(some));
      check(sync(), (letter) => (some.has(letter.glyphName) ? scaled(1.6) : same)(letter));
    });

    it("scales each letter around its own middle", () => {
      const { ai, sync, items, middleOf } = open();
      ai.edit(() => {
        for (const item of items()) {
          const [mx, my] = middleOf([item]);
          item.change(([x, y]) => [mx + 1.8 * (x - mx), my + 1.8 * (y - my)]);
        }
      });
      check(sync(), (letter) => {
        const { top, bottom } = roomOf(letter.contours);
        const middle = (top - bottom) / 2;
        return place(letter, (x, y) => [x * 1.8, middle + 1.8 * (y - middle)], letter.advanceWidth * 1.8);
      });
    });

    it("slants, turns and flips letters where they stand", () => {
      const around = (letter) => {
        const { left, right, top, bottom } = roomOf(letter.contours);
        return [(left + right) / 2, (top - bottom) / 2];
      };
      const [cos, sin] = [Math.cos(0.3), Math.sin(0.3)];
      for (const [matrix, expected] of [
        [[1, 0, 0.25, 1], (letter) => place(letter, (x, y) => [x + 0.25 * y, y])],
        [[cos, sin, -sin, cos], (letter) => { const [mx, my] = around(letter); return place(letter, (x, y) => [mx + cos * (x - mx) - sin * (y - my), my + sin * (x - mx) + cos * (y - my)]); }],
        [[-1, 0, 0, 1], (letter) => place(letter, (x, y) => [letter.advanceWidth - x, y])],
        [[1, 0, 0, -1], (letter) => { const [, my] = around(letter); return place(letter, (x, y) => [x, 2 * my - y]); }],
      ]) {
        const { sync, transform } = open({ isFitting: false });
        transform(matrix);
        check(sync(), expected);
      }
    });

    it("brings letters back that were moved onto the artboards of others, and leaves a small move", () => {
      const { ai, sync, items } = open();
      ai.edit(() => items().forEach((item) => item.translate(400, 0)));
      check(sync(), same);
      ai.edit(() => items().forEach((item) => item.translate(1.8, 0)));
      check(sync(), (letter) => place(letter, (x, y) => [x + 10, y]));
    });

    it("lets the user undo and redo it", () => {
      const { ai, sync, transform } = open();
      transform([1.5, 0, 0, 1.5]);
      sync();
      ai.undo(); // what Ductus did
      for (const [, { paths }] of Object.entries(sync())) assert.ok(paths > 0);
      ai.undo(); // what the user did
      check(sync(), same);
      ai.redo();
      sync();
      ai.redo();
      check(sync(), scaled(1.5));
      // And goes on from there
      transform([2, 0, 0, 2]);
      check(sync(), scaled(3));
    });

    it("goes on after an undo that left letters away from their artboards", () => {
      const { ai, sync, transform, items } = open();
      transform([1.5, 0, 0, 1.5]);
      sync();
      ai.undo();
      sync();
      ai.edit(() => items(new Set(["g5"]))[0].translate(0, 1.8));
      const read = sync();
      for (const letter of LETTERS) assert.equal(read[letter.glyphName].paths, letter.contours.length, letter.glyphName);
    });

    it("writes letters that were changed in the panel, larger and back, with other changes in between", () => {
      const { ai, sync, transform } = open();
      const write = (k) => {
        for (let i = 0; i < LETTERS.length; i += 40) {
          const glyphs = LETTERS.slice(i, i + 40).map(({ glyphName, advanceWidth, contours }) => {
            const own = contours.map(({ nodes }) => contour(...nodes.map(({ x, y }) => [x * k, y * k])));
            return { glyphName, advanceWidth: advanceWidth * k, contours: own, room: roomOf(own) };
          });
          assert.equal(ai.call("replaceOutlines", { unitsPerEm: EM, descender: -200, layerName: "Master_Regular", glyphs }).isCrowded, false);
        }
      };
      for (const k of [1.2, 2, 0.7]) {
        write(k);
        check(sync(), scaled(k));
      }
      write(1.5);
      transform([1.2, 0, 0, 1.2]);
      check(sync(), scaled(1.8));
      write(1);
      check(sync(), same);
    });

    it("moves a letter by its sidebearing without drawing it again", () => {
      const { ai, sync, items } = open();
      const before = items();
      const glyphs = LETTERS.map((letter) => ({ ...letter, advanceWidth: letter.advanceWidth + 80, contours: letter.contours.map(({ nodes }) => contour(...nodes.map(({ x, y }) => [x + 40, y]))) }));
      ai.call("replaceOutlines", { unitsPerEm: EM, descender: -200, layerName: "Master_Regular", glyphs });
      assert.deepEqual(items().filter((item, i) => item !== before[i]), []);
      check(sync(), (letter) => place(letter, (x, y) => [x + 40, y], letter.advanceWidth + 80));
    });

    it("moves a colored letter without drawing it again, as long as its color stays", () => {
      const cases = [
        ["RGB", { typename: "RGBColor", red: 255, green: 136, blue: 0 }, "#ff8800", true],
        ["RGB", { typename: "RGBColor", red: 20, green: 20, blue: 20 }, "#141414", true],
        ["RGB", { typename: "RGBColor", red: 255, green: 136, blue: 0 }, "#ff0000", false],
        // Red as Illustrator converts it, and black
        ["CMYK", { typename: "CMYKColor", cyan: 0, magenta: 99, yellow: 100, black: 5 }, "#ff0000", true],
        ["CMYK", { typename: "CMYKColor", cyan: 0, magenta: 0, yellow: 0, black: 100 }, "#ff0000", false],
      ];
      for (const [space, fillColor, fill, isMoved] of cases) {
        const { ai, items } = open();
        ai.document.documentColorSpace = `DocumentColorSpace.${space}`;
        for (const item of items()) for (const path of item.list ?? [item]) path.fillColor = fillColor;
        const before = items();
        const glyphs = LETTERS.map((letter) => ({ ...letter, contours: letter.contours.map(({ nodes }) => ({ ...contour(...nodes.map(({ x, y }) => [x + 40, y])), fill })) }));
        ai.call("replaceOutlines", { unitsPerEm: EM, descender: -200, layerName: "Master_Regular", glyphs });
        assert.equal(items().every((item, i) => item === before[i]), isMoved, `${space} ${fill}`);
      }
    });

    it("keeps artboards in their order, inside the canvas and apart from each other", () => {
      const { ai, sync, transform } = open();
      transform([2, 0, 0, 2]);
      sync();
      const boards = ai.document.artboards.map(({ artboardRect }) => artboardRect);
      boards.forEach((a, i) => {
        for (const b of boards.slice(i + 1)) assert.ok(a[2] <= b[0] || b[2] <= a[0] || a[3] >= b[1] || b[3] >= a[1], `${a} lies on ${b}`);
        const next = boards[i + 1];
        assert.ok(!next || next[0] > a[2] || next[1] < a[1], "to the right, or in a row below");
      });
    });
  });
}

describe("one letter by itself", () => {
  it("gets what is drawn or put on its artboard", () => {
    const ai = illustrator(bundle());
    ai.call("prepareDocument", { layerName: "Master_Regular" });
    ai.call("drawGlyphs", { isNew: true, isLast: true, layerName: "Master_Regular", metrics, glyphs: LETTERS.slice(0, 5).map((letter) => ({ ...letter, room: roomOf(letter.contours) })) });
    const count = () => {
      ai.call("autoFitArtboards", { unitsPerEm: EM, descender: -200 });
      return ai.call("pullArtboards", { unitsPerEm: EM, descender: -200, layerName: "Master_Regular" }).artboards.map(({ drawing }) => drawing.paths.length);
    };
    assert.deepEqual(count(), [2, 1, 1, 2, 1]);
    const [, , , , first] = ai.layer("Master_Regular").list;
    const [dot] = first.list.slice().sort((a, b) => a.pathPoints.length - b.pathPoints.length);
    // The dot of one letter goes to the next
    const [from, to] = ai.document.artboards.map(({ artboardRect }) => artboardRect[0]);
    ai.edit(() => dot.translate(to - from, 0));
    assert.deepEqual(count(), [1, 2, 1, 2, 1]);
    // And a new path belongs to where it was drawn
    ai.edit(() => ai.layer("Master_Regular").pathItems.add().setEntirePath([[from + 10, 7000], [from + 20, 7000], [from + 20, 7010]].map(([x]) => [x, ai.document.artboards[0].artboardRect[1] - 50 - (x % 7)])));
    assert.deepEqual(count(), [2, 2, 1, 2, 1]);
  });
});
