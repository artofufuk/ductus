/** Masters, axes and styles of a family. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { compileTTF, compileVariableTTF, readFont, styleFlags } from "@ductus/compiler";
import type { FontProject, GlyphContour } from "@ductus/shared";
import {
  addAxis, addMaster, artboardMasterId, hintingOf, illustratorDrawingToContours, isColorFont, parseDesignspace, serializeUfoSources, setHinting, checkCompatibility, contoursBounds, masterLayer, masterProject, masterStem, mergeArtboards,
  missingStyles, onArtboard, removeAxis, removeMaster, restyleMaster, setAxis, setMaster, setMasterPlace, undrawnGlyphs, draftGlyphs, sortedStyles, styleNameAt, styleProject, withoutDrawings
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

  it("changes metrics of one master, and the em of all", () => {
    const { project, masterId } = addMaster(family(), { location: { wght: 700 } });
    const next = setMaster(setMaster(project, masterId, { metrics: { xHeight: 530 } }), project.masters[0].id, { metrics: { xHeight: 510, unitsPerEm: 1200 } });
    assert.deepEqual(next.masters.map(({ metrics }) => [metrics.xHeight, metrics.unitsPerEm]), [[510, 1200], [530, 1200]]);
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
    const read = parseDesignspace(files.find(([file]) => file.endsWith(".designspace"))![1], ufos);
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
