/** Variable fonts with PostScript outlines, and hints that follow the masters: at every master they are the font that this one alone makes. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import type { FontProject, GlyphContour, GlyphLayer } from "@ductus/shared";
import { compileOTF, compileTTF, compileVariableOTF, compileVariableTTF, IncompatibleMastersError, readFont, readSfntTables } from "../index.js";
import { ellipse, fontToolsSince, glyph, needsHarfBuzz, needsRecentFontTools, project, rect, variableProject } from "./helpers.js";

const tags = (bytes: Uint8Array) => readSfntTables(bytes).tables.map(({ tag }) => tag);

function withFiles<T>(files: Record<string, Uint8Array>, script: string, run: (found: T) => void): void {
  const directory = mkdtempSync(join(tmpdir(), "ductus-cff2-"));
  try {
    for (const [name, bytes] of Object.entries(files)) writeFileSync(join(directory, name), bytes);
    run(JSON.parse(execFileSync("python3", ["-c", script, directory], { encoding: "utf8", maxBuffer: 1 << 26 })) as T);
  } finally {
    rmSync(directory, { recursive: true });
  }
}

function master(p: FontProject, id: string): FontProject {
  const own = p.masters.find((one) => one.id === id)!;
  const glyphs = Object.entries(p.glyphs).map(([name, g]) => {
    const layer = g.layers?.[id];
    return [name, layer ? { ...g, ...layer, components: layer.components ?? g.components, layers: undefined } : { ...g, layers: undefined }];
  });
  return { ...p, metrics: own.metrics, axes: [], masters: [own], instances: [], glyphs: Object.fromEntries(glyphs) };
}

/** Letters with feet, heads and bars at heights that change with the weight. */
function letters(): FontProject {
  const hole = (contour: GlyphContour): GlyphContour => ({ closed: true, nodes: [...contour.nodes].reverse().map((n) => ({ ...n, inX: n.outX, inY: n.outY, outX: n.inX, outY: n.inY })) });
  const layer = (stem: number, bar: number, x: number, over: number): Record<string, GlyphLayer> => {
    const make = (advanceWidth: number, contours: GlyphContour[]): GlyphLayer => ({ advanceWidth, contours, anchors: [] });
    const round = (width: number, height: number) => [ellipse(width / 2 + 40, height / 2, width / 2, height / 2 + over), hole(ellipse(width / 2 + 40, height / 2, width / 2 - stem, height / 2 + over - bar))];
    return {
      H: make(640, [rect(80, 0, 80 + stem, 700), rect(560 - stem, 0, 560, 700), rect(80 + stem, 350 - bar / 2, 560 - stem, 350 + bar / 2)]),
      O: make(700, round(620, 700)),
      x: make(460, [rect(60, 0, 60 + stem, x), rect(60 + stem, x - bar, 400, x)]),
      o: make(560, round(480, x)),
    };
  };
  const [regular, bold] = [layer(90, 80, 500, 10), layer(150, 126, 520, 14)];
  const font = project(Object.keys(regular).map((name) => glyph(name, name.codePointAt(0)!, regular[name].contours, { advanceWidth: regular[name].advanceWidth, layers: { bold: bold[name] } })));
  font.kerning = [];
  font.axes = [{ tag: "wght", name: "Weight", min: 400, default: 400, max: 700 }];
  font.metrics = { ...font.metrics, xHeight: 500, capHeight: 700 };
  font.masters = [{ id: "regular", name: "Regular", location: { wght: 400 }, metrics: font.metrics }, { id: "bold", name: "Bold", location: { wght: 700 }, metrics: { ...font.metrics, xHeight: 520 } }];
  return font;
}

