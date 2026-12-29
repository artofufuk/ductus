/** Masters, axes and styles of a family. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { compileTTF, compileVariableTTF, readFont, styleFlags, compileOTF } from "@ductus/compiler";
import type { FontProject, GlyphContour } from "@ductus/shared";
import {
  addAxis, addMaster, artboardMasterId, auditGlyph, auditProject, autoKerningClasses, buildAllComposites, changedMetrics, drawOutComponents, getKerningValue, getSidebearings, kernedPair, kernPair, moveComponent, postscriptNameOf, removeKerningClass, setKerningException, setKerningPair, setSidebearings, hintingOf, illustratorDrawingToContours, isColorFont, parseDesignspace, serializeUfoSources, setHinting, checkCompatibility, contoursBounds, masterLayer, masterProject, masterStem, mergeArtboards, missingStyles, onArtboard, removeAxis, removeMaster, renameStyle, restyleMaster, setAxis, setMaster, setMasterPlace, undrawnGlyphs, uniqueStyleFonts, draftGlyphs, sortedStyles, styleNameAt, styleProject, withoutDrawings, addComponent, removeComponent, decomposeGlyph, interpolateGlyph, serializeGlyphs, parseGlyphs,
} from "../index.js";
import { makeBaseProject, makeGlyph, rectCCW, rectCW } from "./helpers.js";

/** An H of two stems and a bar in one contour, a round O, an n, and an accented letter of parts. */
function family(): FontProject {
  const line = (points: [number, number][]): GlyphContour => ({ closed: true, nodes: points.map(([x, y]) => ({ x, y, inX: x, inY: y, outX: x, outY: y, degree: 1 as const })) });
  const H = line([[80, 0], [170, 0], [170, 320], [470, 320], [470, 0], [560, 0], [560, 700], [470, 700], [470, 400], [170, 400], [170, 700], [80, 700]]);
  const base = makeBaseProject({
    H: makeGlyph("H", 0x48, 640, [H], { anchors: [{ name: "top", x: 320, y: 700 }] }),
    O: makeGlyph("O", 0x4f, 700, [rectCCW(50, 0, 650, 700), rectCW(140, 80, 560, 620)]),
    acute: makeGlyph("acute", 0xb4, 200, [rectCCW(60, 740, 140, 820)]),
    Hacute: makeGlyph("Hacute", null, 640, [], { components: [{ baseGlyph: "H", xOffset: 0, yOffset: 0 }, { baseGlyph: "acute", xOffset: 220, yOffset: 100 }] }),
  });
  return { ...base, axes: [], masters: [{ ...base.masters[0], location: {} }], instances: undefined, styleName: "Regular" };
}
const box = (project: FontProject, glyph: string, masterId: string) => contoursBounds(masterLayer(project, glyph, masterId)!.contours)!;

