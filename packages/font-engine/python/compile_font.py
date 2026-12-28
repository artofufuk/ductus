"""Compiles UFO sources with fontTools to a static TTF, OTF or WOFF2, or a variable TTF.

The argument is a job as JSON; see FontToolsJob in src/node/external.ts.
"""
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
    base_real = os.path.realpath(base_dir)
    loaded = []
    for src in ds.sources:
        ufo_path = os.path.realpath(os.path.join(base_dir, src.filename))
        if os.path.commonpath([base_real, ufo_path]) != base_real:
            raise RuntimeError(f"Designspace source '{src.filename}' escapes its folder")
        loaded.append(load_ufo_data(ufo_path))

    # The default source (or the first) gives the glyph order
    default = ds.findDefault() or ds.sources[0]
    glyph_order = loaded[ds.sources.index(default)][2]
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
        default.font.save(output_path)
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