/** The outline of every glyph at the places of `places`, from a font that varies and from static ones. */
const COMPARE = `
import sys, json, uharfbuzz as hb
d = sys.argv[1]
places = json.load(open(d + "/places.json"))
def shapes(file, place):
    face = hb.Face(hb.Blob.from_file_path(d + "/" + file)); font = hb.Font(face)
    if place: font.set_variations(place)
    out = {}
    for g in range(face.glyph_count):
        pts = []
        f = hb.DrawFuncs()
        f.set_move_to_func(lambda x, y, u: pts.append(("m", x, y)))
        f.set_line_to_func(lambda x, y, u: pts.append(("l", x, y)))
        f.set_cubic_to_func(lambda a, b, c, e, x, y, u: pts.append(("c", a, b, c, e, x, y)))
        f.set_quadratic_to_func(lambda a, b, x, y, u: pts.append(("q", a, b, x, y)))
        font.draw_glyph(g, f, None)
        out[font.glyph_to_string(g)] = (font.get_glyph_h_advance(g), pts)
    return out
worst = 0; n = 0; other = []
for name, place in places.items():
    a, b = shapes("variable.otf", place), shapes(name + ".otf", None)
    for g, (width, pts) in b.items():
        w, own = a[g]
        # A line without a length stays in the font that varies
        flat = lambda ps: [v for i, p in enumerate(ps) if not (p[0] == "l" and i and p[1:] == ps[i - 1][-2:]) for v in p[1:]]
        x, y = flat(own), flat(pts)
        if len(x) != len(y): other.append((name, g)); continue
        n += len(x)
        worst = max([worst, abs(w - width)] + [abs(p - q) for p, q in zip(x, y)])
        if worst > 1.01: other.append((name, g, w, width, own[:4], pts[:4]))
print(json.dumps([worst, n, other]))
`;

describe("variable fonts with PostScript outlines", () => {
  it("draw every master as its own font does", needsHarfBuzz, () => {
    for (const p of [variableProject(3), letters()]) {
      for (const autohint of [false, true]) {
        const { bytes, report } = compileVariableOTF(p, { autohint });
        assert.deepEqual([report.validation?.ok, report.validation?.errors ?? []], [true, []]);
        assert.ok(tags(bytes).includes("CFF2") && tags(bytes).includes("HVAR") && !tags(bytes).includes("gvar") && !tags(bytes).includes("CFF "));
        const files: Record<string, Uint8Array> = { "variable.otf": bytes, "places.json": new TextEncoder().encode(JSON.stringify(Object.fromEntries(p.masters.map(({ id, location }) => [id, location])))) };
        for (const { id } of p.masters) files[`${id}.otf`] = compileOTF(master(p, id)).bytes;
        withFiles<[number, number, unknown[]]>(files, COMPARE, ([worst, count, other]) => {
          assert.deepEqual(other, []);
          assert.ok(count > 200 && worst <= 1.01, `${worst} units in ${count} values`);
        });
      }
    }
  });

  it("leave out masters that do not draw a letter", needsHarfBuzz, () => {
    const p = variableProject(5);
    delete p.glyphs.g0.layers!.semibold;
    delete p.glyphs.g1.layers!.condblack;
    const { bytes, report } = compileVariableOTF(p);
    assert.equal(report.validation?.ok, true);
    const own = ["regular", "thin", "black", "cond"];
    const files: Record<string, Uint8Array> = { "variable.otf": bytes, "places.json": new TextEncoder().encode(JSON.stringify(Object.fromEntries(p.masters.filter(({ id }) => own.includes(id)).map(({ id, location }) => [id, location])))) };
    for (const id of own) files[`${id}.otf`] = compileOTF(master(p, id)).bytes;
    withFiles<[number, number, unknown[]]>(files, COMPARE, ([worst, , other]) => {
      assert.deepEqual(other, []);
      assert.ok(worst <= 1.01, String(worst));
    });
  });

  it("are read back with their masters, and say what does not fit", () => {
    const p = letters();
    const { project: back } = readFont(compileVariableOTF(p, { autohint: true }).bytes);
    assert.equal(back.masters.length, 2);
    const bold = back.masters.find(({ location }) => location.wght === 700)!.id;
    assert.equal(back.glyphs.H.layers![bold].contours[0].nodes.length, 4);
    assert.ok(back.glyphs.O.contours[0].nodes.every(({ degree }) => degree === 3));
    p.glyphs.H.layers!.bold.contours[0].nodes.pop();
    assert.throws(() => compileVariableOTF(p), IncompatibleMastersError);
  });

  it("have hints whose stems and zones follow the masters", needsRecentFontTools.skip ? needsRecentFontTools : needsHarfBuzz, () => {
    const p = letters();
    const script = `
import sys, json
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont as at
d = sys.argv[1]
def otf(w):
    font = at(TTFont(d + "/variable.otf"), {"wght": w}); cff = font["CFF2"].cff; top = cff.topDictIndex[0]
    c = top.CharStrings["H"]; c.decompile(); program = c.program
    return [top.FDArray[0].Private.BlueValues, program[:program.index("hstem")], top.FDArray[0].Private.StdHW]
def ttf(w):
    font = at(TTFont(d + "/variable.ttf"), {"wght": w})
    return list(font["cvt "].values)
print(json.dumps([otf(400), otf(700), ttf(400), ttf(700), "cvar" in TTFont(d + "/variable.ttf")]))`;
    // Before 4.68 fontTools set the zones of an instance wrongly: it added the deltas to the sums and not to the steps
    const zones = (own: unknown, values: number[]) => (fontToolsSince(4, 68) ? values : (own as number[][])[0]);
    withFiles<unknown[]>({ "variable.otf": compileVariableOTF(p, { autohint: true }).bytes, "variable.ttf": compileVariableTTF(p, { autohint: true }).bytes }, script, (found) => {
      assert.deepEqual(found, [
        [zones(found[0], [-10, 0, 500, 510, 700, 710]), (found[0] as number[][])[1], 80],
        [zones(found[1], [-14, 0, 520, 534, 700, 714]), (found[1] as number[][])[1], 126],
        [0, -10, 500, 510, 700, 710, 80],
        [0, -14, 520, 534, 700, 714, 126],
        true,
      ]);
      // The bar of the H: 310 to 390, and 287 to 413
      const bar = (stems: number[]) => stems.reduce<number[]>((ends, v) => [...ends, v + (ends[ends.length - 1] ?? 0)], []);
      assert.ok(bar((found[0] as number[][])[1]).join().includes("310,390"));
      assert.ok(bar((found[1] as number[][])[1]).join().includes("287,413"));
    });
  });
});