describe("masters", () => {
  it("drafts every weight with the points, the heights and the stem that fit", () => {
    for (const [wght, least, most] of [[100, 20, 40], [300, 55, 75], [700, 145, 175], [900, 190, 240]]) {
      const { project, masterId } = addMaster(family(), { location: { wght } });
      for (const name of Object.keys(project.glyphs)) assert.deepEqual(checkCompatibility(project, name), []);
      const stem = masterStem(project, masterId)!;
      assert.ok(stem >= least && stem <= most, `${wght}: ${stem}`);
      const { yMin, yMax } = box(project, "H", masterId);
      assert.deepEqual([yMin, yMax], [0, 700]);
      assert.equal(masterStem(project), 90);
      // Room is left within the O
      const [outer, inner] = masterLayer(project, "O", masterId)!.contours.map((contour) => contoursBounds([contour])!);
      assert.ok(inner.xMin > outer.xMin && inner.xMax < outer.xMax && inner.yMax > inner.yMin && inner.xMax > inner.xMin);
    }
  });

  it("names masters, gives them a layer and adds the axis", () => {
    const { project, masterId } = addMaster(family(), { location: { wght: 700 } });
    const master = project.masters[1];
    assert.deepEqual([master.id, master.name, master.illustratorLayerName, master.location], [masterId, "Bold", "Master_Bold", { wght: 700 }]);
    assert.deepEqual(project.axes.map(({ tag, min, default: at, max }) => [tag, min, at, max]), [["wght", 400, 400, 700]]);
    assert.throws(() => addMaster(project, { location: { wght: 700 } }), /Bold already/);
    assert.throws(() => addMaster(project, { location: {} }), /Regular already/);
  });

  it("gives masters an ID and a layer of their own when their names have no letters from A to Z", () => {
    let project = family();
    for (const [i, name] of ["Светлый", "Жирный", "Чёрный", "常规"].entries()) project = addMaster(project, { location: { wght: 500 + 100 * i }, name }).project;
    for (const key of ["id", "illustratorLayerName"] as const) assert.equal(new Set(project.masters.map((master) => master[key])).size, 5, key);
  });

  it("leans an italic, with its accents, anchors and angle", () => {
    const { project, masterId } = addMaster(family(), { location: { slnt: -12 } });
    const { metrics, name } = project.masters[1];
    assert.deepEqual([name, metrics.italicAngle, project.metrics.italicAngle], ["Italic", -12, 0]);
    const layer = masterLayer(project, "H", masterId)!;
    const slope = Math.tan((12 * Math.PI) / 180);
    const [foot, head] = [layer.contours[0].nodes[0], layer.contours[0].nodes[11]];
    assert.ok(Math.abs(head.x - foot.x - 700 * slope) <= 1);
    assert.equal(layer.advanceWidth, 640);
    assert.equal(masterLayer(project, "Hacute", masterId)!.components![1].xOffset, Math.round(220 + 100 * slope));
    assert.equal(styleFlags(masterProject(project, masterId)).isItalic, true);
  });

  it("makes a master between others of what lies between them, and copies one as it is", () => {
    const bold = addMaster(family(), { location: { wght: 700 } }).project;
    const { project, masterId } = addMaster(bold, { location: { wght: 550 } });
    const [regular, medium, heavy] = ["H", "H", "H"].map((name, i) => box(project, name, [project.masters[0].id, masterId, "bold"][i]).xMax);
    assert.ok(Math.abs(medium - (regular + heavy) / 2) <= 1);
    const copy = addMaster(bold, { location: { wght: 900 }, isCopy: true, name: "Poster" });
    assert.deepEqual(masterLayer(copy.project, "H", copy.masterId)!.contours, bold.glyphs.H.contours);
    assert.equal(copy.project.masters[2].name, "Poster");
  });

  it("removes a master with its letters, but not the default one", () => {
    const { project, masterId } = addMaster(family(), { location: { wght: 700 } });
    const removed = removeMaster({ ...project, activeMasterId: masterId, artboardMasterId: masterId }, masterId);
    assert.equal(removed.masters.length, 1);
    assert.equal(removed.glyphs.H.layers, undefined);
    assert.deepEqual([removed.activeMasterId, artboardMasterId(removed)], [project.masters[0].id, project.masters[0].id]);
    assert.equal(removeMaster(project, project.masters[0].id), project);
  });

  it("lets go of the line heights of single tables when somebody changes the height of a line, and only then", () => {
    const { project, masterId } = addMaster(family(), { location: { wght: 700 } });
    const lines = { hhea: { ascender: 984, descender: -273, lineGap: 0 }, useTypo: false };
    const own = { ...project, metrics: { ...project.metrics, lines }, masters: project.masters.map((master) => ({ ...master, metrics: { ...master.metrics, lines } })) };
    assert.deepEqual(setMaster(own, masterId, { metrics: { xHeight: 530 } }).masters[1].metrics.lines, lines);
    const taller = setMaster(own, own.masters[0].id, { metrics: { ascender: own.metrics.ascender + 50 } });
    assert.equal("lines" in taller.metrics, false);
    assert.deepEqual(taller.masters.map(({ metrics }) => metrics.lines), [undefined, lines]);
    assert.equal("lines" in changedMetrics(own.metrics, { lineGap: 90 }), false);
    assert.deepEqual(changedMetrics(own.metrics, { descender: own.metrics.descender }).lines, lines);
  });

  it("changes metrics of one master", () => {
    const { project, masterId } = addMaster(family(), { location: { wght: 700 } });
    const next = setMaster(setMaster(project, masterId, { metrics: { xHeight: 530 } }), project.masters[0].id, { metrics: { xHeight: 510 } });
    assert.deepEqual(next.masters.map(({ metrics }) => metrics.xHeight), [510, 530]);
    assert.equal(next.metrics.xHeight, 510);
    assert.throws(() => setMaster(project, masterId, { location: { wght: 400 } }), /same place/);
    assert.equal(setMaster(project, masterId, { location: { wght: 950 } }).axes[0].max, 950);
    const italic = addMaster(family(), { location: { slnt: -12 } });
    const steeper = setMasterPlace({ ...italic.project, instances: missingStyles(italic.project) }, italic.masterId, "slnt", -9);
    assert.deepEqual(steeper.instances!.map(({ name, location }) => [name, location.slnt]), [["Regular", 0], ["Italic", -9]]);
  });

  it("drafts letters that were drawn in one master only", () => {
    const { project, masterId } = addMaster(family(), { location: { wght: 700 } });
    const L = makeGlyph("L", 0x4c, 500, [rectCCW(80, 0, 170, 700)]);
    const next = { ...project, glyphs: { ...project.glyphs, L } };
    assert.deepEqual(undrawnGlyphs(next, masterId), ["L"]);
    const drafted = draftGlyphs(next, masterId);
    assert.deepEqual(undrawnGlyphs(drafted, masterId), []);
    const { xMin, xMax } = box(drafted, "L", masterId);
    assert.ok(xMax - xMin > 140);
    assert.equal((drafted.glyphs as typeof project.glyphs).H, project.glyphs.H);
    // And the other way round
    const { L: only } = drafted.glyphs;
    const back = draftGlyphs({ ...drafted, glyphs: { ...drafted.glyphs, L: { ...only, contours: [] } } }, project.masters[0].id);
    assert.ok(Math.abs(box(back, "L", project.masters[0].id).xMax - box(back, "L", project.masters[0].id).xMin - 90) <= 4);
  });

  it("follows its name where that says the weight, and the font without an axis", () => {
    const light = setMasterPlace(family(), family().masters[0].id, "wght", 300);
    assert.deepEqual([light.styleName, light.weightClass, light.masters[0].name, light.axes.length], ["Light", 300, "Light", 0]);
    const italic = setMasterPlace(light, light.masters[0].id, "slnt", -10);
    assert.deepEqual([italic.styleName, italic.metrics.italicAngle], ["Light Italic", -10]);
  });

  it("makes drawn letters bolder without moving their points apart", () => {
    const project = family();
    const next = restyleMaster(project, project.masters[0].id, { stem: 30 }, ["H"]);
    assert.ok(Math.abs(masterStem(next)! - 120) <= 6);
    assert.equal(next.glyphs.O, project.glyphs.O);
    assert.equal(next.glyphs.H.contours[0].nodes.length, 12);
  });
});

