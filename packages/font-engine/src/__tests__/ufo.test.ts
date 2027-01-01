/** UFO and designspace sources: what a round trip keeps, what other editors write, and damaged files. */
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { compileTTF, readFont } from "@ductus/compiler";
import type { FontProject } from "@ductus/shared";
import { contourArea, generateFeatures, getKerningValue, instantiateProject, openFont, parseDesignspace, parseGlyphs, parseUfo, serializeGlyphs, serializeUfoSources, serializeUfoSourcesWithNotes, setUnitsPerEm } from "../index.js";
import { compileAllFormats, compileStaticFont, compileVariableFont, openFontFile, readDesignspace, readUfoDirectory, writeUfoSources } from "../node/index.js";
import { mayReadSource } from "../ufo/designspace.js";
import { fileSegment, ufoGlyphFileName } from "../ufo/names.js";
import { makeBaseProject, makeGlyph, needsGlifPen, needsUfoLib, python, randomNumbers, rectCCW } from "./helpers.js";

type Files = Map<string, string>;

const HEADER = '<?xml version="1.0" encoding="UTF-8"?>\n';

const glif = (name: string, body: string, attributes = "") => `${HEADER}<glyph name="${name}" format="2"${attributes}>${body}</glyph>`;

/** A UFO of glif files alone, as an editor other than Ductus may leave them. */
const ufoOf = (glyphs: Record<string, string>): Files => new Map(Object.entries(glyphs).map(([name, text]) => [`glyphs/${name}.glif`, text]));

/** A project whose default master is the second one. */
function twoMasters(names: [string, string] = ["Thin", "Regular"]): FontProject {
  const project = makeBaseProject({
    a: makeGlyph("a", 0x61, 500, [rectCCW(50, 0, 450, 700)]),
    b: makeGlyph("b", 0x62, 300, [], { layers: { thin: { advanceWidth: 200, contours: [], anchors: [], components: [] } } }),
  });
  const { metrics } = project;
  project.glyphs["a"].layers = { thin: { advanceWidth: 400, contours: [rectCCW(50, 0, 100, 700)], anchors: [], components: [] } };
  project.axes = [{ tag: "wght", name: "Weight", min: 100, default: 400, max: 400 }];
  project.masters = [
    { id: "thin", name: names[0], location: { wght: 100 }, metrics },
    { id: "regular", name: names[1], location: { wght: 400 }, metrics },
  ];
  return project;
}

/** What the compiled font says about the height of a line, table by table. */
function lineMetricsOf(project: FontProject): FontProject["metrics"] {
  return readFont(compileTTF(project).bytes).project.metrics;
}

/** A project's sources, read back as `readDesignspace` would. */
function roundTrip(project: FontProject): FontProject {
  const files = [...serializeUfoSources(project)];
  const ufos = new Map<string, Files>();
  for (const [name, text] of files.filter(([file]) => file.includes(".ufo/"))) {
    const slash = name.indexOf("/");
    const directory = name.slice(0, slash);
    ufos.set(directory, (ufos.get(directory) ?? new Map<string, string>()).set(name.slice(slash + 1), text));
  }
  return parseDesignspace(files.find(([file]) => file.endsWith(".designspace"))![1], ufos).project;
}

async function inTemporaryDirectory(run: (directory: string) => Promise<void>): Promise<void> {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "ductus-ufo-"));
  try {
    await run(directory);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
}

describe("UFO round trip", () => {
  it("keeps masters apart whose names give the same file name", () => {
    for (const names of [["Bold", "Bold"], ["Semi Bold", "Semi/Bold"], ["bold", "Bold"]] as [string, string][]) {
      const { masters, glyphs } = roundTrip(twoMasters(names));
      assert.equal(masters.length, 2);
      const widths = [glyphs["a"].advanceWidth, ...Object.values(glyphs["a"].layers ?? {}).map(({ advanceWidth }) => advanceWidth)];
      assert.deepEqual(widths.sort(), [400, 500], names.join());
    }
  });

  it("keeps the line gap", () => {
    const project = makeBaseProject({ a: makeGlyph("a", 0x61, 500, []) });
    project.metrics = { ...project.metrics, lineGap: 90 };
    project.masters = [{ ...project.masters[0], metrics: project.metrics }];
    assert.equal(roundTrip(project).metrics.lineGap, 90);
    assert.equal(roundTrip(makeBaseProject({})).metrics.lineGap, 0);
  });

  it("keeps separate hhea, typographic, and Win vertical metrics", () => {
    const project = makeBaseProject({ a: makeGlyph("a", 0x61, 500, []) });
    project.metrics = {
      ...project.metrics,
      ascender: 750,
      descender: -250,
      lineGap: 0,
      lines: {
        hhea: { ascender: 984, descender: -273, lineGap: 0 },
        win: { ascent: 1000, descent: 300 },
        useTypo: false,
      },
    };
    project.masters = [{ ...project.masters[0], metrics: project.metrics }];
    const back = roundTrip(project);
    assert.deepEqual(back.metrics.lines, project.metrics.lines);
  });

  it("keeps a line gap that only one of the tables has, in UFO and Glyphs files", () => {
    const base = makeBaseProject({ a: makeGlyph("a", 0x61, 500, []) });
    const withMetrics = (own: Partial<FontProject["metrics"]>): FontProject => {
      const metrics = { ...base.metrics, ...own };
      return { ...base, metrics, masters: [{ ...base.masters[0], metrics }] };
    };
    const { ascender, descender } = base.metrics;
    for (const own of [
      { lineGap: 0, lines: { hhea: { ascender, descender, lineGap: 67 } } },
      { lineGap: 307, lines: { hhea: { ascender: 905, descender: -212, lineGap: 0 }, useTypo: false } },
      { lineGap: 90 },
    ]) {
      const project = withMetrics(own);
      for (const back of [roundTrip(project), parseGlyphs(serializeGlyphs(project)).project]) {
        assert.equal(back.metrics.lineGap, own.lineGap);
        assert.deepEqual(back.metrics.lines, own.lines);
        assert.deepEqual(lineMetricsOf(back), lineMetricsOf(project));
      }
    }
  });

  it("lets the letters of an opened font stay higher than Windows shows, until one goes further", () => {
    const base = makeBaseProject({ a: makeGlyph("a", 0x61, 500, [rectCCW(50, -300, 450, 900)]), b: makeGlyph("b", 0x62, 500, [rectCCW(50, 0, 450, 500)]) });
    const metrics = { ...base.metrics, lines: { win: { ascent: 850, descent: 250 }, useTypo: false } };
    const project = { ...base, metrics, masters: [{ ...base.masters[0], metrics }] };
    const glyphsFile = serializeGlyphs(project);
    const files = new Map([...serializeUfoSources(project)].filter(([name]) => name.includes(".ufo/")).map(([name, content]) => [name.slice(name.indexOf(".ufo/") + 5), content]));
    const readers = { readBytes: () => new Uint8Array(), list: () => [...files.keys()], readText: (name: string) => (name.endsWith(".glyphs") ? glyphsFile : files.get(name.slice("T.ufo/".length))!) };
    for (const name of ["T.ufo", "T.glyphs"]) {
      const opened = openFont(name, readers).project;
      const windowsHeights = (own: FontProject) => {
        const { ascent, descent } = lineMetricsOf(own).lines!.win!;
        return [ascent, descent];
      };
      assert.deepEqual(windowsHeights(opened), [850, 250], name);
      const taller = { ...opened, glyphs: { ...opened.glyphs, b: { ...opened.glyphs.b, contours: [rectCCW(50, 0, 450, 1000)] } } };
      assert.deepEqual(windowsHeights(taller), [1000, 250], name);
      assert.deepEqual(windowsHeights(setUnitsPerEm(opened, 2000)), [1700, 500], name);
    }
  });

  it("finds a UFO whose file name has to be escaped in the designspace", async () => {
    await inTemporaryDirectory(async (directory) => {
      const { designspacePath, ufoDirs } = await writeUfoSources(twoMasters(), directory);
      await fs.rename(ufoDirs[0], path.join(directory, "R&D.ufo"));
      const xml = await fs.readFile(designspacePath, "utf8");
      await fs.writeFile(designspacePath, xml.replace(path.basename(ufoDirs[0]), "R&amp;D.ufo"));
      const { masters, glyphs } = await readDesignspace(designspacePath);
      assert.equal(masters.length, 2);
      assert.equal(Object.values(glyphs["a"].layers ?? {})[0]?.advanceWidth, 400);
    });
  });
});

