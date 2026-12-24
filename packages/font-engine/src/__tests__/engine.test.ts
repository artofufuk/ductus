import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { promisify } from "node:util";
import type { FontProject, GlyphContour, GlyphData, GlyphNode } from "@ductus/shared";
import {
  addExtremes,
  applyMetricsKeys,
  auditGlyph,
  auditProject,
  buildAllComposites,
  buildComposite,
  checkCompatibility,
  classOfGlyph,
  codepointForGlyphName,
  contourArea,
  contoursBounds,
  contoursToIllustratorDrawing,
  correctDirection,
  decomposeGlyph,
  defaultMasterId,
  deleteNode,
  DIACRITIC_RECIPES,
  flattenKerning,
  generateFeatures,
  getKerningValue,
  getSidebearings,
  glyphBounds,
  glyphNameForCodepoint,
  illustratorDrawingToContours,
  instantiateProject,
  interpolateGlyph,
  isLeftClass,
  isRightClass,
  masterLayer,
  normalizeLocation,
  parseDesignspace,
  parseUfo,
  reverseContour,
  roundContours,
  serializeUfoSources,
  setAdvanceWidth,
  setGlyphClass,
  setKerningPair,
  setSidebearings,
  setStartNode,
  splitSegment,
  transformContours
} from "../index.js";
import {
  compileAllFormats,
  compileStaticFont,
  compileVariableFont,
  readDesignspace,
  readUfoDirectory,
  writeUfoSources
} from "../node/index.js";

const execFileAsync = promisify(execFile);