describe("axes", () => {
  it("starts from the weight that the style name says", () => {
    assert.equal(addAxis({ ...family(), styleName: "Light" }, "wght").axes[0].default, 300);
    assert.equal(addAxis({ ...family(), styleName: "Condensed" }, "wdth").axes[0].default, 75);
  });

  it("keeps masters within its ends, and moves the default with what is there", () => {
    const { project } = addMaster(family(), { location: { wght: 700 } });
    assert.deepEqual(setAxis(project, "wght", { min: 500, max: 600 }).axes[0], { ...project.axes[0], min: 400, max: 700 });
    const moved = setAxis({ ...project, instances: [{ name: "Regular", location: { wght: 400 } }, { name: "Thin", location: { wght: 100 } }] }, "wght", { default: 350, min: 300 });
    assert.deepEqual(moved.masters.map(({ location }) => location.wght), [350, 700]);
    assert.deepEqual(moved.instances!.map(({ location }) => location.wght), [350, 300]);
  });

  it("goes with the masters and styles that only it leads to", () => {
    const bold = addMaster(family(), { location: { wght: 700 } }).project;
    const both = addMaster(bold, { location: { slnt: -10 } }).project;
    const without = removeAxis({ ...both, instances: missingStyles(both) }, "slnt");
    assert.deepEqual(without.masters.map(({ name }) => name), ["Regular", "Bold"]);
    assert.ok(without.instances!.every(({ name, location }) => !name.includes("Italic") && !("slnt" in location)));
  });
});

