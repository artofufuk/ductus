/** Instances of a design space, compared with compiled variable fonts. */
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import type { FontProject } from "@ductus/shared";
import { checkCompatibility, defaultMasterId, instantiateProject, interpolateGlyph, masterLayer, normalizeLocation } from "../index.js";
import { compileVariableFont } from "../node/index.js";
import { makeBaseProject, makeGlyph, needsFontTools, python, randomNumbers, rectCCW } from "./helpers.js";

describe("2-axis 4-master interpolation", () => {
  it("interpolates bilinearly across wght x wdth and instantiates static projects", () => {
    const mMetrics = (asc: number) => ({
      unitsPerEm: 1000,
      ascender: asc,
      descender: -200,
      capHeight: 700,
      xHeight: 500,
      baseline: 0,
      italicAngle: 0,
      lineGap: 0
    });

    // 4 masters: (400, 75), (700, 75), (400, 125), (700, 125)
    // Glyph H width: 400 at (400,75), 500 at (700,75), 600 at (400,125), 800 at (700,125)
    const project: FontProject = {
      schemaVersion: "1.0",
      id: "var-2axis",
      familyName: "VarTwo",
      styleName: "Condensed Regular",
      postscriptName: "VarTwo-CondensedRegular",
      versionMajor: 1,
      versionMinor: 0,
      metrics: mMetrics(800),
      axes: [
        { tag: "wght", name: "Weight", min: 400, default: 400, max: 700 },
        { tag: "wdth", name: "Width", min: 75, default: 75, max: 125 }
      ],
      masters: [
        { id: "m00", name: "CondReg", location: { wght: 400, wdth: 75 }, metrics: mMetrics(800) },
        { id: "m10", name: "CondBold", location: { wght: 700, wdth: 75 }, metrics: mMetrics(820) },
        { id: "m01", name: "ExpReg", location: { wght: 400, wdth: 125 }, metrics: mMetrics(800) },
        { id: "m11", name: "ExpBold", location: { wght: 700, wdth: 125 }, metrics: mMetrics(840) }
      ],
      activeMasterId: "m00",
      glyphs: {
        H: makeGlyph("H", 0x48, 400, [rectCCW(40, 0, 360, 700)], {
          anchors: [{ name: "top", x: 200, y: 700 }],
          layers: {
            m10: {
              advanceWidth: 500,
              contours: [rectCCW(40, 0, 460, 700)],
              anchors: [{ name: "top", x: 250, y: 700 }]
            },
            m01: {
              advanceWidth: 600,
              contours: [rectCCW(60, 0, 540, 700)],
              anchors: [{ name: "top", x: 300, y: 700 }]
            },
            m11: {
              advanceWidth: 800,
              contours: [rectCCW(60, 0, 740, 700)],
              anchors: [{ name: "top", x: 400, y: 700 }]
            }
          }
        })
      },
      kerning: [],
      kerningClasses: { left: {}, right: {} },
      features: []
    };

    assert.equal(defaultMasterId(project), "m00");
    assert.ok(masterLayer(project, "H", "m11") !== null);
    assert.equal(checkCompatibility(project, "H").length, 0);

    const normMid = normalizeLocation({ wght: 550, wdth: 100 }, project.axes);
    assert.deepEqual(normMid, { wght: 0.5, wdth: 0.5 });

    // Center (0.5, 0.5): average of 400, 500, 600, 800 = 575
    const center = interpolateGlyph(project, "H", { wght: 550, wdth: 100 });
    assert.ok(center !== null);
    assert.equal(Math.round(center.advanceWidth), 575);
    // xMax average: (360 + 460 + 540 + 740) / 4 = 525
    assert.equal(Math.round(center.contours[0].nodes[1].x), 525);
    assert.equal(Math.round(center.anchors[0].x), 288);

    // Static instantiation
    const staticProj = instantiateProject(project, { wght: 550, wdth: 100 }, "Medium");
    assert.equal(staticProj.styleName, "Medium");
    assert.equal(staticProj.masters.length, 1);
    assert.equal(staticProj.axes.length, 0);
    assert.equal(staticProj.glyphs["H"].advanceWidth, 575);
    assert.equal(staticProj.glyphs["H"].layers, undefined);
  });
});