function hasPythonFontTools(): boolean {
  try {
    execFileSync("python3", ["-c", "import fontTools"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}
/** Tests that validate output with python3 + fontTools skip when it is not installed. */
const needsFontTools = hasPythonFontTools() ? {} : { skip: "python3 with fontTools is not installed" };

function lineNode(x: number, y: number): GlyphNode {
  return { x, y, inX: x, inY: y, outX: x, outY: y, degree: 1 };
}

/** Creates a closed CCW rectangle [x0, x1] x [y0, y1] (PostScript outer direction). */
function rectCCW(x0: number, y0: number, x1: number, y1: number): GlyphContour {
  return {
    closed: true,
    nodes: [lineNode(x0, y0), lineNode(x1, y0), lineNode(x1, y1), lineNode(x0, y1)]
  };
}

/** Creates a closed CW rectangle [x0, x1] x [y0, y1] (PostScript counter direction). */
function rectCW(x0: number, y0: number, x1: number, y1: number): GlyphContour {
  return {
    closed: true,
    nodes: [lineNode(x0, y0), lineNode(x0, y1), lineNode(x1, y1), lineNode(x1, y0)]
  };
}

function makeGlyph(
  name: string,
  unicode: number | null,
  advanceWidth: number,
  contours: GlyphContour[],
  extra?: Partial<GlyphData>
): GlyphData {
  return {
    name,
    unicode,
    ...(unicode !== null ? { character: String.fromCodePoint(unicode) } : {}),
    status: "draft",
    advanceWidth,
    contours,
    anchors: [],
    components: [],
    ...extra
  };
}

function makeBaseProject(glyphs: Record<string, GlyphData>): FontProject {
  const metrics = {
    unitsPerEm: 1000,
    ascender: 800,
    descender: -200,
    capHeight: 700,
    xHeight: 500,
    baseline: 0,
    italicAngle: 0,
    lineGap: 0
  };
  return {
    schemaVersion: "1.0",
    id: "ductus-test",
    familyName: "Ductus Test",
    styleName: "Regular",
    postscriptName: "DuctusTest-Regular",
    versionMajor: 1,
    versionMinor: 0,
    metrics,
    axes: [{ tag: "wght", name: "Weight", min: 400, default: 400, max: 700 }],
    masters: [{ id: "regular", name: "Regular", location: { wght: 400 }, metrics }],
    activeMasterId: "regular",
    glyphs,
    kerning: [],
    kerningClasses: { left: {}, right: {} },
    features: []
  };
}

describe("outline geometry", () => {
  it("computes signed area and corrects nested PostScript winding direction", () => {
    const outerWrong = rectCW(0, 0, 500, 700); // CW, should become CCW
    const holeWrong = rectCCW(100, 100, 400, 600); // CCW, should become CW
    const islandWrong = rectCW(200, 200, 300, 500); // CW, should become CCW

    assert.ok(contourArea(outerWrong) < 0);
    assert.ok(contourArea(holeWrong) > 0);
    assert.ok(contourArea(islandWrong) < 0);

    const fixed = correctDirection([outerWrong, holeWrong, islandWrong]);
    assert.ok(contourArea(fixed[0]) > 0, "outer contour must be CCW");
    assert.ok(contourArea(fixed[1]) < 0, "counter must be CW");
    assert.ok(contourArea(fixed[2]) > 0, "island inside counter must be CCW");
    assert.equal(Math.round(contourArea(fixed[0])), 350000);
  });

  it("reverses contours cleanly and preserves exact area magnitude", () => {
    const cubicCircle: GlyphContour = {
      closed: true,
      nodes: [
        { x: 0, y: 100, inX: 0, inY: 45, outX: 0, outY: 155, degree: 3, smooth: true },
        { x: 100, y: 200, inX: 45, inY: 200, outX: 155, outY: 200, degree: 3, smooth: true },
        { x: 200, y: 100, inX: 200, inY: 155, outX: 200, outY: 45, degree: 3, smooth: true },
        { x: 100, y: 0, inX: 155, inY: 0, outX: 45, outY: 0, degree: 3, smooth: true }
      ]
    };
    const a1 = contourArea(cubicCircle);
    const rev = reverseContour(cubicCircle);
    const a2 = contourArea(rev);
    assert.ok(Math.abs(a1 + a2) < 1e-6);
  });

  it("computes exact cubic curve bounds and splits at interior extrema", () => {
    // Diagonal cubic bulging above y=100 and right of x=100
    const arch: GlyphContour = {
      closed: true,
      nodes: [
        { x: 0, y: 0, inX: 0, inY: 0, outX: 0, outY: 200, degree: 3 },
        { x: 100, y: 100, inX: 200, inY: 100, outX: 100, outY: 100, degree: 1 },
        { x: 100, y: 0, inX: 100, inY: 0, outX: 100, outY: 0, degree: 1 }
      ]
    };
    const boundsBefore = contoursBounds([arch]);
    assert.ok(boundsBefore !== null);
    assert.ok(boundsBefore.yMax > 120, `expected yMax > 120, got ${boundsBefore.yMax}`);
    assert.ok(boundsBefore.xMax > 120, `expected xMax > 120, got ${boundsBefore.xMax}`);

    const withExtrema = addExtremes([arch]);
    assert.ok(withExtrema[0].nodes.length > arch.nodes.length, "should insert extremum nodes");
    const boundsAfter = contoursBounds(withExtrema);
    assert.ok(boundsAfter !== null);
    assert.ok(Math.abs(boundsAfter.xMax - boundsBefore.xMax) < 1e-4);
    assert.ok(Math.abs(boundsAfter.yMax - boundsBefore.yMax) < 1e-4);

    // Verify auditGlyph reports MISSING_EXTREMA before, and none after
    const diagBefore = auditGlyph(makeGlyph("arch", null, 200, [arch]));
    assert.ok(diagBefore.some((d) => d.code === "MISSING_EXTREMA"));
    const diagAfter = auditGlyph(makeGlyph("arch", null, 200, withExtrema));
    assert.equal(
      diagAfter.filter((d) => d.code === "MISSING_EXTREMA").length,
      0
    );
  });

  it("supports splitSegment, deleteNode, setStartNode, roundContours, transformContours", () => {
    const r = rectCCW(0, 0, 100, 200);
    const split = splitSegment(r, 0, 0.5);
    assert.equal(split.nodes.length, 5);
    assert.equal(split.nodes[1].x, 50);
    assert.equal(split.nodes[1].y, 0);

    const deleted = deleteNode(split, 1);
    assert.equal(deleted.nodes.length, 4);

    const rotated = setStartNode(r, 2);
    assert.equal(rotated.nodes[0].x, 100);
    assert.equal(rotated.nodes[0].y, 200);

    const scaled = transformContours([r], [1.5, 0, 0, 1.5, 10.4, 20.6]);
    const rounded = roundContours(scaled);
    assert.equal(rounded[0].nodes[0].x, 10);
    assert.equal(rounded[0].nodes[0].y, 21);
  });
});

describe("convert and glyph names", () => {
  it("round-trips IllustratorDrawing <-> GlyphContour in PostScript direction", () => {
    const r = rectCCW(50, 0, 450, 700);
    const drawing = contoursToIllustratorDrawing([r], { origin: [100, 200], unitsPerPoint: 10 });
    const back = illustratorDrawingToContours(drawing, true);
    assert.equal(back.length, 1);
    assert.ok(contourArea(back[0]) > 0);
    const b = contoursBounds(back);
    assert.deepEqual(b, { xMin: 50, yMin: 0, xMax: 450, yMax: 700 });
  });

  it("maps AGL, Turkish, BMP uniXXXX, and astral uXXXXX glyph names", () => {
    assert.equal(glyphNameForCodepoint(0x0041), "A");
    assert.equal(glyphNameForCodepoint(0x011e), "Gbreve");
    assert.equal(glyphNameForCodepoint(0x0130), "Idotaccent");
    assert.equal(glyphNameForCodepoint(0x0131), "dotlessi");
    assert.equal(glyphNameForCodepoint(0x015e), "Scedilla");
    assert.equal(glyphNameForCodepoint(0x1f600), "u1F600");
    assert.equal(codepointForGlyphName("Gbreve"), 0x011e);
    assert.equal(codepointForGlyphName("uni0259"), 0x0259);
    assert.equal(codepointForGlyphName("u1F600"), 0x1f600);
  });
});

describe("metrics and metrics keys", () => {
  it("computes and updates sidebearings, resolves metric keys in dependency order, and detects cycles", () => {
    const project = makeBaseProject({
      H: makeGlyph("H", 0x48, 600, [rectCCW(50, 0, 550, 700)]), // lsb=50, rsb=50
      O: makeGlyph("O", 0x4f, 680, [rectCCW(40, 0, 640, 700)]), // lsb=40, rsb=40
      I: makeGlyph("I", 0x49, 300, [rectCCW(10, 0, 110, 700)], {
        leftMetricsKey: "=H+10", // 60
        rightMetricsKey: "=|H" // 50 (opposite side of H)
      }),
      J: makeGlyph("J", 0x4a, 300, [rectCCW(0, 0, 100, 700)], {
        leftMetricsKey: "=I", // depends on I -> should get 60
        rightMetricsKey: "=O*0.95" // round(38) = 38
      }),
      K: makeGlyph("K", 0x4b, 300, [rectCCW(0, 0, 100, 700)], {
        leftMetricsKey: "=O-5" // 35
      }),
      X: makeGlyph("X", 0x58, 300, [rectCCW(0, 0, 100, 700)], {
        leftMetricsKey: "=Y"
      }),
      Y: makeGlyph("Y", 0x59, 300, [rectCCW(0, 0, 100, 700)], {
        leftMetricsKey: "=X"
      })
    });

    assert.deepEqual(getSidebearings(project, "H"), { lsb: 50, rsb: 50, advanceWidth: 600 });
    assert.deepEqual(glyphBounds(project, "H"), { xMin: 50, yMin: 0, xMax: 550, yMax: 700 });

    const shifted = setSidebearings(project, "H", { lsb: 70, rsb: 80 });
    assert.deepEqual(getSidebearings(shifted, "H"), { lsb: 70, rsb: 80, advanceWidth: 650 });

    const widened = setAdvanceWidth(shifted, "H", 700);
    assert.equal(getSidebearings(widened, "H").advanceWidth, 700);

    const { project: updated, changed, errors } = applyMetricsKeys(project);
    assert.deepEqual(getSidebearings(updated, "I"), { lsb: 60, rsb: 50, advanceWidth: 210 });
    assert.deepEqual(getSidebearings(updated, "J"), { lsb: 60, rsb: 38, advanceWidth: 198 });
    assert.equal(getSidebearings(updated, "K").lsb, 35);
    assert.ok(changed.includes("I"));
    assert.ok(changed.includes("J"));
    assert.ok(changed.includes("K"));
    assert.ok(
      errors.some((e) => e.glyph === "X" && /cyclic/i.test(e.message)),
      "expected cycle error for X"
    );
    assert.ok(
      errors.some((e) => e.glyph === "Y" && /cyclic/i.test(e.message)),
      "expected cycle error for Y"
    );
  });
});

describe("kerning priority and flattening", () => {
  it("resolves glyph-glyph > glyph-class > class-glyph > class-class", () => {
    let project = makeBaseProject({
      A: makeGlyph("A", 0x41, 600, [rectCCW(50, 0, 550, 700)]),
      Aacute: makeGlyph("Aacute", 0xc1, 600, [rectCCW(50, 0, 550, 700)]),
      V: makeGlyph("V", 0x56, 600, [rectCCW(50, 0, 550, 700)]),
      W: makeGlyph("W", 0x57, 700, [rectCCW(50, 0, 650, 700)])
    });

    assert.equal(isLeftClass("@MMK_L_A"), true);
    assert.equal(isLeftClass("public.kern1.A"), true);
    assert.equal(isRightClass("@MMK_R_V"), true);
    assert.equal(isRightClass("public.kern2.V"), true);

    project = setGlyphClass(project, "left", "@MMK_L_A", ["A", "Aacute"]);
    project = setGlyphClass(project, "right", "@MMK_R_V", ["V", "W"]);
    assert.equal(classOfGlyph(project, "left", "A"), "@MMK_L_A");

    project = setKerningPair(project, "@MMK_L_A", "@MMK_R_V", -50);
    project = setKerningPair(project, "@MMK_L_A", "W", -40);
    project = setKerningPair(project, "Aacute", "@MMK_R_V", -30);
    project = setKerningPair(project, "A", "V", -80);

    assert.deepEqual(getKerningValue(project, "A", "V"), { value: -80, source: "glyph-glyph" });
    assert.deepEqual(getKerningValue(project, "Aacute", "V"), { value: -30, source: "glyph-class" });
    assert.deepEqual(getKerningValue(project, "Aacute", "W"), { value: -30, source: "glyph-class" });
    assert.deepEqual(getKerningValue(project, "A", "W"), { value: -40, source: "class-glyph" });

    // Remove A+V exception -> falls back to class-class (-50)
    const removed = setKerningPair(project, "A", "V", 0);
    assert.deepEqual(getKerningValue(removed, "A", "V"), { value: -50, source: "class-class" });

    const flat = flattenKerning(project);
    const av = flat.find((p) => p.left === "A" && p.right === "V");
    const aw = flat.find((p) => p.left === "A" && p.right === "W");
    assert.equal(av?.value, -80);
    assert.equal(aw?.value, -40);
  });
});

describe("composites and Turkish diacritics", () => {
  it("builds composites via anchors and geometric fallback, including Turkish glyphs", () => {
    const project = makeBaseProject({
      G: makeGlyph("G", 0x47, 650, [rectCCW(50, 0, 600, 700)], {
        anchors: [{ name: "top", x: 325, y: 720 }]
      }),
      I: makeGlyph("I", 0x49, 280, [rectCCW(60, 0, 220, 700)]), // no anchor -> geometric fallback
      S: makeGlyph("S", 0x53, 550, [rectCCW(50, 0, 500, 700)], {
        anchors: [{ name: "bottom", x: 275, y: 0 }]
      }),
      brevecomb: makeGlyph("brevecomb", 0x0306, 0, [rectCCW(0, 750, 200, 820)], {
        anchors: [{ name: "_top", x: 100, y: 740 }]
      }),
      dotaccentcomb: makeGlyph("dotaccentcomb", 0x0307, 0, [rectCCW(0, 750, 80, 830)]),
      cedillacomb: makeGlyph("cedillacomb", 0x0327, 0, [rectCCW(0, -150, 120, 0)], {
        anchors: [{ name: "_bottom", x: 60, y: 0 }]
      })
    });

    const gbreveRecipe = DIACRITIC_RECIPES.find((r) => r.name === "Gbreve");
    assert.ok(gbreveRecipe, "DIACRITIC_RECIPES must include Gbreve");
    assert.ok(DIACRITIC_RECIPES.some((r) => r.name === "Idotaccent"));
    assert.ok(DIACRITIC_RECIPES.some((r) => r.name === "Scedilla"));

    const gbreve = buildComposite(project, gbreveRecipe);
    assert.ok(gbreve !== null);
    assert.equal(gbreve.components.length, 2);
    // anchor: base(325, 720) - mark(100, 740) = (225, -20)
    assert.deepEqual(gbreve.components[1], {
      baseGlyph: "brevecomb",
      xOffset: 225,
      yOffset: -20
    });

    const { project: withComps, built } = buildAllComposites(project);
    assert.ok(built.includes("Gbreve"));
    assert.ok(built.includes("Idotaccent"));
    assert.ok(built.includes("Scedilla"));

    const decomposed = decomposeGlyph(withComps, "Gbreve");
    assert.equal(decomposed.length, 2);
  });
});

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

describe("audit diagnostics", () => {
  it("reports open contours, wrong winding, off-grid, zero-length, negative advance, missing base", () => {
    const badGlyph = makeGlyph(
      "bad",
      null,
      -10,
      [
        rectCW(0.5, 0, 100, 100), // wrong winding + off-grid
        { closed: false, nodes: [lineNode(0, 0), lineNode(0, 0)] } // open + zero-length
      ],
      { components: [{ baseGlyph: "missingBase", xOffset: 0, yOffset: 0 }] }
    );
    const project = makeBaseProject({ bad: badGlyph });
    const diags = auditProject(project);
    const codes = new Set(diags.map((d) => d.code));
    assert.ok(codes.has("NEGATIVE_ADVANCE"));
    assert.ok(codes.has("WRONG_WINDING"));
    assert.ok(codes.has("OPEN_CONTOUR"));
    assert.ok(codes.has("ZERO_LENGTH_SEGMENT"));
    assert.ok(codes.has("OFF_GRID"));
    assert.ok(codes.has("MISSING_COMPONENT_BASE"));
  });
});

describe("generateFeatures single substitutions", () => {
  it("substitutes a glyph at most once per lookup and prefers an explicit .c2sc glyph", () => {
    const box = [rectCCW(50, 0, 450, 700)];
    const project = makeBaseProject({
      ".notdef": makeGlyph(".notdef", null, 500, box),
      A: makeGlyph("A", 0x41, 600, box),
      B: makeGlyph("B", 0x42, 600, box),
      a: makeGlyph("a", 0x61, 500, box),
      b: makeGlyph("b", 0x62, 500, box),
      "a.sc": makeGlyph("a.sc", null, 500, box),
      "a.smcp": makeGlyph("a.smcp", null, 500, box),
      "b.sc": makeGlyph("b.sc", null, 500, box),
      "A.c2sc": makeGlyph("A.c2sc", null, 500, box)
    });
    const fea = generateFeatures(project);

    const c2sc = /feature c2sc \{([\s\S]*?)\} c2sc;/.exec(fea);
    assert.ok(c2sc, fea);
    assert.match(c2sc[1], /sub A by A\.c2sc;/);
    assert.doesNotMatch(c2sc[1], /sub A by a\./);
    assert.match(c2sc[1], /sub B by b\.sc;/);

    // Within one feature and one script or language section, no glyph is the
    // input of two single substitutions (feaLib rejects such a file).
    for (const block of fea.matchAll(/feature (\w+) \{([\s\S]*?)\} \1;/g)) {
      let seen = new Set<string>();
      for (const raw of block[2].split("\n")) {
        const line = raw.trim();
        if (/^(script|language) /.test(line)) seen = new Set<string>();
        const m = /^sub (\S+) by \S+;$/.exec(line);
        if (!m) continue;
        assert.ok(!seen.has(m[1]), `${block[1]}: ${m[1]} substituted twice`);
        seen.add(m[1]);
      }
    }
  });
});

describe("OpenType FEA generation + fontTools.feaLib validation", () => {
  it("generates complete FEA that compiles cleanly with fontTools.feaLib", needsFontTools, async () => {
    const project = makeBaseProject({
      ".notdef": makeGlyph(".notdef", null, 500, [rectCCW(50, 0, 450, 700)]),
      space: makeGlyph("space", 0x20, 250, []),
      A: makeGlyph("A", 0x41, 600, [rectCCW(50, 0, 550, 700)], {
        anchors: [{ name: "top", x: 300, y: 720 }]
      }),
      V: makeGlyph("V", 0x56, 600, [rectCCW(50, 0, 550, 700)]),
      f: makeGlyph("f", 0x66, 350, [rectCCW(40, 0, 310, 700)]),
      i: makeGlyph("i", 0x69, 250, [rectCCW(60, 0, 190, 500)]),
      "i.loclTRK": makeGlyph("i.loclTRK", null, 250, [rectCCW(60, 0, 190, 500)]),
      fi: makeGlyph("fi", 0xfb01, 550, [rectCCW(40, 0, 510, 700)]),
      a: makeGlyph("a", 0x61, 500, [rectCCW(40, 0, 460, 500)]),
      "a.smcp": makeGlyph("a.smcp", null, 520, [rectCCW(40, 0, 480, 540)]),
      "a.ss01": makeGlyph("a.ss01", null, 500, [rectCCW(40, 0, 460, 500)]),
      zero: makeGlyph("zero", 0x30, 550, [rectCCW(50, 0, 500, 700)]),
      "zero.zero": makeGlyph("zero.zero", null, 550, [rectCCW(50, 0, 500, 700)]),
      acutecomb: makeGlyph("acutecomb", 0x0301, 0, [rectCCW(0, 740, 120, 840)], {
        anchors: [{ name: "_top", x: 60, y: 720 }]
      })
    });

    project.kerningClasses = {
      left: { "@MMK_L_A": ["A"] },
      right: { "@MMK_R_V": ["V"] }
    };
    project.kerning = [
      { left: "@MMK_L_A", right: "@MMK_R_V", value: -60 },
      { left: "A", right: "V", value: -75 }
    ];
    project.features = [
      {
        tag: "salt",
        title: "Stylistic Alternates",
        enabled: true,
        autoGenerate: false,
        code: "sub a by a.ss01;"
      }
    ];

    const fea = generateFeatures(project);
    assert.ok(fea.includes("languagesystem latn TRK;"));
    assert.ok(fea.includes("feature locl {"));
    assert.ok(fea.includes("feature liga {"));
    assert.ok(fea.includes("feature smcp {"));
    assert.ok(fea.includes("feature ss01 {"));
    assert.ok(fea.includes("feature zero {"));
    assert.ok(fea.includes("feature mark {"));
    assert.ok(fea.includes("feature kern {"));
    assert.ok(fea.includes("feature salt {"));

    const glyphNames = Object.keys(project.glyphs);
    const pyCheck = `
import sys, json
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.feaLib.builder import addOpenTypeFeaturesFromString

glyphs = json.loads(sys.argv[1])
fea_text = sys.argv[2]
fb = FontBuilder(1000, isTTF=True)
fb.setupGlyphOrder(glyphs)
fb.setupCharacterMap({})
fb.setupGlyf({g: TTGlyphPen(None).glyph() for g in glyphs})
fb.setupHorizontalMetrics({g: (500, 0) for g in glyphs})
fb.setupHorizontalHeader(ascent=800, descent=-200)
fb.setupNameTable({"familyName": "T", "styleName": "R"})
fb.setupOS2()
fb.setupPost()
fb.setupMaxp()
addOpenTypeFeaturesFromString(fb.font, fea_text)
assert "GSUB" in fb.font
assert "GPOS" in fb.font
print("FEA_OK")
`;
    const { stdout } = await execFileAsync("python3", [
      "-c",
      pyCheck,
      JSON.stringify(glyphNames),
      fea
    ]);
    assert.ok(stdout.includes("FEA_OK"));
  });
});

describe("compileAllFormats with the built-in compiler", () => {
  it("reports why masters cannot be merged instead of handing the variable font to another compiler", async () => {
    const box = [rectCCW(50, 0, 450, 700)];
    const project = makeBaseProject({ ".notdef": makeGlyph(".notdef", null, 500, box), a: makeGlyph("a", 0x61, 500, box) });
    project.axes = [];
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "ductus-novf-"));
    try {
      const [r] = await compileAllFormats(project, dir, ["variable-ttf"]);
      assert.equal(r.ok, false);
      assert.equal(r.compiler, "ductus");
      assert.match(r.error ?? "", /no design axes/);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it("writes TTF, OTF and WOFF2 without Python and reports feature statements it skipped", async () => {
    const box = [rectCCW(50, 0, 450, 700)];
    const project = makeBaseProject({
      ".notdef": makeGlyph(".notdef", null, 500, box),
      a: makeGlyph("a", 0x61, 500, box),
      b: makeGlyph("b", 0x62, 500, box),
      "a.alt": makeGlyph("a.alt", null, 500, box)
    });
    project.features = [
      { tag: "calt", title: "Contextual", enabled: true, autoGenerate: false, code: "sub a' b by a.alt;\nsub b' a from [a.alt];" }
    ];
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "ductus-builtin-"));
    try {
      // External compilers are off unless the caller opts in.
      const results = await compileAllFormats(project, dir, ["ttf", "otf", "woff2"]);
      const magic: Record<string, number> = { ttf: 0x00010000, otf: 0x4f54544f, woff2: 0x774f4632 };
      for (const fmt of ["ttf", "otf", "woff2"]) {
        const r = results.find((x) => x.format === fmt);
        assert.ok(r?.ok, `${fmt}: ${r?.error ?? ""}`);
        assert.equal(r.compiler, "ductus");
        assert.ok(
          (r.warnings ?? []).some((w) => /skipped feature statements: .*sub b' a from \[a\.alt\]/.test(w) && !/sub a' b/.test(w)),
          `${fmt} warnings: ${JSON.stringify(r.warnings)}`
        );
        const bytes = await fs.readFile(r.outputPath);
        assert.equal(bytes.readUInt32BE(0), magic[fmt], fmt);
      }
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it("exports a subset in every compiled format and reports what it left out", async () => {
    const box = [rectCCW(50, 0, 450, 700)];
    const project = makeBaseProject({
      ".notdef": makeGlyph(".notdef", null, 500, box),
      f: makeGlyph("f", 0x66, 500, box),
      i: makeGlyph("i", 0x69, 500, box),
      l: makeGlyph("l", 0x6c, 500, box),
      f_i: makeGlyph("f_i", null, 500, box),
      f_l: makeGlyph("f_l", null, 500, box)
    });
    project.kerning = [{ left: "f", right: "l", value: -20 }];
    const subset = { codepoints: [0x66, 0x69, 0x4e2d] };
    const ttf = compileStaticFont(project, "ttf", { subset });
    assert.deepEqual(ttf.report.subset?.glyphs, [".notdef", "space", "f", "i", "f_i"]);
    assert.deepEqual(ttf.report.subset?.unmappedCodepoints, [0x4e2d]);
    assert.equal(ttf.report.kerningPairs, 0);
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "ductus-subset-"));
    try {
      const results = await compileAllFormats(project, dir, ["ttf", "otf", "woff2"], { subset, externalForUnsupportedFeatures: true });
      for (const r of results) {
        assert.ok(r.ok, `${r.format}: ${r.error ?? ""}`);
        assert.equal(r.compiler, "ductus");
        assert.ok((r.warnings ?? []).some((w) => w.includes("U+4E2D")), `${r.format} warnings`);
      }
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});

describe("compileStaticFont", () => {
  const gposLookupTypes = (font: Uint8Array): number[] => {
    const view = new DataView(font.buffer, font.byteOffset, font.byteLength);
    for (let i = 0; i < view.getUint16(4); i++) {
      const rec = 12 + i * 16;
      if (view.getUint32(rec) !== 0x47504f53) continue; // 'GPOS'
      const gpos = view.getUint32(rec + 8);
      const list = gpos + view.getUint16(gpos + 8);
      return Array.from({ length: view.getUint16(list) }, (_, k) => view.getUint16(list + view.getUint16(list + 2 + k * 2)));
    }
    return [];
  };

  it("follows the kern, mark and mkmk switches and compiles hand-written positioning", () => {
    const box = [rectCCW(50, 0, 450, 700)];
    const project = makeBaseProject({
      ".notdef": makeGlyph(".notdef", null, 500, box),
      A: makeGlyph("A", 0x41, 600, box, { anchors: [{ name: "top", x: 300, y: 720 }] }),
      V: makeGlyph("V", 0x56, 600, box),
      acutecomb: makeGlyph("acutecomb", 0x301, 0, box, {
        anchors: [
          { name: "_top", x: 0, y: 700 },
          { name: "top", x: 0, y: 900 }
        ]
      })
    });
    project.kerning = [{ left: "A", right: "V", value: -50 }];
    assert.deepEqual(gposLookupTypes(compileStaticFont(project, "ttf").bytes), [2, 4, 6]);

    const feature = (tag: string, enabled: boolean, code = "") => ({ tag, title: tag, enabled, autoGenerate: true, code });
    project.features = [feature("kern", false), feature("mkmk", false)];
    assert.deepEqual(gposLookupTypes(compileStaticFont(project, "otf").bytes), [4]);

    // A hand-written kern replaces the kerning data: mark, mkmk, then its pair lookup.
    project.features = [{ tag: "kern", title: "kern", enabled: true, autoGenerate: false, code: "pos A V -80;" }];
    for (const format of ["ttf", "otf"] as const) {
      const { bytes, report } = compileStaticFont(project, format);
      assert.deepEqual(report.unsupportedFeatures, []);
      assert.equal(report.positioningLookups, 1);
      assert.deepEqual(gposLookupTypes(bytes), [4, 6, 2]);
    }

    // Positioning the compiler cannot build is still reported.
    project.features = [{ tag: "dist", title: "dist", enabled: true, autoGenerate: false, code: "pos A' V 10;" }];
    assert.deepEqual(
      compileStaticFont(project, "ttf").report.unsupportedFeatures.map((u) => u.replace(/^line \d+: /, "")),
      ["pos A' V 10;"]
    );
  });
});

describe("UFO v3 + Designspace 5.0 round-trip & compileAllFormats", () => {
  it("round-trips multi-master UFO/Designspace and builds valid TTF, OTF, WOFF2, and Variable TTF", needsFontTools, async () => {
    const mReg = {
      unitsPerEm: 1000,
      ascender: 800,
      descender: -200,
      capHeight: 700,
      xHeight: 500,
      baseline: 0,
      italicAngle: 0,
      lineGap: 0
    };
    const mBold = { ...mReg, ascender: 820 };

    const project: FontProject = {
      schemaVersion: "1.0",
      id: "ductus-vf",
      familyName: "DuctusVF",
      styleName: "Regular",
      postscriptName: "DuctusVF-Regular",
      versionMajor: 1,
      versionMinor: 2,
      metrics: mReg,
      axes: [{ tag: "wght", name: "Weight", min: 400, default: 400, max: 700 }],
      masters: [
        { id: "regular", name: "Regular", location: { wght: 400 }, metrics: mReg },
        { id: "bold", name: "Bold", location: { wght: 700 }, metrics: mBold }
      ],
      activeMasterId: "regular",
      instances: [
        { name: "Regular", location: { wght: 400 } },
        { name: "Medium", location: { wght: 550 } },
        { name: "Bold", location: { wght: 700 } }
      ],
      glyphs: {
        ".notdef": makeGlyph(".notdef", null, 500, [rectCCW(50, 0, 450, 700)], {
          layers: {
            bold: {
              advanceWidth: 540,
              contours: [rectCCW(40, 0, 500, 700)],
              anchors: []
            }
          }
        }),
        space: makeGlyph("space", 0x20, 260, [], {
          layers: { bold: { advanceWidth: 280, contours: [], anchors: [] } }
        }),
        A: makeGlyph("A", 0x41, 600, [rectCCW(50, 0, 550, 700)], {
          anchors: [{ name: "top", x: 300, y: 720 }],
          leftMetricsKey: "=50",
          layers: {
            bold: {
              advanceWidth: 660,
              contours: [rectCCW(40, 0, 620, 700)],
              anchors: [{ name: "top", x: 330, y: 720 }]
            }
          }
        }),
        V: makeGlyph("V", 0x56, 600, [rectCCW(50, 0, 550, 700)], {
          layers: {
            bold: {
              advanceWidth: 660,
              contours: [rectCCW(40, 0, 620, 700)],
              anchors: []
            }
          }
        }),
        O: makeGlyph(
          "O",
          0x4f,
          680,
          [
            {
              closed: true,
              nodes: [
                { x: 40, y: 350, inX: 40, inY: 160, outX: 40, outY: 540, degree: 3, smooth: true },
                { x: 340, y: 700, inX: 170, inY: 700, outX: 510, outY: 700, degree: 3, smooth: true },
                { x: 640, y: 350, inX: 640, inY: 540, outX: 640, outY: 160, degree: 3, smooth: true },
                { x: 340, y: 0, inX: 510, inY: 0, outX: 170, outY: 0, degree: 3, smooth: true }
              ]
            }
          ],
          {
            layers: {
              bold: {
                advanceWidth: 740,
                contours: [
                  {
                    closed: true,
                    nodes: [
                      { x: 30, y: 350, inX: 30, inY: 160, outX: 30, outY: 540, degree: 3, smooth: true },
                      { x: 370, y: 700, inX: 180, inY: 700, outX: 560, outY: 700, degree: 3, smooth: true },
                      { x: 710, y: 350, inX: 710, inY: 540, outX: 710, outY: 160, degree: 3, smooth: true },
                      { x: 370, y: 0, inX: 560, inY: 0, outX: 180, outY: 0, degree: 3, smooth: true }
                    ]
                  }
                ],
                anchors: []
              }
            }
          }
        )
      },
      kerning: [{ left: "A", right: "V", value: -50 }],
      kerningClasses: {
        left: { "@MMK_L_A": ["A"] },
        right: { "@MMK_R_V": ["V"] }
      },
      features: []
    };

    // 1. Pure in-memory UFO/Designspace round-trip
    const memMap = serializeUfoSources(project);
    const dsXml = memMap.get("DuctusVF.designspace");
    assert.ok(dsXml, "designspace XML should be present");

    const regFiles = new Map<string, string>();
    const boldFiles = new Map<string, string>();
    for (const [k, v] of memMap.entries()) {
      if (k.startsWith("DuctusVF-Regular.ufo/")) regFiles.set(k.slice("DuctusVF-Regular.ufo/".length), v);
      if (k.startsWith("DuctusVF-Bold.ufo/")) boldFiles.set(k.slice("DuctusVF-Bold.ufo/".length), v);
    }

    const singleParsed = parseUfo(regFiles);
    assert.equal(singleParsed.familyName, "DuctusVF");
    assert.equal(singleParsed.glyphs["A"].leftMetricsKey, "=50");
    assert.equal(singleParsed.glyphs["O"].contours[0].nodes[0].degree, 3);

    const dsParsed = parseDesignspace(
      dsXml,
      new Map([
        ["DuctusVF-Regular.ufo", regFiles],
        ["DuctusVF-Bold.ufo", boldFiles]
      ])
    );
    assert.equal(dsParsed.masters.length, 2);
    assert.equal(dsParsed.axes.length, 1);
    assert.equal(dsParsed.glyphs["A"].layers?.["bold"]?.advanceWidth, 660);

    // 2. Disk round-trip + fontTools validation + multi-format compilation
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "ductus-engine-test-"));
    try {
      const { designspacePath, ufoDirs } = await writeUfoSources(project, tmpDir);
      const diskUfo = await readUfoDirectory(ufoDirs[0]);
      assert.equal(diskUfo.familyName, "DuctusVF");
      const diskDs = await readDesignspace(designspacePath);
      assert.equal(diskDs.masters.length, 2);

      // Verify UFO & Designspace with fontTools.ufoLib and designspaceLib
      const pyVerifyUfo = `
import sys
from fontTools.ufoLib import UFOReader
from fontTools.designspaceLib import DesignSpaceDocument
ds = DesignSpaceDocument.fromfile(sys.argv[1])
assert len(ds.axes) == 1 and ds.axes[0].tag == "wght"
assert len(ds.sources) == 2
reader = UFOReader(sys.argv[2], validate=True)
gs = reader.getGlyphSet()
assert "A" in gs and "O" in gs
print("UFO_DS_OK")
`;
      const { stdout: ufoOut } = await execFileAsync("python3", [
        "-c",
        pyVerifyUfo,
        designspacePath,
        ufoDirs[0]
      ]);
      assert.ok(ufoOut.includes("UFO_DS_OK"));

      // Compile all 5 formats
      const outDir = path.join(tmpDir, "out");
      const results = await compileAllFormats(project, outDir, [
        "ufo",
        "ttf",
        "otf",
        "woff2",
        "variable-ttf",
        "variable-woff2"
      ]);

      for (const r of results) {
        assert.equal(r.ok, true, `format ${r.format} failed: ${r.error ?? ""}`);
      }
      // Every format comes from the built-in compiler, without Python.
      for (const fmt of ["ttf", "otf", "woff2", "variable-ttf", "variable-woff2"]) {
        const r = results.find((x) => x.format === fmt);
        assert.equal(r?.compiler, "ductus", `${fmt} should use the built-in compiler`);
        assert.deepEqual(r?.warnings ?? [], [], `${fmt} warnings`);
      }

      const byFmt = Object.fromEntries(results.map((r) => [r.format, r.outputPath]));

      // Verify all binary fonts with Python TTFont
      const pyVerifyFonts = `
import sys
from fontTools.ttLib import TTFont

ttf = TTFont(sys.argv[1])
assert "glyf" in ttf and "cmap" in ttf and "hmtx" in ttf and "GPOS" in ttf
assert ttf.getBestCmap()[0x41] == "A"

otf = TTFont(sys.argv[2])
assert "CFF " in otf and "cmap" in otf and "hmtx" in otf
assert otf.getBestCmap()[0x41] == "A"

woff2 = TTFont(sys.argv[3])
assert woff2.flavor == "woff2" and "glyf" in woff2
assert woff2.getGlyphOrder() == ttf.getGlyphOrder()
for tag in ttf.reader.keys():
    if tag not in ("glyf", "loca", "head"):
        assert woff2.reader[tag] == ttf.reader[tag], tag
# glyf is stored transformed: the rebuilt table may be laid out differently,
# but every outline is the same.
for name in ttf.getGlyphOrder():
    a, b = ttf["glyf"][name], woff2["glyf"][name]
    assert a.numberOfContours == b.numberOfContours, name
    if a.numberOfContours > 0:
        assert list(a.coordinates) == list(b.coordinates), name
        assert [f & 1 for f in a.flags] == [f & 1 for f in b.flags], name

# Every CFF charstring decodes, and its bounds agree with hmtx left side bearings.
from fontTools.pens.boundsPen import BoundsPen
otf_glyphs = otf.getGlyphSet()
for name in otf.getGlyphOrder():
    pen = BoundsPen(otf_glyphs)
    otf_glyphs[name].draw(pen)
    advance, lsb = otf["hmtx"][name]
    if pen.bounds:
        assert int(pen.bounds[0] // 1) == lsb, (name, pen.bounds, lsb)
assert otf.getGlyphOrder() == ttf.getGlyphOrder()

vf = TTFont(sys.argv[4])
assert "fvar" in vf and "gvar" in vf and "HVAR" in vf and "STAT" in vf
assert [a.axisTag for a in vf["fvar"].axes] == ["wght"]
assert len(vf["fvar"].instances) == 3
from fontTools.varLib.instancer import instantiateVariableFont
bold = instantiateVariableFont(TTFont(sys.argv[4]), {"wght": 700})
assert bold["hmtx"]["A"][0] == 660 and bold["hmtx"]["space"][0] == 280, (bold["hmtx"]["A"], bold["hmtx"]["space"])
assert vf["hmtx"]["A"][0] == 600

# The variable WOFF2 holds the same font: every table but the transformed glyf and loca is identical.
vw = TTFont(sys.argv[5])
assert vw.flavor == "woff2"
for tag in vf.reader.keys():
    if tag not in ("glyf", "loca", "head"):
        assert vw.reader[tag] == vf.reader[tag], tag
for name in vf.getGlyphOrder():
    a, b = vf["glyf"][name], vw["glyf"][name]
    assert a.numberOfContours == b.numberOfContours, name
    if a.numberOfContours > 0:
        assert list(a.coordinates) == list(b.coordinates), name
assert instantiateVariableFont(vw, {"wght": 700})["hmtx"]["A"][0] == 660
print("ALL_FONTS_OK")
`;
      const { stdout: fontsOut } = await execFileAsync("python3", [
        "-c",
        pyVerifyFonts,
        byFmt["ttf"],
        byFmt["otf"],
        byFmt["woff2"],
        byFmt["variable-ttf"],
        byFmt["variable-woff2"]
      ]);
      assert.ok(fontsOut.includes("ALL_FONTS_OK"));
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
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
    const metrics = { unitsPerEm: 1000, ascender: 800, descender: -200, capHeight: 700, xHeight: 500, baseline: 0, italicAngle: 0, lineGap: 0 };
    const masters = [...locations.values()].map((location, i) => ({
      id: `m${i}`,
      name: `Master ${i}`,
      location: Object.fromEntries(axes.map(({ tag }, k) => [tag, location[k]])),
      metrics,
    }));
    const layer = () => ({ advanceWidth: Math.round(random() * 1000), contours: [], anchors: [], components: [] });
    const layers = Object.fromEntries(masters.slice(1).map(({ id }) => [id, layer()]));
    const project: FontProject = {
      schemaVersion: "1.0",
      id: "space",
      familyName: "Space",
      styleName: "Regular",
      postscriptName: "Space-Regular",
      versionMajor: 1,
      versionMinor: 0,
      metrics,
      axes,
      masters,
      activeMasterId: "m0",
      glyphs: { x: { name: "x", unicode: 0x78, status: "draft", ...layer(), layers } },
      kerning: [],
      kerningClasses: { left: {}, right: {} },
      features: [],
    };
    return project;
  }

  it("gives the widths that fontTools computes from the compiled font", needsFontTools, async () => {
    let state = 11;
    const random = () => (state = (state * 48271) % 2147483647) / 2147483647;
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
    const input = JSON.stringify(varied.map(({ file, locations }) => [file, locations]));
    const expected: number[][] = JSON.parse(execFileSync("python3", ["-c", script], { input, encoding: "utf8" }));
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
    let state = 3;
    const project = randomSpace(() => (state = (state * 48271) % 2147483647) / 2147483647);
    const [regular] = project.masters;
    const twin = { ...regular, id: "twin" };
    const width = project.glyphs["x"].advanceWidth;
    assert.equal(interpolateGlyph({ ...project, masters: [regular, twin] }, "x", regular.location)?.advanceWidth, width);
    const away = { ...regular, location: Object.fromEntries(project.axes.map(({ tag }) => [tag, 900])) };
    assert.equal(interpolateGlyph({ ...project, masters: [away, { ...twin, location: { wght: 100 } }] }, "x", regular.location)?.advanceWidth, width);
  });
});

describe("pure bundle isolation", () => {
  it("dist/index.js and every module it loads contain zero node: imports", async () => {
    const pending = [path.resolve(import.meta.dirname, "../index.js")];
    const seen = new Set(pending);
    for (const file of pending) {
      const source = await fs.readFile(file, "utf8");
      for (const [, specifier] of source.matchAll(/(?:from|import)\s*\(?["']([^"']+)["']/g)) {
        assert.ok(!specifier.startsWith("node:"), `${file} must not import ${specifier}`);
        const imported = path.resolve(path.dirname(file), specifier);
        if (!specifier.startsWith(".") || seen.has(imported)) continue;
        seen.add(imported);
        pending.push(imported);
      }
    }
    assert.ok(seen.size > 20, `only ${seen.size} modules found`);
  });
});