describe("text from top to bottom", () => {
  /** A letter that says where it stands, and one that does not. */
  function vertical(): FontProject {
    const p = letters();
    p.verticalText = true;
    Object.assign(p.glyphs.H, { advanceHeight: 900, verticalOrigin: 780 });
    Object.assign(p.glyphs.H.layers!.bold, { advanceHeight: 940, verticalOrigin: 800 });
    return p;
  }

  it("is set by HarfBuzz with the heights and origins of every master", needsHarfBuzz, () => {
    const p = vertical();
    const files = { "variable.otf": compileVariableOTF(p).bytes, "variable.ttf": compileVariableTTF(p).bytes, "static.otf": compileOTF(master(p, "bold")).bytes };
    const script = `
import sys, json, uharfbuzz as hb
d = sys.argv[1]
def run(file, place):
    font = hb.Font(hb.Face(hb.Blob.from_file_path(d + "/" + file)))
    if place: font.set_variations({"wght": place})
    b = hb.Buffer(); b.add_str("Hx"); b.guess_segment_properties(); b.direction = "ttb"; hb.shape(font, b)
    return [[p.y_advance, p.y_offset] for p in b.glyph_positions]
print(json.dumps([run("variable.otf", 400), run("variable.otf", 700), run("variable.otf", 550), run("variable.ttf", 400), run("variable.ttf", 700), run("static.otf", None)]))`;
    const [regular, bold, between] = [[[-900, -780], [-1000, -800]], [[-940, -800], [-1000, -800]], [[-920, -790], [-1000, -800]]];
    withFiles<unknown[]>(files, script, (found) => assert.deepEqual(found, [regular, bold, between, regular, bold, bold]));
  });

  it("comes back as it was written, and is nowhere without being asked for", () => {
    const p = vertical();
    for (const bytes of [compileVariableOTF(p).bytes, compileVariableTTF(p).bytes]) {
      const { project: back } = readFont(bytes);
      assert.equal(back.verticalText, true);
      const id = back.masters.find(({ location }) => location.wght === 700)!.id;
      assert.deepEqual([back.glyphs.H.advanceHeight, back.glyphs.H.layers![id].advanceHeight, back.glyphs.x.advanceHeight, back.glyphs.H.verticalOrigin], [900, 940, undefined, 780]);
    }
    assert.ok(!tags(compileVariableTTF(letters()).bytes).some((tag) => ["vhea", "vmtx", "VVAR", "VORG"].includes(tag)));
  });

  it("interpolates sparse intermediate masters and propagates presence for composites", () => {
    const p = project([
      glyph("A", 0x41, [rect(0, 0, 200, 700)], {
        advanceWidth: 400,
        layers: {
          mid: { advanceWidth: 400, contours: [rect(0, 0, 280, 700)], anchors: [] },
          bold: { advanceWidth: 400, contours: [rect(0, 0, 300, 700)], anchors: [] },
        },
      }),
      // Aacute: only A has a drawing at mid (550).
      glyph("Aacute", 0xc1, [], {
        advanceWidth: 400,
        components: [{ baseGlyph: "A", xOffset: 0, yOffset: 0 }],
        layers: {
          bold: { advanceWidth: 400, contours: [], anchors: [], components: [{ baseGlyph: "A", xOffset: 0, yOffset: 0 }] },
        },
      }),
      glyph("B", 0x42, [rect(0, 0, 100, 700)], {
        advanceWidth: 400,
        layers: {
          bold: { advanceWidth: 400, contours: [rect(0, 0, 300, 700)], anchors: [] },
        },
      }),
      // Bx: only Bx has a layer at mid (550); B must be interpolated to right edge 200.
      glyph("Bx", null, [], {
        advanceWidth: 400,
        components: [{ baseGlyph: "B", xOffset: 0, yOffset: 0 }],
        layers: {
          mid: { advanceWidth: 400, contours: [], anchors: [], components: [{ baseGlyph: "B", xOffset: 0, yOffset: 0 }] },
          bold: { advanceWidth: 400, contours: [], anchors: [], components: [{ baseGlyph: "B", xOffset: 0, yOffset: 0 }] },
        },
      }),
      // By: only By has a layer at mid (550) scaled to 90%; B must be 200 * 0.9 = 180.
      glyph("By", null, [], {
        advanceWidth: 400,
        components: [{ baseGlyph: "B", xOffset: 0, yOffset: 0 }],
        layers: {
          mid: { advanceWidth: 400, contours: [], anchors: [], components: [{ baseGlyph: "B", xOffset: 0, yOffset: 0, xScale: 0.9, yScale: 1 }] },
          bold: { advanceWidth: 400, contours: [], anchors: [], components: [{ baseGlyph: "B", xOffset: 0, yOffset: 0 }] },
        },
      }),
      // Nested composite referencing Aacute, sparse at mid.
      glyph("Nested", null, [], {
        advanceWidth: 400,
        components: [{ baseGlyph: "Aacute", xOffset: 10, yOffset: 0 }],
        layers: {
          bold: { advanceWidth: 400, contours: [], anchors: [], components: [{ baseGlyph: "Aacute", xOffset: 10, yOffset: 0 }] },
        },
      }),
    ]);
    p.kerning = [];
    p.axes = [{ tag: "wght", name: "Weight", min: 400, default: 400, max: 700 }];
    p.masters = [
      { id: "regular", name: "Regular", location: { wght: 400 }, metrics: p.metrics },
      { id: "mid", name: "Mid", location: { wght: 550 }, metrics: p.metrics },
      { id: "bold", name: "Bold", location: { wght: 700 }, metrics: p.metrics },
    ];
    const maxX = (g: { contours: GlyphContour[]; components?: { baseGlyph: string; xOffset: number; xScale?: number }[] }, glyphs: Record<string, typeof g>): number => {
      const xs: number[] = [];
      for (const c of g.contours) for (const n of c.nodes) xs.push(n.x);
      for (const comp of g.components ?? []) {
        const base = glyphs[comp.baseGlyph];
        if (base) xs.push(maxX(base, glyphs) * (comp.xScale ?? 1) + comp.xOffset);
      }
      return Math.max(...xs);
    };
    for (const [label, compile] of [["TTF", compileVariableTTF], ["OTF", compileVariableOTF]] as const) {
      const { bytes, report } = compile(p);
      assert.deepEqual([label, report.validation?.ok, report.validation?.errors ?? []], [label, true, []]);
      const { project: back } = readFont(bytes);
      const midMaster = back.masters.find((m) => Math.abs((m.location.wght ?? 0) - 550) < 1);
      assert.ok(midMaster, `${label}: expected mid master at 550`);
      const atMid = (name: string) => {
        const g = back.glyphs[name];
        const l = g.layers?.[midMaster.id];
        return l ?? g;
      };
      const midGlyphs = Object.fromEntries(Object.keys(back.glyphs).map((k) => [k, atMid(k)]));
      assert.ok(Math.abs(maxX(midGlyphs.A, midGlyphs) - 280) <= 1, `${label} A=${maxX(midGlyphs.A, midGlyphs)}`);
      assert.ok(Math.abs(maxX(midGlyphs.Aacute, midGlyphs) - 280) <= 1, `${label} Aacute=${maxX(midGlyphs.Aacute, midGlyphs)}`);
      assert.ok(Math.abs(maxX(midGlyphs.Bx, midGlyphs) - 200) <= 1, `${label} Bx=${maxX(midGlyphs.Bx, midGlyphs)}`);
      assert.ok(Math.abs(maxX(midGlyphs.By, midGlyphs) - 180) <= 1, `${label} By=${maxX(midGlyphs.By, midGlyphs)}`);
      assert.ok(Math.abs(maxX(midGlyphs.Nested, midGlyphs) - 290) <= 1, `${label} Nested=${maxX(midGlyphs.Nested, midGlyphs)}`);
    }
  });

  it("puts curved letters and the parts of parts into the masters that only a composite has", () => {
    const only = (width: number, contours: GlyphContour[]) => ({ advanceWidth: width, contours, anchors: [] });
    const refers = (baseGlyph: string, xScale?: number) => ({ advanceWidth: 600, contours: [], anchors: [], components: [{ baseGlyph, xOffset: 0, yOffset: 0, ...(xScale !== undefined && { xScale, yScale: 1 }) }] });
    const composite = (name: string, baseGlyph: string, layers: Record<string, ReturnType<typeof refers>>) => glyph(name, null, [], { components: refers(baseGlyph).components, layers });
    const p = project([
      // No drawing of its own in the middle: it has to come from between the others, as curves.
      glyph("O", 0x4f, [ellipse(200, 300, 100, 260)], { layers: { bold: only(600, [ellipse(200, 300, 180, 260)]) } }),
      composite("Oslash", "O", { mid: refers("O", 0.5), bold: refers("O") }),
      // The middle master of A counts for what is two composites away and drawn out for its scale.
      glyph("A", 0x41, [rect(0, 0, 200, 700)], { layers: { mid: only(600, [rect(0, 0, 280, 700)]), bold: only(600, [rect(0, 0, 300, 700)]) } }),
      composite("Aacute", "A", { bold: refers("A") }),
      composite("Awide", "Aacute", { bold: refers("Aacute", 1.5) }),
    ]);
    p.kerning = [];
    p.axes = [{ tag: "wght", name: "Weight", min: 400, default: 400, max: 700 }];
    p.masters = [["regular", 400], ["mid", 550], ["bold", 700]].map(([id, wght]) => ({ id: id as string, name: id as string, location: { wght: wght as number }, metrics: p.metrics }));
    for (const compile of [compileVariableTTF, compileVariableOTF]) {
      const { project: back } = readFont(compile(p).bytes);
      const mid = back.masters.find(({ location }) => Math.abs(location.wght - 550) < 1)!;
      const right = (name: string): number => {
        const { contours, components = [] } = back.glyphs[name].layers?.[mid.id] ?? back.glyphs[name];
        return Math.max(...contours.flatMap(({ nodes }) => nodes.map(({ x }) => x)), ...components.map(({ baseGlyph, xOffset, xScale = 1 }) => right(baseGlyph) * xScale + xOffset));
      };
      const [drawn] = back.glyphs.Oslash.layers![mid.id].contours;
      const [expected] = readFont((compile === compileVariableTTF ? compileTTF : compileOTF)(project([glyph("O", 0x4f, [ellipse(100, 300, 70, 260)])])).bytes).project.glyphs.O.contours;
      const places = (contour: GlyphContour) => contour.nodes.map(({ x, y }) => [Math.round(x / 4), Math.round(y / 4)]);
      assert.deepEqual(places(drawn), places(expected));
      assert.ok(Math.abs(right("Awide") - 280 * 1.25) <= 1, `Awide ends at ${right("Awide")}`);
    }
  });
});