describe("styles", () => {
  it("are named by weight, width and slope", () => {
    assert.deepEqual([{}, { wght: 100 }, { wght: 700, slnt: -12 }, { wdth: 75, wght: 900 }, { ital: 1 }].map(styleNameAt), ["Regular", "Thin", "Bold Italic", "Condensed Black", "Italic"]);
  });

  it("fill the axes with the usual ones, once and in order", () => {
    assert.deepEqual(missingStyles(addMaster(family(), { location: { wght: 700 } }).project).map(({ name }) => name), ["Regular", "Medium", "SemiBold", "Bold"]);
    const heavy = addMaster(addMaster(family(), { location: { wght: 900 } }).project, { location: { wght: 100 } }).project;
    const italic = addMaster(heavy, { location: { slnt: -12 } }).project;
    const styles = sortedStyles(missingStyles(italic));
    assert.equal(styles.length, 18);
    assert.deepEqual([styles[0], styles[8], styles[9], styles[17]].map(({ name }) => name), ["Thin", "Black", "Thin Italic", "Black Italic"]);
    assert.deepEqual(missingStyles({ ...italic, instances: styles }), []);
  });

  it("have their weight, width and slope in the font, and one family in the menu", () => {
    const font = addMaster(addMaster(addMaster(family(), { location: { wght: 900 } }).project, { location: { slnt: -12 } }).project, { location: { wdth: 75 } }).project;
    const read = (name: string, location: Record<string, number>) => {
      const own = styleProject(font, { name, location });
      const { bytes, report } = compileTTF(own);
      assert.equal(report.validation?.ok, true);
      return { flags: styleFlags(own), read: readFont(bytes).project };
    };
    const black = read("Black Italic", { wght: 900, slnt: -12, wdth: 100 });
    assert.deepEqual([black.flags.weightClass, black.flags.linkedFamily, black.flags.linkedStyle, black.flags.isBold], [900, `${font.familyName} Black`, "Italic", false]);
    assert.deepEqual([black.read.familyName, black.read.styleName, black.read.metrics.italicAngle], [font.familyName, "Black Italic", -12]);
    const bold = read("Bold", { wght: 700, slnt: 0, wdth: 100 });
    assert.deepEqual([bold.flags.linkedFamily, bold.flags.linkedStyle, bold.flags.isBold], [font.familyName, "Bold", true]);
    const book = read("Condensed Book", { wght: 380, slnt: 0, wdth: 75 });
    assert.deepEqual([book.read.weightClass, book.flags.widthClass], [380, 3]);
    const variable = compileVariableTTF({ ...font, instances: missingStyles(font) });
    assert.equal(variable.report.validation?.ok, true);
    assert.equal(variable.report.instances, 36);
  });
});

describe("artboards of another master", () => {
  it("change that master only, and are not taken for the default one", () => {
    const { project: made, masterId } = addMaster(family(), { location: { wght: 700 } });
    const project = { ...made, activeMasterId: masterId, artboardMasterId: masterId };
    const path = (x: number) => ({ closed: true, pathPoints: [[x, 0], [100, 0], [100, 90], [x, 90]].map(([px, py]) => ({ anchor: [px, py] as [number, number], leftDirection: [px, py] as [number, number], rightDirection: [px, py] as [number, number], pointType: "corner" as const })) });
    const drawing = { origin: [0, 0] as [number, number], unitsPerPoint: 5, yDown: false, paths: [path(10)] };
    const { project: synced, drawnCount } = mergeArtboards(project, [{ glyphName: "H", advanceWidthPt: 120, drawing }, { glyphName: "B", advanceWidthPt: 100, drawing }, { glyphName: "O", unchanged: true }] as never);
    assert.equal(drawnCount, 3);
    assert.equal(synced.glyphs.H.contours, project.glyphs.H.contours);
    assert.equal(synced.glyphs.H.layers![masterId].advanceWidth, 600);
    assert.deepEqual([synced.glyphs.B.contours.length, synced.glyphs.B.layers![masterId].contours.length, synced.glyphs.B.character], [0, 1, "B"]);
    // Nothing of any master is lost when the document is saved
    const saved = withoutDrawings({ ...synced, glyphs: { ...synced.glyphs, H: onArtboard(synced.glyphs.H) } });
    assert.deepEqual([saved.glyphs.H.contours, saved.glyphs.H.layers], [synced.glyphs.H.contours, synced.glyphs.H.layers]);
  });
});

