import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { brotliCompressSync, constants as zlibConstants } from "node:zlib";
import { compileOTF, compileTTF, compileVariableTTF, encodeWoff2, type CompileReport, type SubsetOptions } from "@ductus/compiler";
import type { FontProject } from "@ductus/shared";
import { generateFeatures } from "../features.js";
import { parseDesignspace, parseUfo, serializeUfoSources } from "../ufo.js";

const execFileAsync = promisify(execFile);

export interface CompileResult {
  ok: boolean;
  compiler: "fontc" | "fonttools" | "glyphometry";
  outputPath: string;
  stdout: string;
  stderr: string;
}

export type ExportFormat = "ttf" | "otf" | "woff2" | "variable-ttf" | "variable-woff2" | "ufo";

export interface MultiFormatExportResult {
  format: ExportFormat;
  ok: boolean;
  outputPath: string;
  /** "ductus" is the built-in compiler (TypeScript + C++ native core). */
  compiler: "ductus" | "fontc" | "fonttools" | "ufo";
  error?: string;
  /** Compiler warnings, and the reason when an external compiler was used. */
  warnings?: string[];
}

export interface CompileAllFormatsOptions {
  /**
   * Allow fontc or Python fontTools, when installed, to take over an export
   * that the built-in compiler cannot do fully: feature statements it skips,
   * or masters it cannot merge into a variable font. Default false: every
   * format comes from the built-in compiler, statements it skips are listed
   * in the result's warnings, and masters it cannot merge give an error that
   * says why.
   */
  externalForUnsupportedFeatures?: boolean;
  /**
   * Export only these characters and glyphs, with the glyphs they need, in
   * every compiled format (the UFO sources stay complete). External
   * compilers are never used for a subset, since they would build the whole
   * font.
   */
  subset?: SubsetOptions;
}

/** Options of compileStaticFont() and compileVariableFont(). */
export interface StaticFontOptions {
  /** Compile only these characters and glyphs; see SubsetOptions in @ductus/compiler. */
  subset?: SubsetOptions;
}

/** Brotli as WOFF2 expects it: font mode, maximum quality. */
export function woff2Brotli(data: Uint8Array): Uint8Array {
  return brotliCompressSync(data, {
    params: {
      [zlibConstants.BROTLI_PARAM_MODE]: zlibConstants.BROTLI_MODE_FONT,
      [zlibConstants.BROTLI_PARAM_QUALITY]: 11,
      [zlibConstants.BROTLI_PARAM_SIZE_HINT]: data.length,
    },
  });
}

/**
 * Compiles a static font with the built-in compiler. Layout rules come from
 * generateFeatures(): kern, mark and mkmk are built from the project's kerning
 * and anchors while they are enabled and generated automatically, and
 * hand-written feature code (including hand-written kern) is compiled from its
 * FEA. Statements the built-in compiler cannot compile are listed in
 * report.unsupportedFeatures, which makes compileAllFormats() use an external
 * compiler when one is installed.
 */
export function compileStaticFont(
  project: FontProject,
  format: "ttf" | "otf" | "woff2",
  fontOptions: StaticFontOptions = {}
): { bytes: Uint8Array; report: CompileReport } {
  const options = { ...compileOptions(project), subset: fontOptions.subset };
  return format === "otf"
    ? compileOTF(project, options)
    : (() => {
        const ttf = compileTTF(project, options);
        return format === "ttf" ? ttf : { bytes: encodeWoff2(ttf.bytes, woff2Brotli), report: ttf.report };
      })();
}

/** Feature code and data switches shared by the static and variable builds. */
function compileOptions(project: FontProject) {
  const spec = (tag: string) => project.features.find((f) => f.tag === tag);
  const fromData = (tag: string) => (spec(tag)?.enabled ?? true) && (spec(tag)?.autoGenerate ?? true);
  return {
    features: generateFeatures(project),
    includeKerning: fromData("kern"),
    includeMarks: fromData("mark"),
    includeMarkToMark: fromData("mkmk"),
  };
}