describe("UFO sources of other editors", () => {
  it("reads character references and > in attributes and text", () => {
    const { glyphs } = parseUfo(ufoOf({ a: glif("a&gt;b", "<advance width='400'/><note>&#65;&#x130; &lt;&unknown; &#x110000;</note>", ' x="1>0"') }));
    assert.equal(glyphs["a>b"].advanceWidth, 400);
    assert.equal(glyphs["a>b"].note, "Aİ <&unknown; &#x110000;");
  });

  it("draws quadratic contours as fontTools does, with the on-curve points they leave out", needsGlifPen, () => {
    const random = randomNumbers(5);
    const contours = Array.from({ length: 200 }, (_, i) => {
      const point = (type = "") => `<point x="${Math.round(random() * 1000)}" y="${Math.round(random() * 1000)}"${type && ` type="${type}"`}/>`;
      const offCurves = () => Array.from({ length: Math.floor(random() * 4) }, () => point()).join("");
      if (i % 4 === 0) return `<contour>${point()}${point()}${point()}${offCurves()}</contour>`;
      const segments = Array.from({ length: 2 + Math.floor(random() * 3) }, () => {
        const kind = Math.floor(random() * 3);
        return kind === 0 ? point("line") : kind === 1 ? `${point()}${point()}${point("curve")}` : `${offCurves()}${point("qcurve")}`;
      });
      return `<contour>${segments.join("")}</contour>`;
    });
    const files = contours.map((contour) => glif("a", `<outline>${contour}</outline>`));
    const areas = python<number[]>(
      `
import json, sys
from fontTools.ufoLib.glifLib import readGlyphFromString
from fontTools.pens.areaPen import AreaPen
from fontTools.pens.pointPen import PointToSegmentPen
areas = []
for text in json.load(sys.stdin):
    pen = AreaPen()
    readGlyphFromString(text, None, PointToSegmentPen(pen))
    areas.append(pen.value)
print(json.dumps(areas))`,
      files
    );
    files.forEach((file, i) => {
      const [contour] = parseUfo(ufoOf({ a: file })).glyphs["a"].contours;
      const area = contourArea(contour);
      assert.ok(Math.abs(area - areas[i]) <= 1e-6 * Math.max(1, Math.abs(areas[i])), `${contours[i]}: ${area}, fontTools ${areas[i]}`);
    });
  });
});

describe("damaged UFO sources", () => {
  it("reads what is left without numbers that are not numbers", () => {
    const { glyphs } = parseUfo(
      ufoOf({
        a: glif("a", '<unicode hex="7FFFFFFF"/><unicode hex="61"/><advance width="wide"/><outline><component base="b" xScale="" yxScale="x"/></outline>'),
      })
    );
    assert.equal(glyphs["a"].unicode, 0x61);
    assert.equal(glyphs["a"].advanceWidth, 0);
    assert.deepEqual(glyphs["a"].components, [{ baseGlyph: "b", xOffset: 0, yOffset: 0, xScale: 1, yxScale: 0 }]);
  });

  it("does not take infinite metrics and kerning", () => {
    const plist = (body: string) => `${HEADER}<plist version="1.0"><dict>${body}</dict></plist>`;
    const files = ufoOf({ a: glif("a", ""), b: glif("b", "") });
    files.set("fontinfo.plist", plist("<key>unitsPerEm</key><real>1e999</real><key>ascender</key><real>-1e999</real><key>descender</key><integer/>"));
    files.set("kerning.plist", plist("<key>a</key><dict><key>a</key><real>1e999</real><key>b</key><integer>-20</integer></dict>"));
    const { metrics, kerning } = parseUfo(files);
    assert.deepEqual([metrics.unitsPerEm, metrics.ascender, metrics.descender], [1000, 800, -200]);
    assert.deepEqual(kerning.map(({ left, right, value }) => [left, right, value]), [["a", "b", -20]]);
  });

  it("reads any damaged file in short time and gives finite numbers, or says what is wrong", () => {
    const random = randomNumbers(17);
    const pick = <Item>(items: Item[]) => items[Math.floor(random() * items.length)];
    const sources = [...serializeUfoSources(twoMasters())];
    const designspace = sources.find(([name]) => name.endsWith(".designspace"))![1];
    const damage = (text: string) => {
      const [from, length] = [Math.floor(random() * text.length), Math.floor(random() * 40)];
      const filling = pick(["", "<", ">", '"', "&#x110000;", "1e999", "NaN", "-", "</glyph>", "<dict>", text.slice(from, from + length).repeat(2)]);
      return text.slice(0, from) + filling + text.slice(from + length);
    };
    const checkNumbers = (value: unknown, where: string) => {
      if (typeof value === "number") assert.ok(Number.isFinite(value), where);
      else if (value && typeof value === "object") for (const [key, item] of Object.entries(value)) checkNumbers(item, `${where}.${key}`);
    };
    const start = performance.now();
    for (let i = 0; i < 1500; i++) {
      const ufos = new Map<string, Files>();
      const broken = pick(sources)[0];
      for (const [name, text] of sources.filter(([file]) => file.includes(".ufo/"))) {
        const [directory] = name.split("/");
        const files = ufos.get(directory) ?? new Map<string, string>();
        ufos.set(directory, files.set(name.slice(directory.length + 1), name === broken ? damage(text) : text));
      }
      let project: FontProject;
      try {
        project = parseDesignspace(broken.endsWith(".designspace") ? damage(designspace) : designspace, ufos).project;
      } catch (error) {
        assert.match(String(error), /^Error: (Invalid designspace|Designspace contains)/, `case ${i}`);
        continue;
      }
      checkNumbers(project, `case ${i}`);
    }
    assert.ok(performance.now() - start < 30000);
  });
});

const take = ({ project, warnings }: { project: FontProject; warnings: string[] }, into: string[]) => {
  into.push(...warnings);
  return project;
};