describe("hinting and gradients of masters", () => {
  it("belong to a master, and go with its style and its source", () => {
    const { project, masterId } = addMaster(family(), { location: { wght: 700 } });
    assert.deepEqual(hintingOf(project, masterId).zones.map(({ position }) => position), [0, 700]);
    const zones = [{ position: -210, overshoot: -14 }, { position: 0, overshoot: -14 }, { position: 700, overshoot: 14 }];
    const next = setHinting(project, masterId, { zones, verticalStems: [150, 162] });
    assert.equal(next.masters[0].hinting, undefined);
    assert.deepEqual(hintingOf(next, masterId).zones, zones);
    assert.deepEqual(masterProject(next, masterId).masters[0].hinting?.zones, zones);
    assert.equal(styleProject(next, { name: "SemiBold", location: { wght: 600 } }).masters[0].hinting, undefined);
    const files = [...serializeUfoSources(next)];
    const ufos = new Map<string, Map<string, string>>();
    for (const [name, text] of files.filter(([file]) => file.includes(".ufo/"))) {
      const slash = name.indexOf("/");
      ufos.set(name.slice(0, slash), (ufos.get(name.slice(0, slash)) ?? new Map<string, string>()).set(name.slice(slash + 1), text));
    }
    const read = parseDesignspace(files.find(([file]) => file.endsWith(".designspace"))![1], ufos).project;
    const bold = read.masters.find(({ location }) => location.wght === 700)!;
    assert.deepEqual([bold.hinting?.zones, bold.hinting?.verticalStems], [zones, [150, 162]]);
    assert.equal(read.masters.find(({ location }) => location.wght === 400)!.hinting, undefined);
  });

  it("lean and grow with the letters", () => {
    const at = (x: number, y: number) => ({ anchor: [x, y] as [number, number], leftDirection: [x, y] as [number, number], rightDirection: [x, y] as [number, number], pointType: "corner" as const });
    const stops = [{ offset: 0, color: "#ff0000" }, { offset: 1, color: "#0000ff" }];
    const [contour] = illustratorDrawingToContours({ origin: [10, 20], unitsPerPoint: 5, yDown: false, paths: [{ closed: true, pathPoints: [at(10, 20), at(110, 20), at(110, 160), at(10, 160)], gradient: { type: "linear", stops, start: [10, 20], end: [10, 160], side: [-130, 20] } }] });
    assert.deepEqual([contour.fill, contour.gradient?.start, contour.gradient?.end, contour.gradient?.side], ["#800080", [0, 0], [0, 700], [-700, 0]]);
    const base = family();
    const font = { ...base, glyphs: { ...base.glyphs, H: { ...base.glyphs.H, contours: [contour] } } };
    assert.equal(isColorFont(font), true);
    const { project, masterId } = addMaster(font, { location: { slnt: -12 } });
    const { start, end } = masterLayer(project, "H", masterId)!.contours[0].gradient!;
    assert.ok(Math.abs(end[0] - start[0] - 700 * Math.tan((12 * Math.PI) / 180)) <= 1);
    const half = styleProject(project, { name: "Half", location: { slnt: -6 } }).glyphs.H.contours[0].gradient!;
    assert.ok(Math.abs(half.end[0] - half.start[0] - (end[0] - start[0]) / 2) <= 1);
  });
});