/**
 * Compiles the project's masters into a variable TrueType font with the
 * built-in compiler, with the same feature handling as compileStaticFont().
 * Throws IncompatibleMastersError (from @ductus/compiler) when the masters
 * cannot be interpolated.
 */
export function compileVariableFont(
  project: FontProject,
  fontOptions: StaticFontOptions = {}
): { bytes: Uint8Array; report: CompileReport } {
  return compileVariableTTF(project, { ...compileOptions(project), subset: fontOptions.subset });
}

/**
 * Writes a FontProject's UFO v3 master directories and `.designspace` manifest to disk.
 */
export async function writeUfoSources(
  project: FontProject,
  outputDir: string
): Promise<{ designspacePath: string; ufoDirs: string[] }> {
  const files = serializeUfoSources(project);
  await fs.mkdir(outputDir, { recursive: true });

  let designspacePath = "";
  const ufoDirSet = new Set<string>();

  for (const [relPath, content] of files.entries()) {
    const fullPath = path.join(outputDir, relPath);
    await fs.mkdir(path.dirname(fullPath), { recursive: true });
    await fs.writeFile(fullPath, content, "utf8");

    if (relPath.endsWith(".designspace")) {
      designspacePath = fullPath;
    } else {
      const topSegment = relPath.split("/")[0];
      if (topSegment.endsWith(".ufo")) {
        ufoDirSet.add(path.join(outputDir, topSegment));
      }
    }
  }

  return {
    designspacePath,
    ufoDirs: Array.from(ufoDirSet)
  };
}

async function readDirectoryFiles(baseDir: string, relPrefix = ""): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const entries = await fs.readdir(baseDir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(baseDir, entry.name);
    const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      const sub = await readDirectoryFiles(full, rel);
      for (const [k, v] of sub.entries()) map.set(k, v);
    } else if (
      entry.name.endsWith(".plist") ||
      entry.name.endsWith(".glif") ||
      entry.name.endsWith(".fea")
    ) {
      map.set(rel, await fs.readFile(full, "utf8"));
    }
  }
  return map;
}

/**
 * Reads a UFO v3 directory from disk into a single-master FontProject.
 */
export async function readUfoDirectory(ufoDir: string): Promise<FontProject> {
  const files = await readDirectoryFiles(ufoDir);
  return parseUfo(files);
}

/**
 * Reads a Designspace 5.0 file and all referenced UFO directories from disk into a FontProject.
 */
export async function readDesignspace(designspacePath: string): Promise<FontProject> {
  const dsXml = await fs.readFile(designspacePath, "utf8");
  const baseDir = path.dirname(designspacePath);
  const ufos = new Map<string, Map<string, string>>();

  // Discover all <source filename="..."/> entries
  const re = /<source\b[^>]*\bfilename\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(dsXml)) !== null) {
    const filename = m[1] ?? m[2] ?? "";
    if (!filename || ufos.has(filename)) continue;
    const ufoPath = path.resolve(baseDir, filename);
    const files = await readDirectoryFiles(ufoPath);
    ufos.set(filename, files);
  }

  return parseDesignspace(dsXml, ufos);
}

/**
 * Compiles a `.designspace` or `.ufo` source using Google Fonts' Rust `fontc` binary.
 */
export async function compileWithFontc(
  designspacePath: string,
  outputFontPath: string,
  fontcBin = process.env.FONTC_BIN || "fontc"
): Promise<CompileResult> {
  try {
    const { stdout, stderr } = await execFileAsync(fontcBin, [
      designspacePath,
      "--output-file",
      outputFontPath
    ]);
    return {
      ok: true,
      compiler: "fontc",
      outputPath: outputFontPath,
      stdout,
      stderr
    };
  } catch (err: unknown) {
    const e = err as { stdout?: string; stderr?: string; message?: string };
    return {
      ok: false,
      compiler: "fontc",
      outputPath: outputFontPath,
      stdout: e.stdout ?? "",
      stderr: e.stderr ?? e.message ?? String(err)
    };
  }
}