describe("interpolation follows the variable font", () => {
  /** A design space of `count` masters at random corners and midpoints, with one glyph whose width differs. */
  function randomSpace(random: () => number) {
    const axes = ["wght", "wdth", "opsz"].slice(0, 1 + Math.floor(random() * 3)).map((tag) => ({ tag, name: tag, min: 100, default: 400, max: 900 }));
    const places = [100, 400, 650, 900];
    const locations = new Map([[axes.map(() => 400).join(), axes.map(() => 400)]]);
    for (let i = 0; i < 6; i++) {
      const location = axes.map(() => places[Math.floor(random() * places.length)]);
      locations.set(location.join(), location);
    }
    const project = makeBaseProject({});
    const { metrics } = project;
    const masters = [...locations.values()].map((location, i) => ({
      id: `m${i}`,
      name: `Master ${i}`,
      location: Object.fromEntries(axes.map(({ tag }, k) => [tag, location[k]])),
      metrics,
    }));
    const layer = () => ({ advanceWidth: Math.round(random() * 1000), contours: [], anchors: [], components: [] });
    const layers = Object.fromEntries(masters.slice(1).map(({ id }) => [id, layer()]));
    const glyphs = { x: { ...makeGlyph("x", 0x78, 0, []), ...layer(), layers } };
    return { ...project, axes, masters, activeMasterId: "m0", glyphs };
  }

  it("gives the widths that fontTools computes from the compiled font", needsFontTools, async () => {
    const random = randomNumbers(11);
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "ductus-model-"));
    const cases = Array.from({ length: 25 }, (_, i) => {
      const project = randomSpace(random);
      const file = path.join(directory, `${i}.ttf`);
      const places = Array.from({ length: 6 }, () => Object.fromEntries(project.axes.map(({ tag }) => [tag, 100 + Math.round(random() * 800)])));
      const masters = project.masters.length;
      return { project, file, masters, locations: [...places, ...project.masters.map(({ location }) => location)] };
    });
    for (const { project, file } of cases) {
      if (project.masters.length > 1) await fs.writeFile(file, compileVariableFont(project).bytes);
    }
    const script = `
import json, sys
from fontTools.ttLib import TTFont
out = []
for file, locations in json.loads(sys.stdin.read()):
    font = TTFont(file)
    widths = [font.getGlyphSet(location=location)["x"].width for location in locations]
    out.append(widths)
print(json.dumps(out))`;
    const varied = cases.filter(({ masters }) => masters > 1);
    const expected = python<number[][]>(script, varied.map(({ file, locations }) => [file, locations]));
    varied.forEach(({ project, masters, locations }, i) => {
      locations.forEach((location, k) => {
        const { advanceWidth } = interpolateGlyph(project, "x", location)!;
        // Every delta of the font is rounded to a whole unit.
        assert.ok(Math.abs(advanceWidth - expected[i][k]) <= masters / 2 + 1, `${JSON.stringify(location)}: ${advanceWidth}, font ${expected[i][k]}`);
      });
    });
    assert.ok(varied.length > 20);
    await fs.rm(directory, { recursive: true, force: true });
  });

  it("copes with masters that share a location or miss the default", () => {
    const project = randomSpace(randomNumbers(3));
    const [regular] = project.masters;
    const twin = { ...regular, id: "twin" };
    const width = project.glyphs["x"].advanceWidth;
    assert.equal(interpolateGlyph({ ...project, masters: [regular, twin] }, "x", regular.location)?.advanceWidth, width);
    const away = { ...regular, location: Object.fromEntries(project.axes.map(({ tag }) => [tag, 900])) };
    assert.equal(interpolateGlyph({ ...project, masters: [away, { ...twin, location: { wght: 100 } }] }, "x", regular.location)?.advanceWidth, width);
  });
});