describe("kerning by classes", () => {
  /** Letters with a stem, a bowl or both, and an accented one. */
  function letters(): FontProject {
    const H = family().glyphs.H.contours;
    const bowl = (x0: number, x1: number) => [rectCCW(x0, 0, x1, 700), rectCW(x0 + 90, 80, x1 - 90, 620)];
    return makeBaseProject({
      H: makeGlyph("H", 0x48, 640, H),
      I: makeGlyph("I", 0x49, 250, [rectCCW(80, 0, 170, 700)]),
      x: makeGlyph("x", 0x78, 400, [rectCCW(80, 0, 320, 480)]),
      O: makeGlyph("O", 0x4f, 700, bowl(40, 660)),
      Q: makeGlyph("Q", 0x51, 710, bowl(41, 669)),
      acute: makeGlyph("acute", 0xb4, 200, [rectCCW(60, 740, 140, 820)]),
      Oacute: makeGlyph("Oacute", 0xd3, 700, [], { components: [{ baseGlyph: "O", xOffset: 0, yOffset: 0 }, { baseGlyph: "acute", xOffset: 250, yOffset: 0 }] }),
    });
  }

  it("finds letters that look alike, and keeps classes that are there", () => {
    const { project, classes } = autoKerningClasses(letters());
    assert.deepEqual(project.kerningClasses, { left: { "@MMK_L_H": ["H", "I"], "@MMK_L_O": ["O", "Q", "Oacute"] }, right: { "@MMK_R_H": ["H", "I"], "@MMK_R_O": ["O", "Q", "Oacute"] } });
    assert.equal(classes, 4);
    const own = { ...letters(), kerningClasses: { left: { "@MMK_L_round": ["O"] }, right: {} } };
    assert.deepEqual(autoKerningClasses(own).project.kerningClasses.left["@MMK_L_round"], ["O", "Q", "Oacute"]);
    assert.equal(autoKerningClasses(project).project, project);
  });

  it("kerns a class with any of its letters, and one pair apart from it", () => {
    let { project } = autoKerningClasses(letters());
    project = kernPair(project, "Q", "I", -30);
    assert.deepEqual(project.kerning.map(({ left, right, value }) => [left, right, value]), [["@MMK_L_O", "@MMK_R_H", -30]]);
    assert.equal(getKerningValue(project, "Oacute", "H").value, -30);
    project = setKerningException(project, "O", "H", true);
    assert.equal(kernedPair(project, "O", "H").isException, true);
    // No kerning at all is an exception, too
    project = kernPair(project, "O", "H", 0);
    assert.deepEqual([getKerningValue(project, "O", "H").value, getKerningValue(project, "Q", "H").value], [0, -30]);
    project = setKerningException(project, "O", "H", false);
    assert.equal(getKerningValue(project, "O", "H").value, -30);
    const without = removeKerningClass(project, "left", "@MMK_L_O");
    assert.deepEqual([without.kerning, without.kerningClasses.left["@MMK_L_O"]], [[], undefined]);
    // Letters without a class are kerned by themselves
    assert.deepEqual(kernPair(letters(), "x", "O", -5).kerning.map(({ left, right }) => [left, right]), [["x", "O"]]);
    assert.equal(setKerningPair(project, "x", "O", 0).kerning.length, project.kerning.length);
  });
});

describe("italics, parts and curves", () => {
  it("measures the sides of an italic along its slope", () => {
    const { project, masterId } = addMaster(family(), { location: { slnt: -12 } });
    const [upright, slanted] = [getSidebearings(project, "H"), getSidebearings(project, "H", masterId)];
    assert.ok(Math.abs(upright.lsb - slanted.lsb) <= 1 && Math.abs(upright.rsb - slanted.rsb) <= 1);
    const next = getSidebearings(setSidebearings(project, "H", { lsb: 60, rsb: 50 }, masterId), "H", masterId);
    assert.ok(Math.abs(next.lsb - 60) < 0.01 && Math.abs(next.rsb - 50) < 0.01);
  });

  it("builds a letter whose artboard was opened but is empty, and keeps one that is drawn", () => {
    const { A, acutecomb } = { A: makeGlyph("A", 0x41, 600, [rectCCW(60, 0, 540, 700)]), acutecomb: makeGlyph("acutecomb", 0x301, 0, [rectCCW(-40, 740, 40, 820)]) };
    const build = (contours: GlyphContour[]) => buildAllComposites(makeBaseProject({ A, acutecomb, Aacute: { ...makeGlyph("Aacute", 0xc1, 500, contours), label: 3 } }));
    const empty = build([]);
    assert.deepEqual([empty.built.includes("Aacute"), empty.project.glyphs.Aacute.components.length, empty.project.glyphs.Aacute.label], [true, 2, 3]);
    assert.equal(build([rectCCW(0, 0, 9, 9)]).built.includes("Aacute"), false);
  });

  it("moves and draws out the parts of a letter in its master", () => {
    const { project, masterId } = addMaster(family(), { location: { wght: 700 } });
    const moved = moveComponent(project, "Hacute", 1, { yOffset: 130 }, masterId);
    assert.deepEqual([moved.glyphs.Hacute.components[1].yOffset, moved.glyphs.Hacute.layers![masterId].components![1].yOffset], [100, 130]);
    const { Hacute } = drawOutComponents(moved, "Hacute").glyphs;
    assert.deepEqual([Hacute.components.length, Hacute.contours.length, Hacute.layers![masterId].contours.length], [0, 2, 2]);
  });

  it("finds kinks, in a master and between two, and handles that are too long", () => {
    const node = (x: number, y: number, inX: number, inY: number, outX: number, outY: number) => ({ x, y, inX, inY, outX, outY, degree: 3 as const, smooth: true });
    const arch = (lean: number, inner = 100): GlyphContour => ({ closed: true, nodes: [
      node(0, 0, 0, -100, 0, 150),
      // The handles lie on one line that leans, and are of other lengths
      node(200, 300, 200 - inner, 300 - inner * lean, 200 + 60, 300 + 60 * lean),
      node(500, 0, 500, 200, 500, -100),
      node(250, -300, 400, -300, 100, -300),
    ] });
    const codes = (contour: GlyphContour) => auditGlyph(makeGlyph("a", 0x61, 500, [contour])).map(({ code }) => code).filter((code) => code === "KINK" || code === "LONG_HANDLE");
    assert.deepEqual(codes(arch(0.2)), []);
    const bent = arch(0.2);
    bent.nodes[1].outY += 12;
    assert.deepEqual(codes(bent), ["KINK"]);
    const long = arch(0.2);
    long.nodes[3].inX = 620;
    assert.deepEqual(codes(long), ["LONG_HANDLE"]);
    const base = makeBaseProject({ a: makeGlyph("a", 0x61, 500, [arch(0, 40)], { layers: { b: { advanceWidth: 500, contours: [arch(1.2, 160)], anchors: [], components: [] } } }) });
    const [master] = base.masters;
    const font = { ...base, axes: [{ tag: "wght", name: "Weight", min: 400, default: 400, max: 700 }], masters: [{ ...master, location: { wght: 400 } }, { ...master, id: "b", name: "Bold", location: { wght: 700 } }] };
    assert.ok(auditProject(font).some(({ code, message }) => code === "MASTER_KINK" && message.includes("Bold")));
  });
});