/**
 * Bundled Python fontTools compiler supporting static TTF, CFF OTF, WOFF2, and Variable TTF.
 * Uses only standard fontTools 4.x modules: ufoLib, designspaceLib, fontBuilder,
 * pens (cu2quPen, t2CharStringPen, ttGlyphPen, reverseContourPen, recordingPen), feaLib, varLib.
 */
const FONTTOOLS_COMPILER_SCRIPT = `
import os
import sys
import json
from fontTools.ufoLib import UFOReader
from fontTools.designspaceLib import DesignSpaceDocument
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.pens.cu2quPen import Cu2QuPen
from fontTools.pens.t2CharStringPen import T2CharStringPen
from fontTools.pens.reverseContourPen import ReverseContourPen
from fontTools.pens.recordingPen import DecomposingRecordingPen
from fontTools.pens.pointPen import PointToSegmentPen
from fontTools.feaLib.builder import addOpenTypeFeaturesFromString
from fontTools.cu2qu.cu2qu import curves_to_quadratic
from fontTools import varLib

class SimpleInfo:
    pass

class SimpleGlyph:
    def __init__(self):
        self.width = 0
        self.height = 0
        self.unicodes = []
        self.anchors = []

def load_ufo_data(ufo_path):
    reader = UFOReader(ufo_path, validate=False)
    info = SimpleInfo()
    reader.readInfo(info)
    lib = reader.readLib()
    glyph_set = reader.getGlyphSet()
    glyph_order = list(lib.get("public.glyphOrder") or glyph_set.keys())
    if ".notdef" not in glyph_order:
        glyph_order = [".notdef"] + glyph_order
    # Ensure every glyph in glyph_set is in glyph_order
    order_set = set(glyph_order)
    for g in glyph_set.keys():
        if g not in order_set:
            glyph_order.append(g)
            order_set.add(g)
    fea_text = reader.readFeatures() or ""
    return info, glyph_set, glyph_order, fea_text

def get_info_attr(info, name, default):
    return getattr(info, name, default) if getattr(info, name, None) is not None else default

def build_name_table(info):
    family = str(get_info_attr(info, "familyName", "Untitled"))
    style = str(get_info_attr(info, "styleName", "Regular"))
    ps_name = str(get_info_attr(info, "postscriptFontName", f"{family}-{style}".replace(" ", "")))
    ver_maj = int(get_info_attr(info, "versionMajor", 1))
    ver_min = int(get_info_attr(info, "versionMinor", 0))
    return {
        "familyName": family,
        "styleName": style,
        "uniqueFontIdentifier": f"{ver_maj}.{ver_min:03d};DUCT;{ps_name}",
        "fullName": f"{family} {style}",
        "version": f"Version {ver_maj}.{ver_min:03d}",
        "psName": ps_name,
    }

def build_static_ttf_font(ufo_path, include_fea=True):
    info, glyph_set, glyph_order, fea_text = load_ufo_data(ufo_path)
    upm = int(get_info_attr(info, "unitsPerEm", 1000))
    ascender = int(get_info_attr(info, "ascender", 800))
    descender = int(get_info_attr(info, "descender", -200))
    cap_height = int(get_info_attr(info, "capHeight", 700))
    x_height = int(get_info_attr(info, "xHeight", 500))

    fb = FontBuilder(upm, isTTF=True)
    fb.setupGlyphOrder(glyph_order)

    cmap = {}
    metrics = {}
    glyf_table = {}

    for gname in glyph_order:
        if gname not in glyph_set:
            # Synthesize empty .notdef if absent
            tt_pen = TTGlyphPen(None)
            glyf_table[gname] = tt_pen.glyph()
            metrics[gname] = (int(upm * 0.5), 0)
            continue

        g = SimpleGlyph()
        rec = DecomposingRecordingPen(glyph_set)
        glyph_set.readGlyph(gname, g, PointToSegmentPen(rec))

        for cp in g.unicodes:
            if cp not in cmap:
                cmap[cp] = gname

        tt_pen = TTGlyphPen(None)
        rev_pen = ReverseContourPen(tt_pen)
        cu2qu_pen = Cu2QuPen(rev_pen, max_err=1.0, reverse_direction=False)
        rec.replay(cu2qu_pen)
        glyph_obj = tt_pen.glyph()
        glyf_table[gname] = glyph_obj

        xMin = glyph_obj.coordinates.calcIntBounds()[0] if glyph_obj.numberOfContours > 0 else 0
        metrics[gname] = (int(round(g.width)), int(round(xMin)))

    fb.setupCharacterMap(cmap)
    fb.setupGlyf(glyf_table)
    fb.setupHorizontalMetrics(metrics)
    fb.setupHorizontalHeader(ascent=ascender, descent=descender)
    fb.setupNameTable(build_name_table(info))
    fb.setupOS2(
        sTypoAscender=ascender,
        sTypoDescender=descender,
        usWinAscent=max(0, ascender),
        usWinDescent=max(0, -descender),
        sxHeight=x_height,
        sCapHeight=cap_height,
    )
    fb.setupPost()
    fb.setupMaxp()
    tt = fb.font

    if include_fea and fea_text.strip():
        addOpenTypeFeaturesFromString(tt, fea_text)

    return tt

def build_static_otf_font(ufo_path, include_fea=True):
    info, glyph_set, glyph_order, fea_text = load_ufo_data(ufo_path)
    upm = int(get_info_attr(info, "unitsPerEm", 1000))
    ascender = int(get_info_attr(info, "ascender", 800))
    descender = int(get_info_attr(info, "descender", -200))
    cap_height = int(get_info_attr(info, "capHeight", 700))
    x_height = int(get_info_attr(info, "xHeight", 500))
    ps_name = build_name_table(info)["psName"]

    fb = FontBuilder(upm, isTTF=False)
    fb.setupGlyphOrder(glyph_order)

    cmap = {}
    metrics = {}
    charstrings = {}

    for gname in glyph_order:
        if gname not in glyph_set:
            t2_pen = T2CharStringPen(int(upm * 0.5), None)
            charstrings[gname] = t2_pen.getCharString()
            metrics[gname] = (int(upm * 0.5), 0)
            continue

        g = SimpleGlyph()
        rec = DecomposingRecordingPen(glyph_set)
        glyph_set.readGlyph(gname, g, PointToSegmentPen(rec))

        for cp in g.unicodes:
            if cp not in cmap:
                cmap[cp] = gname

        adv = int(round(g.width))
        t2_pen = T2CharStringPen(adv, None)
        rec.replay(t2_pen)
        cs = t2_pen.getCharString()
        charstrings[gname] = cs

        # Compute lsb from bounds if available
        from fontTools.pens.boundsPen import BoundsPen
        bp = BoundsPen(None)
        rec.replay(bp)
        lsb = int(round(bp.bounds[0])) if bp.bounds else 0
        metrics[gname] = (adv, lsb)

    fb.setupCharacterMap(cmap)
    fb.setupCFF(
        psName=ps_name,
        fontInfo={"FullName": build_name_table(info)["fullName"], "FamilyName": build_name_table(info)["familyName"]},
        charStringsDict=charstrings,
        privateDict={},
    )
    fb.setupHorizontalMetrics(metrics)
    fb.setupHorizontalHeader(ascent=ascender, descent=descender)
    fb.setupNameTable(build_name_table(info))
    fb.setupOS2(
        sTypoAscender=ascender,
        sTypoDescender=descender,
        usWinAscent=max(0, ascender),
        usWinDescent=max(0, -descender),
        sxHeight=x_height,
        sCapHeight=cap_height,
    )
    fb.setupPost()
    tt = fb.font

    if include_fea and fea_text.strip():
        addOpenTypeFeaturesFromString(tt, fea_text)

    return tt

def replay_compatible_quadratic(recordings, max_err=1.0):
    """
    Convert a list of RecordingPen values (one per master, same glyph) to
    compatible quadratic TTGlyphs using curves_to_quadratic across all masters.
    """
    n_masters = len(recordings)
    # Build per-master contour lists of segments: (op, pts)
    master_contours = []
    for rec in recordings:
        contours = []
        current = []
        for op, args in rec.value:
            if op == "moveTo":
                if current:
                    contours.append(current)
                current = [("moveTo", args)]
            elif op in ("lineTo", "curveTo", "qCurveTo"):
                current.append((op, args))
            elif op == "closePath":
                current.append(("closePath", ()))
                contours.append(current)
                current = []
            elif op == "endPath":
                contours.append(current)
                current = []
        if current:
            contours.append(current)
        master_contours.append(contours)

    # Verify compatibility
    n_contours = len(master_contours[0])
    compatible = all(len(mc) == n_contours for mc in master_contours)
    if compatible:
        for ci in range(n_contours):
            seg_len = len(master_contours[0][ci])
            if not all(len(mc[ci]) == seg_len for mc in master_contours):
                compatible = False
                break

    tt_glyphs = []
    if not compatible:
        for rec in recordings:
            tt_pen = TTGlyphPen(None)
            rev_pen = ReverseContourPen(tt_pen)
            cu2qu_pen = Cu2QuPen(rev_pen, max_err=max_err, reverse_direction=False)
            rec.replay(cu2qu_pen)
            tt_glyphs.append(tt_pen.glyph())
        return tt_glyphs

    # Convert segment-by-segment across all masters simultaneously
    converted_ops = [[] for _ in range(n_masters)]
    for ci in range(n_contours):
        seg_count = len(master_contours[0][ci])
        prev_pts = [None] * n_masters
        for si in range(seg_count):
            op0 = master_contours[0][ci][si][0]
            if op0 == "curveTo" and all(master_contours[mi][ci][si][0] == "curveTo" for mi in range(n_masters)):
                cubics = []
                for mi in range(n_masters):
                    p0 = prev_pts[mi]
                    p1, p2, p3 = master_contours[mi][ci][si][1]
                    cubics.append([p0, p1, p2, p3])
                    prev_pts[mi] = p3
                quads = curves_to_quadratic(cubics, [max_err] * n_masters)
                for mi in range(n_masters):
                    # quads[mi] is [p0, c1, c2, ..., pn]; qCurveTo takes (c1, c2, ..., pn)
                    converted_ops[mi].append(("qCurveTo", tuple(quads[mi][1:])))
            else:
                for mi in range(n_masters):
                    op_m, args_m = master_contours[mi][ci][si]
                    converted_ops[mi].append((op_m, args_m))
                    if op_m in ("moveTo", "lineTo", "qCurveTo") and args_m:
                        prev_pts[mi] = args_m[-1]

    for mi in range(n_masters):
        tt_pen = TTGlyphPen(None)
        rev_pen = ReverseContourPen(tt_pen)
        for op, args in converted_ops[mi]:
            getattr(rev_pen, op)(*args)
        tt_glyphs.append(tt_pen.glyph())
    return tt_glyphs

def build_variable_ttf(designspace_path, output_path):
    ds = DesignSpaceDocument.fromfile(designspace_path)
    base_dir = os.path.dirname(os.path.abspath(designspace_path))
    if not ds.sources:
        raise RuntimeError("Designspace has no sources")

    # Load all master UFOs
    loaded = []
    for src in ds.sources:
        ufo_path = os.path.join(base_dir, src.filename)
        loaded.append(load_ufo_data(ufo_path))

    # Use default source (or first) for glyph order
    base_info, base_gs, glyph_order, base_fea = loaded[0]
    n_masters = len(loaded)

    # Record decomposed glyphs across all masters
    per_master_glyf = [{} for _ in range(n_masters)]
    per_master_metrics = [{} for _ in range(n_masters)]
    per_master_cmap = [{} for _ in range(n_masters)]

    for gname in glyph_order:
        recordings = []
        widths = []
        for mi, (info, gs, _, _) in enumerate(loaded):
            upm = int(get_info_attr(info, "unitsPerEm", 1000))
            if gname not in gs:
                rec = DecomposingRecordingPen(gs)
                recordings.append(rec)
                widths.append(int(upm * 0.5))
                continue
            g = SimpleGlyph()
            rec = DecomposingRecordingPen(gs)
            gs.readGlyph(gname, g, PointToSegmentPen(rec))
            recordings.append(rec)
            widths.append(int(round(g.width)))
            for cp in g.unicodes:
                if cp not in per_master_cmap[mi]:
                    per_master_cmap[mi][cp] = gname

        tt_glyphs = replay_compatible_quadratic(recordings, max_err=1.0)
        for mi in range(n_masters):
            go = tt_glyphs[mi]
            per_master_glyf[mi][gname] = go
            xMin = go.coordinates.calcIntBounds()[0] if go.numberOfContours > 0 else 0
            per_master_metrics[mi][gname] = (widths[mi], int(round(xMin)))

    for mi, src in enumerate(ds.sources):
        info, _, _, fea_text = loaded[mi]
        upm = int(get_info_attr(info, "unitsPerEm", 1000))
        ascender = int(get_info_attr(info, "ascender", 800))
        descender = int(get_info_attr(info, "descender", -200))
        cap_height = int(get_info_attr(info, "capHeight", 700))
        x_height = int(get_info_attr(info, "xHeight", 500))

        fb = FontBuilder(upm, isTTF=True)
        fb.setupGlyphOrder(glyph_order)
        fb.setupCharacterMap(per_master_cmap[mi])
        fb.setupGlyf(per_master_glyf[mi])
        fb.setupHorizontalMetrics(per_master_metrics[mi])
        fb.setupHorizontalHeader(ascent=ascender, descent=descender)
        fb.setupNameTable(build_name_table(info))
        fb.setupOS2(
            sTypoAscender=ascender,
            sTypoDescender=descender,
            usWinAscent=max(0, ascender),
            usWinDescent=max(0, -descender),
            sxHeight=x_height,
            sCapHeight=cap_height,
        )
        fb.setupPost()
        fb.setupMaxp()
        if fea_text.strip():
            addOpenTypeFeaturesFromString(fb.font, fea_text)
        src.font = fb.font

    if len(ds.sources) == 1 or not ds.axes:
        ds.sources[0].font.save(output_path)
    else:
        vf, _, _ = varLib.build(ds)
        vf.save(output_path)

def main():
    spec = json.loads(sys.argv[1])
    ds_path = spec["designspacePath"]
    default_ufo = spec["defaultUfoPath"]
    fmt = spec["format"]
    out_path = spec["outputPath"]

    if fmt == "ttf":
        tt = build_static_ttf_font(default_ufo, include_fea=True)
        tt.save(out_path)
    elif fmt == "otf":
        tt = build_static_otf_font(default_ufo, include_fea=True)
        tt.save(out_path)
    elif fmt == "woff2":
        tt = build_static_ttf_font(default_ufo, include_fea=True)
        tt.flavor = "woff2"
        tt.save(out_path)
    elif fmt == "variable-ttf":
        build_variable_ttf(ds_path, out_path)
    else:
        raise ValueError(f"Unsupported format: {fmt}")

if __name__ == "__main__":
    main()
`;