describe("features of a UFO", () => {
  const sources = (project: FontProject) => {
    const ufos = new Map<string, Files>();
    let designspace = "";
    for (const [name, text] of serializeUfoSources(project)) {
      const [directory, ...rest] = name.split("/");
      if (rest.length === 0) designspace = text;
      else ufos.set(directory, (ufos.get(directory) ?? new Map<string, string>()).set(rest.join("/"), text));
    }
    return { designspace, ufos };
  };
  const family = () => {
    const project = twoMasters();
    project.kerning = [{ left: "a", right: "b", value: -50, exception: true }];
    project.masters = project.masters.map((master) => (master.id === "regular" ? master : { ...master, kerning: [{ left: "a", right: "b", value: -90, exception: true }] }));
    return project;
  };
  const handWritten = ({ features }: FontProject) => features.filter(({ enabled, autoGenerate }) => enabled && !autoGenerate).map(({ tag }) => tag);

  it("have the vertical kerning of every master", () => {
    const own = family();
    const vertical = (value: number) => [{ left: "a", right: "b", value, exception: true }];
    own.verticalText = true;
    own.verticalKerning = vertical(-30);
    own.masters = own.masters.map((master) => (master.id === "regular" ? master : { ...master, verticalKerning: vertical(-70) }));
    const { designspace, ufos } = sources(own);
    const { project } = parseDesignspace(designspace, ufos);
    assert.deepEqual([project.verticalKerning, project.masters.find(({ name }) => name === "Thin")?.verticalKerning], [vertical(-30), vertical(-70)]);
  });

  it("stay generated where the file still has their rules, also after a change to others", () => {
    const { designspace, ufos } = sources(family());
    for (const files of ufos.values()) files.set("features.fea", `${files.get("features.fea")}\nfeature ss01 { sub a by b; } ss01;\n`);
    const { project, warnings } = parseDesignspace(designspace, ufos);
    assert.deepEqual([handWritten(project), warnings], [["ss01"], []]);
  });

  it("come from the kerning where each master of another program has its own, and from the code where all share it", () => {
    const { designspace, ufos } = sources(family());
    [...ufos.values()].forEach((files, i) => {
      files.set("lib.plist", files.get("lib.plist")!.replace(/<key>com\.ductus\.features<\/key>\s*<string>[^<]*<\/string>/, ""));
      files.set("features.fea", `feature kern { pos a b -${i}0; } kern;`);
    });
    const { project, warnings } = parseDesignspace(designspace, ufos);
    assert.deepEqual([handWritten(project), warnings], [[], []]);
    for (const files of ufos.values()) files.set("features.fea", "feature kern { pos a b -7; } kern;");
    assert.deepEqual(handWritten(parseDesignspace(designspace, ufos).project), ["kern"]);
    for (const files of ufos.values()) files.set("features.fea", "feature kern {\n# Automatic Code\n} kern;");
    assert.deepEqual(handWritten(parseDesignspace(designspace, ufos).project), []);
  });
});

describe("external compilers", () => {
  it("get the default master, wherever it stands in the project", needsUfoLib, async () => {
    const project = twoMasters();
    // Something that the compiler of Ductus leaves out, and feaLib does not
    project.rawFeaHeader = "feature size {\n  parameters 100 0;\n} size;";
    await inTemporaryDirectory(async (directory) => {
      const results = await compileAllFormats(project, directory, ["ttf", "variable-ttf"], { externalForUnsupportedFeatures: true });
      assert.deepEqual(results.map(({ ok, compiler }) => [ok, compiler]), [[true, "fonttools"], [true, "fonttools"]], JSON.stringify(results));
      const widths = python<number[]>(
        `
import json, sys
from fontTools.ttLib import TTFont
print(json.dumps([TTFont(file).getGlyphSet()["a"].width for file in json.load(sys.stdin)]))`,
        results.map(({ outputPath }) => outputPath)
      );
      assert.deepEqual(widths, [500, 500]);
    });
  });
});

describe("license and exceptions in sources", () => {
  it("keeps what documents may do, PANOSE, and pairs without kerning", () => {
    const project: FontProject = {
      ...makeBaseProject({ A: makeGlyph("A", 0x41, 500, [rectCCW(50, 0, 450, 700)]), V: makeGlyph("V", 0x56, 500, [rectCCW(50, 0, 450, 700)]) }),
      embedding: 8,
      panose: [2, 11, 6, 4, 2, 2, 2, 2, 2, 4],
      kerningClasses: { left: { "@MMK_L_A": ["A"] }, right: { "@MMK_R_V": ["V"] } },
      kerning: [{ left: "@MMK_L_A", right: "@MMK_R_V", value: -40, exception: false }, { left: "A", right: "V", value: 0, exception: true }],
    };
    const files = [...serializeUfoSources(project)].filter(([name]) => name.includes(".ufo/")).map(([name, text]) => [name.slice(name.indexOf(".ufo/") + 5), text] as const);
    const back = parseUfo(new Map(files));
    assert.deepEqual([back.embedding, back.panose], [8, project.panose]);
    assert.match(files.find(([name]) => name === "features.fea")![1], /pos A V 0;/);
    assert.deepEqual(back.kerning.map(({ left, right, value }) => [left, right, value]).sort(), [["A", "V", 0], ["public.kern1.A", "public.kern2.V", -40]]);
  });
});