describe("smart parts", () => {
  /** An arch that can be wider and higher, in two masters, and an n made of it. */
  function arches(): FontProject {
    const box = (x: number, y: number) => [rectCCW(60, 0, x, y)];
    const part = (name: string, x: number, y: number, bold: number) => makeGlyph(name, null, 400, box(x, y), { export: false, layers: { b: { advanceWidth: 440, contours: box(x + bold, y), anchors: [], components: [] } } });
    const use = (Width: number, xOffset: number) => ({ baseGlyph: "_part.arch", xOffset, yOffset: 0, smart: { Width, Height: 0.5 } });
    const base = makeBaseProject({
      "_part.arch": part("_part.arch", 300, 500, 40),
      "_part.arch.Width": part("_part.arch.Width", 500, 500, 60),
      "_part.arch.Height": part("_part.arch.Height", 300, 700, 40),
      n: makeGlyph("n", 0x6e, 600, [], { components: [use(0.25, 0)], layers: { b: { advanceWidth: 640, contours: [], anchors: [], components: [use(0.5, 10)] } } }),
    });
    const [master] = base.masters;
    return { ...base, axes: [{ tag: "wght", name: "Weight", min: 400, default: 400, max: 700 }], masters: [{ ...master, location: { wght: 400 } }, { ...master, id: "b", name: "Bold", location: { wght: 700 } }] };
  }
  const corner = (contours: GlyphContour[]) => [Math.max(...contours[0].nodes.map(({ x }) => x)), Math.max(...contours[0].nodes.map(({ y }) => y))];

  it("go towards their extremes in every master, in the panel and in the font", () => {
    const project = arches();
    // 300 and a quarter of 200 more; in bold 340 and half of 220 more, moved by 10
    assert.deepEqual([corner(decomposeGlyph(project, "n")), corner(decomposeGlyph(project, "n", "b"))], [[350, 600], [460, 600]]);
    const glyph = (own: FontProject, master?: string) => (master ? own.glyphs.n.layers![master].contours : own.glyphs.n.contours);
    assert.deepEqual(corner(glyph(readFont(compileOTF(project).bytes).project)), [350, 600]);
    const { bytes, report } = compileVariableTTF(project);
    const { project: back } = readFont(bytes);
    assert.deepEqual([report.warnings, Object.keys(back.glyphs).sort(), corner(glyph(back)), corner(glyph(back, back.masters[1].id))], [[], [".notdef", "n", "space"], [350, 600], [460, 600]]);
    const between = interpolateGlyph(project, "n", { wght: 550 })!.components![0];
    assert.deepEqual([between.smart, between.xOffset], [{ Width: 0.375, Height: 0.5 }, 5]);
  });

  it("are written to Glyphs files as smart components and come back, and are drawn out in a UFO", () => {
    const project = arches();
    const text = serializeGlyphs(project);
    assert.match(text, /partsSettings/);
    assert.match(text, /piece = \{/);
    const { project: back, warnings } = parseGlyphs(text);
    const bold = back.masters[1].id;
    assert.deepEqual([warnings, Object.keys(back.glyphs).sort(), back.glyphs.n.components[0].smart], [[], Object.keys(project.glyphs).sort(), { Width: 0.25, Height: 0.5 }]);
    assert.deepEqual([corner(decomposeGlyph(back, "n")), corner(decomposeGlyph(back, "n", bold))], [[350, 600], [460, 600]]);
    const glif = [...serializeUfoSources(project)].find(([name]) => name.endsWith("/n.glif"))![1];
    assert.ok(glif.includes("<contour>") && !glif.includes("<component"));
  });

  it("are added, removed and checked", () => {
    const project = arches();
    const more = addComponent(project, "n", "_part.arch");
    assert.deepEqual([more.glyphs.n.components.length, more.glyphs.n.layers!.b.components!.length], [2, 2]);
    assert.deepEqual(removeComponent(more, "n", 1).glyphs.n.components, project.glyphs.n.components);
    // Nothing contains itself
    assert.equal(addComponent(project, "_part.arch", "n"), project);
    const broken = { ...project, glyphs: { ...project.glyphs, "_part.arch.Width": { ...project.glyphs["_part.arch.Width"], contours: [] , layers: {} } } };
    assert.ok(!auditProject(broken).some(({ code }) => code === "SMART_MISMATCH"));
    const other = { ...project, glyphs: { ...project.glyphs, "_part.arch.Width": { ...project.glyphs["_part.arch.Width"], contours: [rectCCW(0, 0, 9, 9), rectCCW(0, 0, 9, 9)] } } };
    assert.ok(auditProject(other).some(({ code }) => code === "SMART_MISMATCH"));
    const drawing = { origin: [0, 0] as [number, number], unitsPerPoint: 1, yDown: false, paths: [] };
    const { project: read } = mergeArtboards(makeBaseProject({}), [{ glyphName: "_part.leg", advanceWidthPt: 300, drawing }]);
    assert.equal(read.glyphs["_part.leg"].export, false);
  });

  it("transliterates and deduplicates PostScript style names", () => {
    assert.equal(postscriptNameOf("Test", "Regular", 400), "Test-Regular");
    assert.equal(postscriptNameOf("Test", "SemiBold", 600), "Test-SemiBold");
    assert.equal(postscriptNameOf("Test", "中等", 500), "Test-W500");
    assert.equal(postscriptNameOf("Test", "粗体", 700), "Test-W700");
    assert.equal(postscriptNameOf("Test", "Kalın", 700), "Test-Kalin");
    assert.equal(postscriptNameOf("Søren", "Groß"), "Soren-Gross");

    // Another name for the style is followed also where the PostScript name is from an earlier version
    for (const postscriptName of ["Ik-Regular", "Isik-Regular", ""]) {
      assert.equal(renameStyle({ ...family(), familyName: "Işık", styleName: "Regular", postscriptName }, "Kalın").postscriptName, "Isik-Kalin");
    }
    assert.equal(renameStyle({ ...family(), familyName: "Işık", styleName: "Regular", postscriptName: "Own-Name" }, "Kalın").postscriptName, "Own-Name");

    const base = family();
    const made = uniqueStyleFonts(
      ["中等", "Kalin", "粗体", "Kalın"].map((name, i) => ({
        ...base,
        familyName: "Test",
        styleName: name,
        postscriptName: postscriptNameOf("Test", name, [500, 600, 700, 700][i]),
      }))
    );
    assert.deepEqual(made.map((f) => f.postscriptName), ["Test-W500", "Test-Kalin", "Test-W700", "Test-Kalin2"]);

    const cases = uniqueStyleFonts([
      { ...base, postscriptName: "Test-Semibold" },
      { ...base, postscriptName: "Test-SemiBold" },
    ]);
    assert.deepEqual(cases.map((f) => f.postscriptName), ["Test-Semibold", "Test-SemiBold2"]);

    assert.throws(
      () => uniqueStyleFonts([base, base], ["Custom-One", "custom-one"]),
      /Two styles share the PostScript name/
    );
  });
});