async function runFontToolsCompiler(
  designspacePath: string,
  defaultUfoPath: string,
  format: Exclude<ExportFormat, "ufo">,
  outputPath: string
): Promise<{ ok: boolean; error?: string }> {
  const tmpScript = path.join(
    os.tmpdir(),
    `ductus-ft-compile-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.py`
  );
  try {
    await fs.writeFile(tmpScript, FONTTOOLS_COMPILER_SCRIPT, "utf8");
    const payload = JSON.stringify({
      designspacePath,
      defaultUfoPath,
      format,
      outputPath
    });
    const pythonBin = process.env.PYTHON_BIN || "python3";
    await execFileAsync(pythonBin, [tmpScript, payload], { maxBuffer: 10 * 1024 * 1024 });
    return { ok: true };
  } catch (err: unknown) {
    const e = err as { stderr?: string; stdout?: string; message?: string };
    return {
      ok: false,
      error: e.stderr || e.stdout || e.message || String(err)
    };
  } finally {
    await fs.unlink(tmpScript).catch(() => {});
  }
}

/**
 * Multi-format font exporter supporting: "ttf", "otf", "woff2", "variable-ttf", "variable-woff2", "ufo".
 * Writes UFO v3 + .designspace first. TTF, OTF, WOFF2 and variable fonts come
 * from the built-in compiler, which needs no Python or Rust tools. Only with
 * `externalForUnsupportedFeatures`, when the features need FEA syntax it skips
 * or the masters cannot be merged into a variable font, are fontc and then the
 * bundled Python fontTools compiler used if installed.
 */