describe("vertical text in sources", () => {
  it("keeps heights and origins in UFO and Glyphs files", () => {
    const layer = { advanceWidth: 1000, contours: [rectCCW(50, 0, 950, 700)], anchors: [], components: [] };
    const base = makeBaseProject({ uni4E00: makeGlyph("uni4E00", 0x4e00, 1000, layer.contours, { advanceHeight: 900, verticalOrigin: 820 }), "uni4E00.vert": makeGlyph("uni4E00.vert", null, 1000, layer.contours) });
    const project: FontProject = { ...base, verticalText: true };
    const files = [...serializeUfoSources(project)].filter(([name]) => name.includes(".ufo/")).map(([name, text]) => [name.slice(name.indexOf(".ufo/") + 5), text] as const);
    const back = parseUfo(new Map(files));
    const app = parseGlyphs(serializeGlyphs(project)).project;
    for (const own of [back, app]) assert.deepEqual([own.verticalText, own.glyphs.uni4E00.advanceHeight, own.glyphs.uni4E00.verticalOrigin, own.glyphs["uni4E00.vert"].advanceHeight], [true, 900, 820, undefined]);
    assert.match(generateFeatures(project), /feature vert \{[^}]*sub uni4E00 by uni4E00\.vert;/);
  });

  it("reads masters from a folder beside that of the designspace, and nothing else out there", async () => {
    await inTemporaryDirectory(async (directory) => {
      const { designspacePath, ufoDirs } = await writeUfoSources(twoMasters(), path.join(directory, "masters"));
      const xml = await fs.readFile(designspacePath, "utf8");
      const moved = path.join(directory, "sources", "Font.designspace");
      await fs.mkdir(path.dirname(moved));
      await fs.writeFile(moved, ufoDirs.reduce((text, own) => text.replace(path.basename(own), `../masters/${path.basename(own)}`), xml));
      assert.equal((await readDesignspace(moved)).masters.length, 2);
      const { project, warnings } = openFontFile(moved);
      assert.deepEqual([project.masters.length, warnings], [2, []]);
    });
    const names = { "Bold.ufo": true, "../masters/Bold.ufo": true, "..\\masters\\Bold.ufo/": true, "/etc/Bold.ufo": false, "C:\\Bold.ufo": false, "\\\\server\\Bold.ufo": false, "../..": false, "../.ufo": false, "../notes": false };
    for (const [name, isAllowed] of Object.entries(names)) assert.equal(mayReadSource(name), isAllowed, name);
  });

  it("rejects designspace sources outside their folder and prototype entities", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "ductus-ds-safe-"));
    try {
      const ds = path.join(dir, "Test.designspace");
      await fs.writeFile(ds, `${HEADER}<designspace format="5.0"><sources><source filename="../outside"/></sources></designspace>`);
      await assert.rejects(() => readDesignspace(ds), /escapes its folder/);
      const safe = parseUfo(new Map([
        ["fontinfo.plist", `${HEADER}<plist version="1.0"><dict><key>familyName</key><string>&toString;</string><key>__proto__</key><string>x</string></dict></plist>`],
        ["glyphs/contents.plist", `${HEADER}<plist version="1.0"><dict/></plist>`],
      ]));
      assert.equal(safe.familyName, "&toString;");
      assert.equal(({} as Record<string, unknown>).toString, Object.prototype.toString);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it("reads intermediate layers and rules from a designspace, warning on missing layers and complex rules", () => {
    const plist = (body: string) => `${HEADER}<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0">${body}</plist>`;
    const reg: Files = new Map([
      ["fontinfo.plist", plist("<dict><key>familyName</key><string>T</string><key>styleName</key><string>Regular</string></dict>")],
      ["layercontents.plist", plist("<array><array><string>public.default</string><string>glyphs</string></array><array><string>{500}</string><string>glyphs.mid</string></array></array>")],
      ["glyphs/contents.plist", plist("<dict><key>I</key><string>I_.glif</string><key>dollar</key><string>dollar.glif</string><key>dollar.alt</key><string>dollar.alt.glif</string></dict>")],
      ["glyphs/I_.glif", glif("I", '<advance width="200"/>')],
      ["glyphs/dollar.glif", glif("dollar", '<advance width="500"/>')],
      ["glyphs/dollar.alt.glif", glif("dollar.alt", '<advance width="480"/>')],
      ["glyphs.mid/contents.plist", plist("<dict><key>I</key><string>I_.glif</string></dict>")],
      ["glyphs.mid/I_.glif", glif("I", '<advance width="350"/>')],
    ]);
    const bold: Files = new Map([
      ["fontinfo.plist", plist("<dict><key>familyName</key><string>T</string><key>styleName</key><string>Bold</string></dict>")],
      ["glyphs/contents.plist", plist("<dict><key>I</key><string>I_.glif</string><key>dollar</key><string>dollar.glif</string><key>dollar.alt</key><string>dollar.alt.glif</string></dict>")],
      ["glyphs/I_.glif", glif("I", '<advance width="400"/>')],
      ["glyphs/dollar.glif", glif("dollar", '<advance width="520"/>')],
      ["glyphs/dollar.alt.glif", glif("dollar.alt", '<advance width="500"/>')],
    ]);
    const ds = `${HEADER}<designspace format="5.0">
      <axes><axis tag="wght" name="Weight" minimum="400" default="400" maximum="900"/></axes>
      <sources>
        <source filename="T-Regular.ufo" name="regular"><location><dimension name="Weight" xvalue="400"/></location></source>
        <source filename="T-Regular.ufo" name="mid" layer="{500}"><location><dimension name="Weight" xvalue="650"/></location></source>
        <source filename="T-Regular.ufo" name="gone" layer="{missing}"><location><dimension name="Weight" xvalue="700"/></location></source>
        <source filename="T-Bold.ufo" name="bold"><location><dimension name="Weight" xvalue="900"/></location></source>
      </sources>
      <rules>
        <rule name="dollarSimple"><conditionset><condition name="Weight" minimum="700"/></conditionset><sub name="dollar" with="dollar.alt"/></rule>
        <rule name="dollarBounded"><conditionset><condition name="Weight" minimum="500" maximum="700"/></conditionset><sub name="dollar" with="dollar.alt"/></rule>
      </rules>
    </designspace>`;
    const { project, warnings } = parseDesignspace(ds, new Map([["T-Regular.ufo", reg], ["T-Bold.ufo", bold]]));
    assert.deepEqual(project.masters.map((m) => [m.id, m.location.wght]), [["regular", 400], ["mid", 650], ["bold", 900]]);
    assert.equal(project.glyphs.I.advanceWidth, 200);
    assert.equal(project.glyphs.I.layers?.mid?.advanceWidth, 350);
    assert.equal(project.glyphs.I.layers?.bold?.advanceWidth, 400);
    assert.equal(project.masters[1].kerning, undefined);
    assert.equal(project.glyphs.dollar.layers?.mid, undefined);
    assert.ok(project.glyphs["dollar.wght700"], "expected simple rule to create dollar.wght700");
    assert.ok(warnings.some((w) => w.includes("{missing}")));
    assert.ok(project.rawFeaHeader?.includes("wght 500 700;"), project.rawFeaHeader);
    assert.ok(project.rawFeaHeader?.includes("sub dollar by dollar.alt;"), project.rawFeaHeader);
  });

  it("warns on unsupported UFO data and round-trips description, weightClass, markColor, and skipExportGlyphs", () => {
    const plist = (body: string) => `${HEADER}<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0">${body}</plist>`;
    const files: Files = new Map([
      ["fontinfo.plist", plist("<dict><key>familyName</key><string>WarnTest</string><key>styleName</key><string>Regular</string><key>openTypeOS2WeightClass</key><integer>350</integer><key>openTypeNameDescription</key><string>Sample description</string><key>guidelines</key><array><dict><key>y</key><integer>500</integer></dict></array></dict>")],
      ["layercontents.plist", plist("<array><array><string>public.default</string><string>glyphs</string></array><array><string>background</string><string>glyphs.background</string></array></array>")],
      ["groups.plist", plist("<dict><key>uppercase</key><array><string>A</string></array></dict>")],
      ["lib.plist", plist("<dict><key>public.glyphOrder</key><array><string>A</string><string>part</string></array><key>public.skipExportGlyphs</key><array><string>part</string></array><key>org.other.tool</key><string>x</string></dict>")],
      ["features.fea", "include(common.fea);\n"],
      ["glyphs/contents.plist", plist("<dict><key>A</key><string>A_.glif</string><key>part</key><string>part.glif</string></dict>")],
      ["glyphs/A_.glif", glif("A", '<advance width="500"/><guideline y="700"/><lib><dict><key>public.markColor</key><string>0.839,0.537,0.227,1</string></dict></lib>')],
      ["glyphs/part.glif", glif("part", '<advance width="200"/>')],
    ]);
    const warnings: string[] = [];
    const project = parseUfo(files, { warnings });
    assert.equal(project.weightClass, 350);
    assert.equal(project.description, "Sample description");
    assert.equal(project.glyphs.A.label, 1);
    assert.equal(project.glyphs.part.export, false);
    assert.deepEqual(
      warnings.sort(),
      [
        "Data of other tools",
        "Groups besides kerning classes: uppercase",
        "Guidelines",
        "Included feature files: common.fea",
        "Layers besides the default one: background",
      ]
    );

    const out = [...serializeUfoSources(project)]
      .filter(([name]) => name.includes(".ufo/"))
      .map(([name, text]) => [name.slice(name.indexOf(".ufo/") + 5), text] as const);
    const back = parseUfo(new Map(out));
    assert.equal(back.weightClass, 350);
    assert.equal(back.description, "Sample description");
    assert.equal(back.glyphs.A.label, 1);
    assert.equal(back.glyphs.part.export, false);
  });

  const plist = (body: string) => `${HEADER}<plist version="1.0">${body}</plist>`;
  const dict = (entries: Record<string, string>) => plist(`<dict>${Object.entries(entries).map(([key, value]) => `<key>${key}</key>${value}`).join("")}</dict>`);
  const text = (value: string) => `<string>${value}</string>`;
  /** A UFO with these entries in fontinfo.plist, whose default layer has the name that programs before UFO 3 gave it. */
  const source = (style: string, info: Record<string, string>, widths: Record<string, number>): Files =>
    new Map([
      ["fontinfo.plist", dict({ familyName: text("T"), styleName: text(style), ...info })],
      ["layercontents.plist", plist("<array><array><string>foreground</string><string>glyphs</string></array><array><string>{650}</string><string>glyphs.mid</string></array></array>")],
      ...Object.entries(widths).map(([name, width]) => [`glyphs/${name}.glif`, glif(name, `<advance width="${width}"/>`)] as const),
      ["glyphs.mid/I.glif", glif("I", '<advance width="350"/>')],
    ]);
  const designspaceOf = (axis: string, rules = "") => `${HEADER}<designspace format="5.0"><axes>${axis}</axes><sources>
    <source filename="R.ufo" name="regular" layer="foreground"><location><dimension name="Own" xvalue="400"/></location></source>
    <source filename="R.ufo" name="mid" layer="{650}"><location><dimension name="Own" xvalue="650"/></location></source>
    <source filename="B.ufo" name="bold"><location><dimension name="Own" xvalue="900"/></location></source>
  </sources><rules>${rules}</rules></designspace>`;
  const WEIGHT = '<axis tag="wght" name="Own" minimum="400" default="400" maximum="900"/>';
  const height = (value: number) => ({ ascender: `<integer>${value}</integer>` });
  const both = (regular: Record<string, string> = {}, bold: Record<string, string> = {}) =>
    new Map([["R.ufo", source("Regular", regular, { I: 200, "I.alt": 210 })], ["B.ufo", source("Bold", bold, { I: 400, "I.alt": 410 })]]);

  it("knows the default layer by its folder, and puts the line heights of a layer between those of its neighbors", () => {
    const { project, warnings } = parseDesignspace(designspaceOf(WEIGHT), both(height(700), height(800)));
    assert.deepEqual(project.masters.map(({ id, metrics }) => [id, metrics.ascender]), [["regular", 700], ["mid", 750], ["bold", 800]]);
    assert.deepEqual([project.glyphs.I.advanceWidth, project.glyphs.I.layers?.mid.advanceWidth, project.glyphs.I.layers?.bold.advanceWidth], [200, 350, 400]);
    // The layer of the second UFO is one that nothing reads
    assert.deepEqual(warnings, ["Layers besides the default one: {650}"]);
  });

  it("gives every master the weight of its place, and no style that of another one", () => {
    const weight = (value: number) => ({ openTypeOS2WeightClass: `<integer>${value}</integer>` });
    const { project } = parseDesignspace(designspaceOf(WEIGHT), both(weight(400), weight(900)));
    assert.equal(project.weightClass, undefined);
    const weights = [...serializeUfoSources({ ...project, weightClass: 380 })].flatMap(([name, content]) => (name.endsWith("fontinfo.plist") ? [Number(/WeightClass<\/key>\s*<integer>(\d+)/.exec(content)?.[1])] : []));
    assert.deepEqual(weights, [380, 650, 900]);
    const bold = parseUfo(source("Bold", weight(700), { I: 400 }));
    assert.equal(bold.weightClass, undefined);
    assert.equal(parseUfo(source("Bold", weight(720), { I: 400 })).weightClass, 720);
  });

  it("translates complex designspace rules to FEA conditionsets and warns when glyph name collides", () => {
    const rule = (name: string, minimum: number, by = "I.alt") => `<rule name="${name}"><conditionset><condition name="Own" minimum="${minimum}"/></conditionset><sub name="I" with="${by}"/></rule>`;
    const read = (axis: string, rules: string) => parseDesignspace(designspaceOf(axis, rules), both());
    const fine = read(WEIGHT, rule("fine", 700) + rule("half", 700.5) + rule("always", 400) + rule("taken", 700));
    assert.deepEqual(fine.warnings.filter((warning) => warning.includes("rule")), ["Designspace rule 'taken' was not read"]);
    assert.deepEqual(Object.keys(fine.project.glyphs).filter((name) => name.includes("wght")), ["I.wght700"]);
    assert.ok(fine.project.rawFeaHeader?.includes("wght 700.5 900;"));
    assert.ok(fine.project.rawFeaHeader?.includes("wght 400 900;"));
    const slanted = read('<axis tag="slnt" name="Own" minimum="-900" default="400" maximum="900"/>', rule("slanted", -10));
    assert.ok(slanted.project.rawFeaHeader?.includes("slnt -10 900;"));
  });

  it("says that a color was left out which no label comes close to", () => {
    const files = source("Regular", {}, {});
    const colored = (color: string) => {
      const warnings: string[] = [];
      parseUfo(new Map([...files, ["layercontents.plist", ""], ["glyphs/A.glif", glif("A", `<lib><dict><key>public.markColor</key><string>${color}</string></dict></lib>`)]]), { warnings });
      return warnings;
    };
    assert.deepEqual(colored("0.36,0.62,0.39,1"), []);
    assert.deepEqual(colored("1,0,1,1"), ["Colors of glyphs that no label comes close to"]);
  });

  it("escapes Windows reserved device names in glyph file names, segments, and UFO round-trips", () => {
    const cases: [string, string][] = [
      ["nul", "_nul.glif"],
      ["con", "_con.glif"],
      ["aux", "_aux.glif"],
      ["prn", "_prn.glif"],
      ["com1", "_com1.glif"],
      ["lpt9", "_lpt9.glif"],
      ["con.alt", "_con.alt.glif"],
      ["aux.sc", "_aux.sc.glif"],
      ["a.con", "a._con.glif"],
      ["CON", "C_O_N_.glif"],
      ["com0", "com0.glif"],
    ];
    for (const [input, expected] of cases) {
      assert.equal(ufoGlyphFileName(input), expected, input);
    }
    assert.equal(fileSegment("CON"), "_CON");
    assert.equal(fileSegment("aux"), "_aux");
    assert.equal(fileSegment("MyFont"), "MyFont");

    const project: FontProject = {
      ...makeBaseProject({
        nul: makeGlyph("nul", 0x0000, 0, []),
        con: makeGlyph("con", null, 500, [rectCCW(50, 0, 450, 700)]),
        "con.alt": makeGlyph("con.alt", null, 520, [rectCCW(50, 0, 470, 700)]),
      }),
      familyName: "CON",
    };
    const serialized = serializeUfoSources(project);
    const keys = [...serialized.keys()];
    assert.ok(keys.some((k) => k.endsWith("/_nul.glif")));
    assert.ok(keys.some((k) => k.endsWith("/_con.glif")));
    assert.ok(keys.some((k) => k.endsWith("/_con.alt.glif")));
    assert.ok(!keys.some((k) => /\/(nul|con|con\.alt)\.glif$/.test(k)));
    assert.ok(keys.some((k) => k.startsWith("_CON-")));

    const ufoFiles: Files = new Map(
      [...serialized]
        .filter(([name]) => name.includes(".ufo/"))
        .map(([name, value]) => [name.slice(name.indexOf(".ufo/") + 5), value])
    );
    const back = parseUfo(ufoFiles);
    assert.equal(back.glyphs.nul.advanceWidth, 0);
    assert.equal(back.glyphs.con.advanceWidth, 500);
    assert.equal(back.glyphs["con.alt"].advanceWidth, 520);
  });

  it("rejects deeply nested plists and unclosed XML constructs quickly", () => {
    const deepPlist = `${"<array>".repeat(500)}<string>x</string>${"</array>".repeat(500)}`;
    assert.throws(() => parseUfo(new Map([["fontinfo.plist", deepPlist]])));

    const start = performance.now();
    const unclosed = `<?xml ${"a".repeat(20_000)}`;
    assert.equal(parseUfo(new Map([["fontinfo.plist", unclosed]])).familyName, "Untitled");
    const unclosedComment = `<glyph name="A"><!--${"x".repeat(20_000)}`;
    assert.doesNotThrow(() => parseUfo(new Map([["glyphs/contents.plist", `<plist><dict><key>A</key><string>A.glif</string></dict></plist>`], ["glyphs/A.glif", unclosedComment]])));
    assert.ok(performance.now() - start < 2000);
  });

  it("preserves non-default glyphs, vertical metrics, and reports designspace differences", () => {
    const base = makeBaseProject({
      A: { ...makeGlyph("A", 0x41, 600, [rectCCW(50, 0, 550, 700)]), advanceHeight: 1000, verticalOrigin: 880 },
    });
    const bold: FontProject = {
      ...base,
      styleName: "Bold",
      metrics: { ...base.metrics, unitsPerEm: 2000 },
      masters: [{ ...base.masters[0], metrics: { ...base.masters[0].metrics, unitsPerEm: 2000 } }],
      glyphs: {
        A: { ...makeGlyph("A", 0x42, 650, [rectCCW(50, 0, 600, 700)]), advanceHeight: 1200, verticalOrigin: 950, export: false },
        B: { ...makeGlyph("B", 0x42, 600, [rectCCW(50, 0, 550, 700)]) },
      },
      kerningClasses: { left: { "@MMK_L_A": ["A", "B"] }, right: {} },
    };
    const toUfo = (p: FontProject) => {
      const files = new Map<string, string>();
      for (const [k, v] of serializeUfoSources(p)) {
        const slash = k.indexOf("/");
        if (slash > 0) files.set(k.slice(slash + 1), v);
      }
      return files;
    };
    const ds = `<?xml version="1.0" encoding="UTF-8"?>
<designspace format="5.0">
  <axes><axis tag="wght" name="Weight" minimum="400" default="400" maximum="700"/></axes>
  <sources>
    <source filename="Regular.ufo" name="m"><info copy="1"/><location><dimension name="Weight" xvalue="400"/></location></source>
    <source filename="Bold.ufo" name="m"><location><dimension name="Weight" xvalue="700"/></location></source>
    <source filename="Missing.ufo" name="miss"><location><dimension name="Weight" xvalue="550"/></location></source>
  </sources>
  <variable-fonts><variable-font name="VF"/></variable-fonts>
</designspace>`;
    const { project, warnings } = parseDesignspace(ds, new Map([["Regular.ufo", toUfo(base)], ["Bold.ufo", toUfo(bold)]]));
    // Non-default-only glyph B preserved in project and glyphOrder.
    assert.ok(project.glyphs.B, "glyph B from Bold UFO must be preserved");
    assert.ok(project.glyphOrder?.includes("B"));
    // Duplicate source IDs deduplicated.
    assert.equal(new Set(project.masters.map((m) => m.id)).size, 2);
    const boldMaster = project.masters.find((m) => m.location.wght === 700)!;
    // Vertical metrics preserved per master.
    assert.equal(project.glyphs.A.advanceHeight, 1000);
    assert.equal(project.glyphs.A.verticalOrigin, 880);
    assert.equal(project.glyphs.A.layers?.[boldMaster.id]?.advanceHeight, 1200);
    assert.equal(project.glyphs.A.layers?.[boldMaster.id]?.verticalOrigin, 950);
    // Warnings reported for every difference.
    const joined = warnings.join("\n");
    assert.match(joined, /Missing\.ufo/);
    assert.match(joined, /Glyphs present only in 'Bold\.ufo'/);
    assert.match(joined, /unitsPerEm 2000/);
    assert.match(joined, /different Unicode code point/);
    assert.match(joined, /different export flag/);
    assert.match(joined, /variable-fonts/);
    assert.ok(Object.keys(project.kerningClasses.left).length > 0);
  });

  it("expands safe relative include() feature files and warns on missing or escaping paths", () => {
    const plist = (body: string) => `${HEADER}<plist version="1.0">${body}</plist>`;
    const files: Files = new Map([
      ["fontinfo.plist", plist("<dict><key>familyName</key><string>IncTest</string><key>styleName</key><string>Regular</string></dict>")],
      ["glyphs/contents.plist", plist("<dict><key>A</key><string>A_.glif</string><key>B</key><string>B_.glif</string></dict>")],
      ["glyphs/A_.glif", glif("A", '<advance width="500"/>')],
      ["glyphs/B_.glif", glif("B", '<advance width="500"/>')],
      ["features.fea", "include(shared/common.fea);\nfeature liga {\n  sub A B by A;\n} liga;\n"],
      ["shared/common.fea", "include(nested.fea);\n"],
      ["shared/nested.fea", "@base = [A B];\n"],
    ]);
    const warnings: string[] = [];
    const ok = parseUfo(files, { warnings });
    assert.deepEqual(warnings, []);
    assert.match(ok.rawFeaHeader ?? "", /@base = \[A B\];/);

    const escaping: Files = new Map([...files, ["features.fea", "include(../secret.fea);\n"], ["secret.fea", "@bad = [A];\n"]]);
    const escapeWarnings: string[] = [];
    const bad = parseUfo(escaping, { warnings: escapeWarnings });
    assert.ok(escapeWarnings.includes("Included feature files: ../secret.fea"));
    assert.doesNotMatch(bad.rawFeaHeader ?? "", /@bad/);
  });

  it("includes a file wherever the statement stands, not from a comment, and does not grow without end", () => {
    const base = ufoOf({ A: glif("A", '<advance width="500"/>') });
    const files: Files = new Map([...base, ["features.fea", "# include(gone.fea);\nfeature liga { include(rules.fea) } liga;\n"], ["rules.fea", "sub A by A;"]]);
    const warnings: string[] = [];
    const { rawFeaHeader, features } = parseUfo(files, { warnings });
    assert.deepEqual(warnings, []);
    assert.match(`${rawFeaHeader} ${features.map(({ code }) => code).join(" ")}`, /sub A by A;/);

    // Each file names the next one twice: 2 to the power of 40 lines
    const growing: Files = new Map([...base, ["features.fea", "include(0.fea);"], ...Array.from({ length: 40 }, (_, i) => [`${i}.fea`, `include(${i + 1}.fea);\ninclude(${i + 1}.fea);\n`] as const)]);
    const more: string[] = [];
    parseUfo(growing, { warnings: more });
    assert.ok(more.some((text) => text.startsWith("Included feature files: ")), more.join());
  });

  it("round-trips public.unicodeVariationSequences in lib.plist", () => {
    const project = makeBaseProject({
      uni845B: makeGlyph("uni845B", 0x845b, 500, [rectCCW(0, 0, 500, 700)]),
      "uni845B.v1": makeGlyph("uni845B.v1", null, 520, [rectCCW(0, 0, 520, 720)]),
    });
    project.variationSequences = [
      { base: 0x845b, selector: 0xe0100 },
      { base: 0x845b, selector: 0xe0101, glyph: "uni845B.v1" },
    ];
    const files = [...serializeUfoSources(project)]
      .filter(([name]) => name.includes(".ufo/"))
      .map(([name, text]) => [name.slice(name.indexOf(".ufo/") + 5), text] as const);
    const warnings: string[] = [];
    const back = parseUfo(new Map(files), { warnings });
    assert.deepEqual(warnings, []);
    assert.deepEqual(back.variationSequences, project.variationSequences);
  });

  it("opens masters that differ in their letters and kerning groups, and exports what the default one has", () => {
    const only = (name: string, letters: FontProject["glyphs"], left: Record<string, string[]>, kerning: [string, number][]) => {
      const project = makeBaseProject(letters);
      project.styleName = name;
      project.kerningClasses = { left, right: {} };
      project.kerning = kerning.map(([group, value]) => ({ left: group, right: "V", value }));
      const files = [...serializeUfoSources(project)].filter(([file]) => file.includes(".ufo/"));
      return new Map(files.map(([file, text]) => [file.slice(file.indexOf(".ufo/") + 5), text]));
    };
    const letters = (width: number, ...names: string[]) => Object.fromEntries(names.map((name) => [name, makeGlyph(name, name.codePointAt(0)!, width, [rectCCW(0, 0, width - 100, 700)])]));
    const regular = only("Regular", letters(500, "A", "O", "V"), { "public.kern1.A": ["A", "O"] }, [["public.kern1.A", -10]]);
    const bold = only("Bold", letters(600, "A", "B", "O", "V"), { "public.kern1.A": ["A", "B"], "public.kern1.O": ["O"] }, [["public.kern1.A", -40], ["public.kern1.O", -90]]);
    const source = (file: string, wght: number, more = "") => `<source filename="${file}.ufo" name="${file}" stylename="${file}">${more}<location><dimension name="Weight" xvalue="${wght}"/></location></source>`;
    const xml = `${HEADER}<designspace format="5.0"><axes><axis tag="wght" name="Weight" minimum="400" maximum="700" default="400"/></axes><sources>${source("Regular", 400)}${source("Bold", 700, '<info copy="1"/>')}</sources></designspace>`;
    const { project, warnings } = parseDesignspace(xml, new Map([["Regular.ufo", regular], ["Bold.ufo", bold]]));
    assert.equal(project.activeMasterId, "Regular", "the font is where its axis is at the default");
    assert.ok(warnings.some((text) => text.includes("B") && text.includes("Bold.ufo")) && warnings.some((text) => /split/.test(text)));
    const kerned = (wght: number) => ["A", "O"].map((name) => getKerningValue(instantiateProject(project, { wght }), name, "V").value);
    assert.deepEqual([kerned(400), kerned(700)], [[-10, -10], [-40, -90]]);
    const members = Object.values(project.kerningClasses.left).flat();
    assert.equal(new Set(members).size, members.length, "no letter is in two groups");

    // Bold has a letter that the font cannot have yet: it is left out, and not a blank with its code point
    const variable = compileVariableFont(project);
    assert.ok(!readFont(variable.bytes).project.glyphs.B && variable.report.warnings.some((text) => /default master does not have them: B/.test(text)));
    const drawn = (wght: number) => readFont(compileStaticFont(instantiateProject(project, { wght }), "ttf").bytes).project.glyphs.B?.contours.length;
    assert.deepEqual([drawn(400), drawn(550), drawn(700)], [undefined, undefined, 1]);
    const again = serializeUfoSources(project);
    assert.deepEqual([...again.keys()].filter((file) => /B_\.glif/.test(file)).map((file) => /Bold/.test(file)), [true]);
  });

  it("round-trips public.openTypeCategories and warns when designspace masters disagree", () => {
    const project = makeBaseProject({
      acutecomb: makeGlyph("acutecomb", 0x0301, 500, [rectCCW(100, 600, 300, 750)], { category: "base" }),
      f_i: makeGlyph("f_i", null, 550, [rectCCW(0, 0, 450, 700)], { category: "ligature" }),
    });
    const ufoFiles = new Map(
      [...serializeUfoSources(project)]
        .filter(([file]) => file.includes(".ufo/"))
        .map(([file, text]) => [file.slice(file.indexOf(".ufo/") + 5), text])
    );
    const warnings: string[] = [];
    const back = parseUfo(ufoFiles, { warnings });
    assert.deepEqual(warnings, []);
    assert.equal(back.glyphs.acutecomb.category, "base");
    assert.equal(back.glyphs.f_i.category, "ligature");

    const boldProject = makeBaseProject({
      acutecomb: makeGlyph("acutecomb", 0x0301, 500, [rectCCW(100, 600, 300, 750)], { category: "mark" }),
      f_i: makeGlyph("f_i", null, 550, [rectCCW(0, 0, 450, 700)], { category: "ligature" }),
    });
    boldProject.styleName = "Bold";
    const boldFiles = new Map(
      [...serializeUfoSources(boldProject)]
        .filter(([file]) => file.includes(".ufo/"))
        .map(([file, text]) => [file.slice(file.indexOf(".ufo/") + 5), text])
    );
    const source = (file: string, wght: number, more = "") => `<source filename="${file}.ufo" name="${file}" stylename="${file}">${more}<location><dimension name="Weight" xvalue="${wght}"/></location></source>`;
    const xml = `${HEADER}<designspace format="5.0"><axes><axis tag="wght" name="Weight" minimum="400" maximum="700" default="400"/></axes><sources>${source("Regular", 400)}${source("Bold", 700, '<info copy="1"/>')}</sources></designspace>`;
    const ds = parseDesignspace(xml, new Map([["Regular.ufo", ufoFiles], ["Bold.ufo", boldFiles]]));
    assert.ok(ds.warnings.some((text) => text.includes("acutecomb") && /category/.test(text)));
  });

  it("round-trips underline, strikeout, sub/superscript, familyClass, and OS/2 ranges in UFO", () => {
    const project = makeBaseProject({ A: makeGlyph("A", 0x41, 600, [rectCCW(0, 0, 500, 700)]) });
    project.metrics.underlinePosition = -67;
    project.metrics.underlineThickness = 150;
    project.metrics.strikeoutPosition = 320;
    project.metrics.strikeoutSize = 70;
    project.metrics.superscriptXSize = 700;
    project.masters[0].metrics = { ...project.metrics };
    project.familyClass = 2053;
    project.unicodeRanges = [0, 7];
    project.codePageRanges = [0, 62];
    const files = new Map(
      [...serializeUfoSources(project)]
        .filter(([file]) => file.includes(".ufo/"))
        .map(([file, text]) => [file.slice(file.indexOf(".ufo/") + 5), text])
    );
    const back = parseUfo(files);
    assert.equal(back.metrics.underlinePosition, -67);
    assert.equal(back.metrics.underlineThickness, 150);
    assert.equal(back.metrics.strikeoutPosition, 320);
    assert.equal(back.metrics.strikeoutSize, 70);
    assert.equal(back.metrics.superscriptXSize, 700);
    assert.equal(back.familyClass, 2053);
    assert.deepEqual(back.unicodeRanges, [0, 7]);
    assert.deepEqual(back.codePageRanges, [0, 62]);
  });

  it("round-trips localized names in UFO openTypeNameRecords", () => {
    const project = makeBaseProject({ A: makeGlyph("A", 0x41, 600, [rectCCW(0, 0, 500, 700)]) });
    project.localizedNames = [
      { nameID: 1, language: "ja", value: "IPAゴシック" },
      { nameID: 1, language: "zh-Hant", value: "文泉驛正黑" },
      { nameID: 1, language: "tr", value: "Kesit Şık" },
    ];
    const files = new Map(
      [...serializeUfoSources(project)]
        .filter(([file]) => file.includes(".ufo/"))
        .map(([file, text]) => [file.slice(file.indexOf(".ufo/") + 5), text])
    );
    const back = parseUfo(files);
    assert.deepEqual(back.localizedNames, project.localizedNames);
  });

  it("round-trips localized axis, family, and style names in designspace", () => {
    const project = twoMasters();
    project.localizedNames = [
      { nameID: 1, language: "ja", value: "IPAゴシック" },
      { nameID: 2, language: "ja", value: "レギュラー" },
    ];
    project.axes = [{ ...project.axes[0], localizedNames: { ja: "ウェイト", tr: "Ağırlık" } }];
    project.instances = [
      { name: "Medium", localizedNames: { ja: "ミディアム" }, location: { wght: 300 } },
    ];
    const files = serializeUfoSources(project);
    const dsXml = [...files.entries()].find(([name]) => name.endsWith(".designspace"))![1];
    assert.ok(dsXml.includes('<labelname xml:lang="ja">ウェイト</labelname>'));
    assert.ok(dsXml.includes('<localisedfamilyname xml:lang="ja">IPAゴシック</localisedfamilyname>'));
    assert.ok(dsXml.includes('<localisedstylename xml:lang="ja">ミディアム</localisedstylename>'));
    const back = roundTrip(project);
    assert.deepEqual(back.axes[0].localizedNames, { ja: "ウェイト", tr: "Ağırlık" });
    assert.deepEqual(back.instances?.[0].localizedNames, { ja: "ミディアム" });
    assert.deepEqual(back.localizedNames, project.localizedNames);
  });

  it("reads feature files beside a UFO and a designspace, and none further away than their sources may be", async () => {
    await inTemporaryDirectory(async (directory) => {
      const family = path.join(directory, "all", "family", "sources");
      const { designspacePath, ufoDirs } = await writeUfoSources(twoMasters(), family);
      const write = (place: string, text: string) => fs.writeFile(path.join(family, place), text, "utf8");
      await write("shared.fea", "include(more/salt.fea);\nfeature smcp { sub a by b; } smcp;\n"); // counts from itself, or from the UFO
      await fs.mkdir(path.join(family, "more"));
      await write("more/salt.fea", "feature salt { sub a by b; } salt;\n");
      await write("../above.fea", "feature titl { sub a by b; } titl;\n");
      await write("../../../secret.fea", "feature hist { sub a by b; } hist;\n");
      await write("../../../notes.txt", "feature swsh { sub a by b; } swsh;\n");
      await fs.symlink("../../../secret.fea", path.join(family, "link.fea"));
      await fs.symlink("more/../../../../notes.txt", path.join(family, "text.fea"));
      const includes = ["../shared.fea", "../../above.fea", "../../../../secret.fea", "../link.fea", "../text.fea", path.join(directory, "secret.fea")];
      for (const dir of ufoDirs) await fs.writeFile(path.join(dir, "features.fea"), includes.map((name) => `include(${name});`).join("\n"), "utf8");
      for (const read of [
        async (warnings: string[]) => readDesignspace(designspacePath, warnings),
        async (warnings: string[]) => readUfoDirectory(ufoDirs[0], warnings),
        async (warnings: string[]) => take(openFontFile(designspacePath), warnings),
        async (warnings: string[]) => take(openFontFile(ufoDirs[0]), warnings),
      ]) {
        const warnings: string[] = [];
        const { features } = await read(warnings);
        assert.deepEqual(features.filter(({ enabled }) => enabled).map(({ tag }) => tag), ["salt", "smcp", "titl"]);
        const said = warnings.find((warning) => warning.startsWith("Included feature files")) ?? "";
        for (const name of includes.slice(2)) assert.ok(said.includes(name), `${name}: ${warnings.join("; ")}`);
      }
    });
  });

  it("reads project fields from FEA table blocks in UFO and warns on conflicts with fontinfo.plist", () => {
    const project = makeBaseProject({ A: makeGlyph("A", 0x41, 600, [rectCCW(0, 0, 500, 700)]) });
    project.vendorID = "OLDV";
    const files = new Map(
      [...serializeUfoSources(project)]
        .filter(([file]) => file.includes(".ufo/"))
        .map(([file, text]) => [file.slice(file.indexOf(".ufo/") + 5), text])
    );
    files.set(
      "features.fea",
      'table OS/2 {\n  Vendor "ABCD";\n  WeightClass 450;\n} OS/2;\ntable name {\n  nameid 9 "Joe Doe";\n} name;\n'
    );
    const warnings: string[] = [];
    const back = parseUfo(files, { warnings });
    assert.equal(back.vendorID, "ABCD");
    assert.equal(back.weightClass, 450);
    assert.equal(back.designer, "Joe Doe");
    assert.ok(warnings.some((w) => w.includes("openTypeOS2VendorID") && w.includes("ABCD")));
  });

  it("round-trips verticalKerning and verticalKerningClasses through UFO lib.plist", () => {
    const project = makeBaseProject({
      one: makeGlyph("one", 0x4e00, 1000, [rectCCW(100, 0, 900, 800)]),
      two: makeGlyph("two", 0x4e8c, 1000, [rectCCW(100, 0, 900, 800)]),
    });
    project.verticalText = true;
    project.verticalKerning = [{ left: "one", right: "two", value: -50, exception: true }];
    project.verticalKerningClasses = { left: { "@MMK_L_flat": ["one"] }, right: {} };
    const files = new Map(
      [...serializeUfoSources(project)]
        .filter(([file]) => file.includes(".ufo/"))
        .map(([file, text]) => [file.slice(file.indexOf(".ufo/") + 5), text])
    );
    const back = parseUfo(files);
    assert.deepEqual(back.verticalKerning, project.verticalKerning);
    assert.deepEqual(back.verticalKerningClasses, project.verticalKerningClasses);
  });

  it("preserves sparse intermediate masters in UFO/designspace without inventing default drawings and warns on missing extreme glyphs", () => {
    const project = makeBaseProject({
      A: makeGlyph("A", 0x41, 500, [rectCCW(0, 0, 400, 700)], {
        layers: {
          m700: { advanceWidth: 700, contours: [rectCCW(0, 0, 600, 700)], anchors: [], components: [] },
        },
      }),
      B: makeGlyph("B", 0x42, 500, [rectCCW(0, 0, 400, 700)], {
        layers: {
          m550: { advanceWidth: 600, contours: [rectCCW(0, 0, 500, 700)], anchors: [], components: [] },
          m700: { advanceWidth: 700, contours: [rectCCW(0, 0, 600, 700)], anchors: [], components: [] },
        },
      }),
      C: makeGlyph("C", 0x43, 500, [rectCCW(0, 0, 400, 700)]),
    });
    project.axes = [{ tag: "wght", name: "Weight", min: 400, default: 400, max: 700 }];
    project.masters = [
      { id: "m400", name: "Regular", location: { wght: 400 }, metrics: project.metrics },
      { id: "m550", name: "Medium", location: { wght: 550 }, metrics: project.metrics },
      { id: "m700", name: "Bold", location: { wght: 700 }, metrics: project.metrics },
    ];
    project.kerningClasses = { left: { "@MMK_L_AB": ["A", "B"] }, right: {} };
    project.kerning = [{ left: "A", right: "C", value: -40, exception: true }];

    const { files, notes } = serializeUfoSourcesWithNotes(project);
    // Extreme master Bold lacks C -> export note must name it.
    assert.ok(notes.some((n) => n.includes("Bold") && n.includes("C")), notes.join("; "));
    // Medium UFO must omit A and C from glyphOrder, groups.plist, and kerning.plist.
    const medLib = [...files.entries()].find(([k]) => k.includes("Medium") && k.endsWith("/lib.plist"))![1];
    assert.ok(medLib.includes("<string>B</string>") && !medLib.includes("<string>A</string>"));
    const medGroups = [...files.entries()].find(([k]) => k.includes("Medium") && k.endsWith("/groups.plist"))![1];
    assert.ok(medGroups.includes("<string>B</string>") && !medGroups.includes("<string>A</string>"));
    const medKern = [...files.entries()].find(([k]) => k.includes("Medium") && k.endsWith("/kerning.plist"))![1];
    assert.ok(!medKern.includes("<key>A</key>"));

    // Round-trip keeps A sparse at 550 so widths interpolate smoothly 500 -> 550 -> 600 -> 650 -> 700.
    const back = roundTrip(project);
    assert.equal(back.glyphs.A.layers?.m550, undefined);
    const widths = [400, 475, 550, 625, 700].map((wght) => instantiateProject(back, { wght }).glyphs.A.advanceWidth);
    assert.deepEqual(widths, [500, 550, 600, 650, 700]);
  });
});