export async function compileAllFormats(
  project: FontProject,
  outputDir: string,
  formats: ExportFormat[],
  options: CompileAllFormatsOptions = {}
): Promise<MultiFormatExportResult[]> {
  await fs.mkdir(outputDir, { recursive: true });
  const { designspacePath, ufoDirs } = await writeUfoSources(project, outputDir);
  const defaultUfoPath = ufoDirs[0] ?? designspacePath;
  const baseName = project.postscriptName.replace(/[^A-Za-z0-9_-]/g, "_") || "Font";
  const familyBase = project.familyName.replace(/[^A-Za-z0-9_-]/g, "_") || "Font";
  const allowExternal = (options.externalForUnsupportedFeatures ?? false) && options.subset === undefined;
  const fontOptions: StaticFontOptions = { subset: options.subset };

  const results: MultiFormatExportResult[] = [];

  for (const fmt of formats) {
    if (fmt === "ufo") {
      results.push({
        format: "ufo",
        ok: true,
        outputPath: designspacePath,
        compiler: "ufo"
      });
      continue;
    }

    const outPath =
      fmt === "ttf"
        ? path.join(outputDir, `${baseName}.ttf`)
        : fmt === "otf"
          ? path.join(outputDir, `${baseName}.otf`)
          : fmt === "woff2"
            ? path.join(outputDir, `${baseName}.woff2`)
            : fmt === "variable-woff2"
              ? path.join(outputDir, `${familyBase}-VF.woff2`)
              : path.join(outputDir, `${familyBase}-VF.ttf`);

    if (fmt === "ttf" || fmt === "otf" || fmt === "woff2") {
      let built: { bytes: Uint8Array; report: CompileReport };
      try {
        built = compileStaticFont(project, fmt, fontOptions);
      } catch (err: unknown) {
        results.push({
          format: fmt,
          ok: false,
          outputPath: outPath,
          compiler: "ductus",
          error: err instanceof Error ? err.message : String(err)
        });
        continue;
      }
      const warnings = [...built.report.warnings];
      const unsupported = built.report.unsupportedFeatures;
      if (unsupported.length > 0 && allowExternal) {
        const reason = `Built-in compiler skipped ${unsupported.length} feature statement(s) (${unsupported[0]}${
          unsupported.length > 1 ? ", ..." : ""
        }); used an external compiler instead`;
        if (fmt === "ttf") {
          const fontcRes = await compileWithFontc(defaultUfoPath, outPath);
          if (fontcRes.ok) {
            results.push({ format: fmt, ok: true, outputPath: outPath, compiler: "fontc", warnings: [reason] });
            continue;
          }
        }
        const ftRes = await runFontToolsCompiler(designspacePath, defaultUfoPath, fmt, outPath);
        if (ftRes.ok) {
          results.push({ format: fmt, ok: true, outputPath: outPath, compiler: "fonttools", warnings: [reason] });
          continue;
        }
        warnings.push(
          `Built-in compiler skipped feature statements: ${unsupported.join("; ")} (no external compiler available)`
        );
      } else if (unsupported.length > 0) {
        warnings.push(`Built-in compiler skipped feature statements: ${unsupported.join("; ")}`);
      }
      await fs.writeFile(outPath, built.bytes);
      results.push({
        format: fmt,
        ok: true,
        outputPath: outPath,
        compiler: "ductus",
        ...(warnings.length > 0 ? { warnings } : {})
      });
      continue;
    }

    // Variable TTF or WOFF2: the built-in compiler, unless the masters cannot
    // be merged or the features need FEA syntax it skips; then fontc, then
    // fontTools. A variable WOFF2 wraps that TrueType font with encodeWoff2.
    const woff2 = fmt === "variable-woff2";
    const ttfPath = woff2 ? path.join(outputDir, `${familyBase}-VF.tmp.ttf`) : outPath;
    const finish = async (from: string) => {
      if (!woff2) return;
      const ttf = await fs.readFile(from);
      await fs.writeFile(outPath, encodeWoff2(new Uint8Array(ttf.buffer, ttf.byteOffset, ttf.byteLength), woff2Brotli));
      await fs.unlink(from).catch(() => {});
    };
    let reason: string;
    let builtVariable: { bytes: Uint8Array; report: CompileReport } | null = null;
    try {
      builtVariable = compileVariableFont(project, fontOptions);
      const unsupported = builtVariable.report.unsupportedFeatures;
      reason =
        unsupported.length > 0
          ? `Built-in compiler skipped ${unsupported.length} feature statement(s) (${unsupported[0]}${
              unsupported.length > 1 ? ", ..." : ""
            }); used an external compiler instead`
          : "";
    } catch (err: unknown) {
      const why = err instanceof Error ? err.message.split("\n").slice(0, 3).join("; ") : String(err);
      if (!allowExternal) {
        results.push({ format: fmt, ok: false, outputPath: outPath, compiler: "ductus", error: why });
        continue;
      }
      reason = `Built-in variable font compiler could not merge the masters (${why}); used an external compiler instead`;
    }
    if (builtVariable && (reason === "" || !allowExternal)) {
      const warnings = [...builtVariable.report.warnings];
      if (reason !== "") {
        warnings.push(`Built-in compiler skipped feature statements: ${builtVariable.report.unsupportedFeatures.join("; ")}`);
      }
      await fs.writeFile(outPath, woff2 ? encodeWoff2(builtVariable.bytes, woff2Brotli) : builtVariable.bytes);
      results.push({
        format: fmt,
        ok: true,
        outputPath: outPath,
        compiler: "ductus",
        ...(warnings.length > 0 ? { warnings } : {})
      });
      continue;
    }

    const fontcRes = await compileWithFontc(designspacePath, ttfPath);
    if (fontcRes.ok) {
      await finish(ttfPath);
      results.push({ format: fmt, ok: true, outputPath: outPath, compiler: "fontc", warnings: [reason] });
      continue;
    }

    const ftRes = await runFontToolsCompiler(designspacePath, defaultUfoPath, "variable-ttf", ttfPath);
    if (ftRes.ok) await finish(ttfPath);
    results.push({
      format: fmt,
      ok: ftRes.ok,
      outputPath: outPath,
      compiler: "fonttools",
      warnings: [reason],
      ...(ftRes.error ? { error: ftRes.error } : {})
    });
  }

  return results;
}

/**
 * @deprecated Use `writeUfoSources(project, outputDir)` instead.
 */
export async function exportProjectToUfo(
  project: FontProject,
  outputDir: string
): Promise<{ ufoDir: string; designspacePath: string; glyphCount: number }> {
  const { designspacePath, ufoDirs } = await writeUfoSources(project, outputDir);
  return {
    ufoDir: ufoDirs[0] ?? outputDir,
    designspacePath,
    glyphCount: Object.keys(project.glyphs).length
  };
}
