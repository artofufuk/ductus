import type {
  DesignAxis,
  FontInstance,
  FontMaster,
  FontProject,
  FontVerticalMetrics,
  GlyphAnchor,
  GlyphComponent,
  GlyphContour,
  GlyphData,
  GlyphLayer,
  GlyphNode,
  KerningClasses,
  KerningPair
} from "@ductus/shared";
import { generateFeatures } from "./features.js";
import { codepointForGlyphName } from "./glyphnames.js";
import { defaultMasterId, masterLayer } from "./interpolation.js";
import { isLeftClass, isRightClass } from "./kerning.js";

// ============================================================================
// XML & Plist Helpers (Pure, Zero Dependencies)
// ============================================================================

function xmlEscape(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function xmlUnescape(s: string): string {
  return s
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function safeFileSegment(name: string): string {
  const cleaned = name.replace(/[^A-Za-z0-9_-]/g, "_").replace(/_+/g, "_").replace(/^_|_$/g, "");
  return cleaned || "Font";
}

/** UFO v3 compliant .glif filename from glyph name. */
export function ufoGlyphFileName(name: string): string {
  let out = name
    .replace(/([A-Z])/g, "$1_")
    .replace(/[^A-Za-z0-9._-]/g, "_");
  if (out.startsWith(".")) {
    out = "_" + out.slice(1);
  }
  return out + ".glif";
}

function toUfoKernName(name: string): string {
  if (name.startsWith("@MMK_L_")) return "public.kern1." + name.slice(7);
  if (name.startsWith("@MMK_R_")) return "public.kern2." + name.slice(7);
  return name;
}

function formatNum(v: number): string {
  const clean = Math.abs(v) < 1e-9 ? 0 : v;
  return Number.isInteger(clean) ? String(clean) : String(Number(clean.toFixed(4)));
}

function plistHeader(): string {
  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n` +
    `<plist version="1.0">\n`
  );
}

type PlistValue =
  | string
  | number
  | boolean
  | PlistValue[]
  | { [key: string]: PlistValue };

function serializePlistValue(val: PlistValue, indent = ""): string {
  if (typeof val === "string") {
    return `${indent}<string>${xmlEscape(val)}</string>`;
  }
  if (typeof val === "number") {
    if (Number.isInteger(val)) {
      return `${indent}<integer>${val}</integer>`;
    }
    return `${indent}<real>${val}</real>`;
  }
  if (typeof val === "boolean") {
    return `${indent}${val ? "<true/>" : "<false/>"}`;
  }
  if (Array.isArray(val)) {
    if (val.length === 0) return `${indent}<array/>`;
    const inner = val.map((item) => serializePlistValue(item, indent + "  ")).join("\n");
    return `${indent}<array>\n${inner}\n${indent}</array>`;
  }
  const entries = Object.entries(val);
  if (entries.length === 0) return `${indent}<dict/>`;
  const inner = entries
    .map(
      ([k, v]) =>
        `${indent}  <key>${xmlEscape(k)}</key>\n${serializePlistValue(v, indent + "  ")}`
    )
    .join("\n");
  return `${indent}<dict>\n${inner}\n${indent}</dict>`;
}

function serializePlist(root: PlistValue): string {
  return `${plistHeader()}${serializePlistValue(root)}\n</plist>\n`;
}

// ============================================================================
// Lightweight XML DOM Parser (Pure, Zero Dependencies)
// ============================================================================

interface XmlNode {
  tag: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  text: string;
}

function parseAttributes(attrStr: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([A-Za-z0-9_.:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(attrStr)) !== null) {
    attrs[m[1]] = xmlUnescape(m[2] ?? m[3] ?? "");
  }
  return attrs;
}

function parseXml(xml: string): XmlNode | null {
  // Strip XML declaration, DOCTYPE, and comments
  const cleaned = xml
    .replace(/<\?[\s\S]*?\?>/g, "")
    .replace(/<!DOCTYPE[\s\S]*?>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "");

  const stack: XmlNode[] = [];
  let root: XmlNode | null = null;
  const tokenRe = /<(\/?)([A-Za-z0-9_.:-]+)([^>]*?)(\/?)>|([^<]+)/g;
  let m: RegExpExecArray | null;

  while ((m = tokenRe.exec(cleaned)) !== null) {
    if (m[5] !== undefined) {
      // Text content
      if (stack.length > 0) {
        stack[stack.length - 1].text += xmlUnescape(m[5]);
      }
      continue;
    }

    const isClose = m[1] === "/";
    const tag = m[2];
    const attrStr = m[3] ?? "";
    const isSelfClose = m[4] === "/";

    if (isClose) {
      if (stack.length > 0) {
        stack.pop();
      }
    } else {
      const node: XmlNode = {
        tag,
        attrs: parseAttributes(attrStr),
        children: [],
        text: ""
      };
      if (stack.length === 0) {
        root = node;
      } else {
        stack[stack.length - 1].children.push(node);
      }
      if (!isSelfClose) {
        stack.push(node);
      }
    }
  }

  return root;
}

function parsePlistNode(node: XmlNode): PlistValue {
  switch (node.tag) {
    case "string":
      return node.text;
    case "integer":
      return parseInt(node.text.trim(), 10);
    case "real":
      return parseFloat(node.text.trim());
    case "true":
      return true;
    case "false":
      return false;
    case "array":
      return node.children.map(parsePlistNode);
    case "dict": {
      const obj: { [key: string]: PlistValue } = {};
      for (let i = 0; i < node.children.length; i++) {
        const child = node.children[i];
        if (child.tag === "key" && i + 1 < node.children.length) {
          const key = child.text;
          obj[key] = parsePlistNode(node.children[i + 1]);
          i++;
        }
      }
      return obj;
    }
    default:
      return node.text;
  }
}

function parsePlist(xml: string): PlistValue | null {
  const root = parseXml(xml);
  if (!root) return null;
  if (root.tag === "plist" && root.children.length > 0) {
    return parsePlistNode(root.children[0]);
  }
  return parsePlistNode(root);
}

// ============================================================================
// GLIF 2 Serializer & Parser
// ============================================================================

export function renderGlifXml(
  glyph: Pick<
    GlyphData,
    "name" | "unicode" | "unicodes" | "advanceWidth" | "contours" | "anchors" | "components" | "note"
  >
): string {
  const lines: string[] = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<glyph name="${xmlEscape(glyph.name)}" format="2">`,
    `  <advance width="${formatNum(glyph.advanceWidth)}"/>`
  ];

  const seenHex = new Set<string>();
  const addUnicode = (cp: number | null | undefined) => {
    if (cp === null || cp === undefined) return;
    const hex = cp.toString(16).toUpperCase().padStart(4, "0");
    if (seenHex.has(hex)) return;
    seenHex.add(hex);
    lines.push(`  <unicode hex="${hex}"/>`);
  };

  addUnicode(glyph.unicode);
  if (glyph.unicodes) {
    for (const extra of glyph.unicodes) addUnicode(extra);
  }

  for (const anchor of glyph.anchors) {
    lines.push(
      `  <anchor x="${formatNum(anchor.x)}" y="${formatNum(anchor.y)}" name="${xmlEscape(anchor.name)}"/>`
    );
  }

  lines.push(`  <outline>`);

  for (const comp of glyph.components) {
    const attrs: string[] = [`base="${xmlEscape(comp.baseGlyph)}"`];
    if (comp.xScale !== undefined && comp.xScale !== 1) attrs.push(`xScale="${formatNum(comp.xScale)}"`);
    if (comp.xyScale !== undefined && comp.xyScale !== 0) attrs.push(`xyScale="${formatNum(comp.xyScale)}"`);
    if (comp.yxScale !== undefined && comp.yxScale !== 0) attrs.push(`yxScale="${formatNum(comp.yxScale)}"`);
    if (comp.yScale !== undefined && comp.yScale !== 1) attrs.push(`yScale="${formatNum(comp.yScale)}"`);
    if (comp.xOffset !== 0) attrs.push(`xOffset="${formatNum(comp.xOffset)}"`);
    if (comp.yOffset !== 0) attrs.push(`yOffset="${formatNum(comp.yOffset)}"`);
    lines.push(`    <component ${attrs.join(" ")}/>`);
  }

  for (const contour of glyph.contours) {
    const nodes = contour.nodes;
    if (nodes.length === 0) continue;
    lines.push(`    <contour>`);

    if (!contour.closed) {
      // Open contour: first point has type="move"
      const first = nodes[0];
      lines.push(`      <point x="${formatNum(first.x)}" y="${formatNum(first.y)}" type="move"/>`);
      for (let i = 1; i < nodes.length; i++) {
        const prev = nodes[i - 1];
        const curr = nodes[i];
        emitGlifSegmentPoints(prev, curr, lines);
      }
    } else {
      for (let i = 0; i < nodes.length; i++) {
        const prev = nodes[(i - 1 + nodes.length) % nodes.length];
        const curr = nodes[i];
        emitGlifSegmentPoints(prev, curr, lines);
      }
    }

    lines.push(`    </contour>`);
  }

  lines.push(`  </outline>`);

  if (glyph.note) {
    lines.push(`  <note>${xmlEscape(glyph.note)}</note>`);
  }

  lines.push(`</glyph>`);
  return lines.join("\n") + "\n";
}

function emitGlifSegmentPoints(prev: GlyphNode, curr: GlyphNode, lines: string[]): void {
  const smoothAttr = curr.smooth ? ' smooth="yes"' : "";
  if (prev.degree === 3) {
    lines.push(`      <point x="${formatNum(prev.outX)}" y="${formatNum(prev.outY)}"/>`);
    lines.push(`      <point x="${formatNum(curr.inX)}" y="${formatNum(curr.inY)}"/>`);
    lines.push(
      `      <point x="${formatNum(curr.x)}" y="${formatNum(curr.y)}" type="curve"${smoothAttr}/>`
    );
  } else if (prev.degree === 2) {
    lines.push(`      <point x="${formatNum(prev.outX)}" y="${formatNum(prev.outY)}"/>`);
    lines.push(
      `      <point x="${formatNum(curr.x)}" y="${formatNum(curr.y)}" type="qcurve"${smoothAttr}/>`
    );
  } else {
    lines.push(
      `      <point x="${formatNum(curr.x)}" y="${formatNum(curr.y)}" type="line"${smoothAttr}/>`
    );
  }
}

function parseGlifXml(xml: string, fallbackName: string): GlyphData | null {
  const root = parseXml(xml);
  if (!root || root.tag !== "glyph") return null;

  const name = root.attrs["name"] || fallbackName;
  let advanceWidth = 0;
  const unicodes: number[] = [];
  const anchors: GlyphAnchor[] = [];
  const components: GlyphComponent[] = [];
  const contours: GlyphContour[] = [];
  let note: string | undefined;

  for (const child of root.children) {
    if (child.tag === "advance") {
      advanceWidth = parseFloat(child.attrs["width"] ?? "0") || 0;
    } else if (child.tag === "unicode") {
      const hex = child.attrs["hex"];
      if (hex) {
        const cp = parseInt(hex, 16);
        if (!Number.isNaN(cp)) unicodes.push(cp);
      }
    } else if (child.tag === "anchor") {
      const ax = parseFloat(child.attrs["x"] ?? "0") || 0;
      const ay = parseFloat(child.attrs["y"] ?? "0") || 0;
      const aName = child.attrs["name"] ?? "";
      if (aName) anchors.push({ name: aName, x: ax, y: ay });
    } else if (child.tag === "note") {
      note = child.text.trim() || undefined;
    } else if (child.tag === "outline") {
      for (const item of child.children) {
        if (item.tag === "component") {
          const base = item.attrs["base"];
          if (!base) continue;
          const comp: GlyphComponent = {
            baseGlyph: base,
            xOffset: parseFloat(item.attrs["xOffset"] ?? "0") || 0,
            yOffset: parseFloat(item.attrs["yOffset"] ?? "0") || 0
          };
          if (item.attrs["xScale"] !== undefined) comp.xScale = parseFloat(item.attrs["xScale"]);
          if (item.attrs["yScale"] !== undefined) comp.yScale = parseFloat(item.attrs["yScale"]);
          if (item.attrs["xyScale"] !== undefined) comp.xyScale = parseFloat(item.attrs["xyScale"]);
          if (item.attrs["yxScale"] !== undefined) comp.yxScale = parseFloat(item.attrs["yxScale"]);
          components.push(comp);
        } else if (item.tag === "contour") {
          const parsed = parseGlifContour(item);
          if (parsed) contours.push(parsed);
        }
      }
    }
  }

  const primaryUnicode = unicodes.length > 0 ? unicodes[0] : codepointForGlyphName(name);
  const extraUnicodes = unicodes.length > 1 ? unicodes.slice(1) : undefined;

  return {
    name,
    unicode: primaryUnicode,
    ...(extraUnicodes ? { unicodes: extraUnicodes } : {}),
    ...(primaryUnicode !== null ? { character: String.fromCodePoint(primaryUnicode) } : {}),
    status: "draft",
    advanceWidth,
    contours,
    anchors,
    components,
    ...(note ? { note } : {})
  };
}

interface RawGlifPoint {
  x: number;
  y: number;
  type?: string;
  smooth: boolean;
}

function parseGlifContour(contourNode: XmlNode): GlyphContour | null {
  const rawPts: RawGlifPoint[] = [];
  for (const pt of contourNode.children) {
    if (pt.tag !== "point") continue;
    rawPts.push({
      x: parseFloat(pt.attrs["x"] ?? "0") || 0,
      y: parseFloat(pt.attrs["y"] ?? "0") || 0,
      type: pt.attrs["type"],
      smooth: pt.attrs["smooth"] === "yes"
    });
  }
  if (rawPts.length === 0) return null;

  const isOpen = rawPts[0].type === "move";

  // Collect on-curve points along with the off-curve points immediately preceding each on-curve
  const onCurves: { pt: RawGlifPoint; offCurves: RawGlifPoint[] }[] = [];
  let pendingOff: RawGlifPoint[] = [];

  for (const pt of rawPts) {
    if (!pt.type || pt.type === "offcurve") {
      pendingOff.push(pt);
    } else {
      onCurves.push({ pt, offCurves: pendingOff });
      pendingOff = [];
    }
  }

  // If closed contour ends with trailing off-curve points, they belong to the segment ending at onCurves[0]
  if (!isOpen && pendingOff.length > 0 && onCurves.length > 0) {
    onCurves[0].offCurves = [...pendingOff, ...onCurves[0].offCurves];
  }

  if (onCurves.length === 0) return null;

  const n = onCurves.length;
  const nodes: GlyphNode[] = onCurves.map(({ pt }) => ({
    x: pt.x,
    y: pt.y,
    inX: pt.x,
    inY: pt.y,
    outX: pt.x,
    outY: pt.y,
    degree: 1,
    ...(pt.smooth ? { smooth: true } : {})
  }));

  const startIdx = isOpen ? 1 : 0;
  for (let i = startIdx; i < n; i++) {
    const prevIdx = (i - 1 + n) % n;
    const prev = nodes[prevIdx];
    const curr = nodes[i];
    const { pt, offCurves } = onCurves[i];

    if (pt.type === "curve" && offCurves.length >= 2) {
      prev.degree = 3;
      prev.outX = offCurves[0].x;
      prev.outY = offCurves[0].y;
      curr.inX = offCurves[offCurves.length - 1].x;
      curr.inY = offCurves[offCurves.length - 1].y;
    } else if (pt.type === "qcurve" && offCurves.length >= 1) {
      prev.degree = 2;
      prev.outX = offCurves[0].x;
      prev.outY = offCurves[0].y;
      curr.inX = offCurves[offCurves.length - 1].x;
      curr.inY = offCurves[offCurves.length - 1].y;
    } else {
      prev.degree = 1;
      prev.outX = prev.x;
      prev.outY = prev.y;
      curr.inX = curr.x;
      curr.inY = curr.y;
    }
  }

  return {
    closed: !isOpen,
    nodes
  };
}

// ============================================================================
// UFO v3 + Designspace 5.0 Serializer
// ============================================================================

function serializeSingleMasterUfo(
  project: FontProject,
  master: FontMaster,
  isDefault: boolean
): Map<string, string> {
  const files = new Map<string, string>();
  const m = master.metrics;

  // 1. metainfo.plist
  files.set(
    "metainfo.plist",
    serializePlist({
      creator: "com.artofufuk.ductus",
      formatVersion: 3
    })
  );

  // 2. fontinfo.plist
  const safeFamily = project.familyName.replace(/[^A-Za-z0-9]/g, "");
  const safeStyle = master.name.replace(/[^A-Za-z0-9]/g, "");
  const fontinfo: { [key: string]: PlistValue } = {
    familyName: project.familyName,
    styleName: master.name,
    postscriptFontName: isDefault ? project.postscriptName : `${safeFamily}-${safeStyle || "Regular"}`,
    versionMajor: project.versionMajor,
    versionMinor: project.versionMinor,
    unitsPerEm: m.unitsPerEm,
    ascender: m.ascender,
    descender: m.descender,
    capHeight: m.capHeight,
    xHeight: m.xHeight,
    italicAngle: m.italicAngle
  };
  if (project.copyright) fontinfo["copyright"] = project.copyright;
  if (project.trademark) fontinfo["trademark"] = project.trademark;
  if (project.designer) fontinfo["openTypeNameDesigner"] = project.designer;
  if (project.designerURL) fontinfo["openTypeNameDesignerURL"] = project.designerURL;
  if (project.manufacturer) fontinfo["openTypeNameManufacturer"] = project.manufacturer;
  if (project.manufacturerURL) fontinfo["openTypeNameManufacturerURL"] = project.manufacturerURL;
  if (project.license) fontinfo["openTypeNameLicense"] = project.license;
  if (project.licenseURL) fontinfo["openTypeNameLicenseURL"] = project.licenseURL;
  if (project.vendorID) fontinfo["openTypeOS2VendorID"] = project.vendorID;

  files.set("fontinfo.plist", serializePlist(fontinfo));

  // 3. layercontents.plist
  files.set("layercontents.plist", serializePlist([["public.default", "glyphs"]]));

  // 4. Determine glyph order
  const allGlyphNames = Object.keys(project.glyphs).filter(
    (name) => project.glyphs[name].export !== false
  );
  const glyphOrder = project.glyphOrder
    ? [
        ...project.glyphOrder.filter((n) => allGlyphNames.includes(n)),
        ...allGlyphNames.filter((n) => !project.glyphOrder!.includes(n))
      ]
    : allGlyphNames;

  // 5. lib.plist
  const libObj: { [key: string]: PlistValue } = {
    "public.glyphOrder": glyphOrder
  };
  const metricsKeysObj: { [key: string]: PlistValue } = {};
  for (const name of glyphOrder) {
    const g = project.glyphs[name];
    if (g.leftMetricsKey || g.rightMetricsKey || g.widthMetricsKey) {
      const mk: { [key: string]: PlistValue } = {};
      if (g.leftMetricsKey) mk["left"] = g.leftMetricsKey;
      if (g.rightMetricsKey) mk["right"] = g.rightMetricsKey;
      if (g.widthMetricsKey) mk["width"] = g.widthMetricsKey;
      metricsKeysObj[name] = mk;
    }
  }
  if (Object.keys(metricsKeysObj).length > 0) {
    libObj["com.ductus.metricsKeys"] = metricsKeysObj;
  }
  files.set("lib.plist", serializePlist(libObj));

  // 6. groups.plist
  const groupsObj: { [key: string]: PlistValue } = {};
  for (const [cls, members] of Object.entries(project.kerningClasses.left)) {
    if (members.length > 0) {
      groupsObj[toUfoKernName(cls)] = members;
    }
  }
  for (const [cls, members] of Object.entries(project.kerningClasses.right)) {
    if (members.length > 0) {
      groupsObj[toUfoKernName(cls)] = members;
    }
  }
  files.set("groups.plist", serializePlist(groupsObj));

  // 7. kerning.plist
  const kernObj: { [key: string]: { [key: string]: number } } = {};
  for (const pair of project.kerning) {
    const val = Math.round(pair.value);
    if (val === 0) continue;
    const leftKey = isLeftClass(pair.left) ? toUfoKernName(pair.left) : pair.left;
    const rightKey = isRightClass(pair.right) ? toUfoKernName(pair.right) : pair.right;
    if (!kernObj[leftKey]) kernObj[leftKey] = {};
    kernObj[leftKey][rightKey] = val;
  }
  files.set("kerning.plist", serializePlist(kernObj));

  // 8. features.fea
  files.set("features.fea", generateFeatures(project));

  // 9. glyphs/*.glif + glyphs/contents.plist
  const contentsObj: { [key: string]: string } = {};
  const usedFileNames = new Set<string>();

  for (const name of glyphOrder) {
    const glyph = project.glyphs[name];
    const layer = masterLayer(project, name, master.id) ?? {
      advanceWidth: glyph.advanceWidth,
      contours: glyph.contours,
      anchors: glyph.anchors,
      components: glyph.components
    };

    let fileName = ufoGlyphFileName(name);
    let suffix = 1;
    while (usedFileNames.has(fileName.toLowerCase())) {
      const stem = fileName.slice(0, -5);
      fileName = `${stem}_${suffix}.glif`;
      suffix++;
    }
    usedFileNames.add(fileName.toLowerCase());
    contentsObj[name] = fileName;

    const glifXml = renderGlifXml({
      name: glyph.name,
      unicode: glyph.unicode,
      unicodes: glyph.unicodes,
      advanceWidth: layer.advanceWidth,
      contours: layer.contours,
      anchors: layer.anchors,
      components: layer.components ?? [],
      note: glyph.note
    });
    files.set(`glyphs/${fileName}`, glifXml);
  }

  files.set("glyphs/contents.plist", serializePlist(contentsObj));

  return files;
}

/**
 * Serializes a FontProject into a pure Map<relativePath, fileText> containing
 * one UFO v3 directory per master ("<Family>-<Master>.ufo/...") plus "<Family>.designspace".
 */
export function serializeUfoSources(project: FontProject): Map<string, string> {
  const result = new Map<string, string>();
  const familySlug = safeFileSegment(project.familyName);
  const defId = defaultMasterId(project);

  const masters: FontMaster[] =
    project.masters.length > 0
      ? project.masters
      : [
          {
            id: defId,
            name: project.styleName || "Regular",
            location: Object.fromEntries(project.axes.map((a) => [a.tag, a.default])),
            metrics: project.metrics
          }
        ];

  const sourceEntries: { master: FontMaster; ufoDirName: string; isDefault: boolean }[] = [];

  for (const master of masters) {
    const masterSlug = safeFileSegment(master.name || master.id);
    const ufoDirName = `${familySlug}-${masterSlug}.ufo`;
    const isDefault = master.id === defId;
    sourceEntries.push({ master, ufoDirName, isDefault });

    const ufoFiles = serializeSingleMasterUfo(project, master, isDefault);
    for (const [relPath, content] of ufoFiles.entries()) {
      result.set(`${ufoDirName}/${relPath}`, content);
    }
  }

  // Build Designspace 5.0 XML
  const dsLines: string[] = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<designspace format="5.0">`
  ];

  // Axes
  dsLines.push(`  <axes>`);
  for (const axis of project.axes) {
    dsLines.push(
      `    <axis tag="${xmlEscape(axis.tag)}" name="${xmlEscape(axis.name)}" minimum="${formatNum(axis.min)}" default="${formatNum(axis.default)}" maximum="${formatNum(axis.max)}"/>`
    );
  }
  dsLines.push(`  </axes>`);

  // Sources
  dsLines.push(`  <sources>`);
  for (const { master, ufoDirName, isDefault } of sourceEntries) {
    dsLines.push(
      `    <source filename="${xmlEscape(ufoDirName)}" name="${xmlEscape(master.id)}" familyname="${xmlEscape(project.familyName)}" stylename="${xmlEscape(master.name)}">`
    );
    if (isDefault) {
      dsLines.push(`      <lib copy="1"/>`);
      dsLines.push(`      <features copy="1"/>`);
      dsLines.push(`      <info copy="1"/>`);
      dsLines.push(`      <groups copy="1"/>`);
    }
    dsLines.push(`      <location>`);
    for (const axis of project.axes) {
      const val = master.location[axis.tag] ?? axis.default;
      dsLines.push(
        `        <dimension name="${xmlEscape(axis.name)}" xvalue="${formatNum(val)}"/>`
      );
    }
    dsLines.push(`      </location>`);
    dsLines.push(`    </source>`);
  }
  dsLines.push(`  </sources>`);

  // Instances
  if (project.instances && project.instances.length > 0) {
    dsLines.push(`  <instances>`);
    for (const inst of project.instances) {
      const psAttr = inst.postscriptName
        ? ` postscriptfontname="${xmlEscape(inst.postscriptName)}"`
        : "";
      dsLines.push(
        `    <instance name="${xmlEscape(inst.name)}" familyname="${xmlEscape(project.familyName)}" stylename="${xmlEscape(inst.name)}"${psAttr}>`
      );
      dsLines.push(`      <location>`);
      for (const axis of project.axes) {
        const val = inst.location[axis.tag] ?? axis.default;
        dsLines.push(
          `        <dimension name="${xmlEscape(axis.name)}" xvalue="${formatNum(val)}"/>`
        );
      }
      dsLines.push(`      </location>`);
      dsLines.push(`    </instance>`);
    }
    dsLines.push(`  </instances>`);
  }

  dsLines.push(`</designspace>`);
  result.set(`${familySlug}.designspace`, dsLines.join("\n") + "\n");

  return result;
}

// ============================================================================
// UFO v3 & Designspace 5.0 Parsers
// ============================================================================

/**
 * Parses a UFO v3 file map (keys relative to the .ufo root, e.g. "fontinfo.plist", "glyphs/A_.glif")
 * into a single-master FontProject.
 */
export function parseUfo(files: Map<string, string>): FontProject {
  const fontinfoRaw = files.get("fontinfo.plist");
  const fi = (fontinfoRaw ? parsePlist(fontinfoRaw) : {}) as Record<string, PlistValue>;

  const familyName = String(fi["familyName"] ?? "Untitled");
  const styleName = String(fi["styleName"] ?? "Regular");
  const postscriptName = String(
    fi["postscriptFontName"] ??
      `${familyName.replace(/[^A-Za-z0-9]/g, "")}-${styleName.replace(/[^A-Za-z0-9]/g, "")}`
  );
  const versionMajor = typeof fi["versionMajor"] === "number" ? fi["versionMajor"] : 1;
  const versionMinor = typeof fi["versionMinor"] === "number" ? fi["versionMinor"] : 0;

  const metrics: FontVerticalMetrics = {
    unitsPerEm: typeof fi["unitsPerEm"] === "number" ? fi["unitsPerEm"] : 1000,
    ascender: typeof fi["ascender"] === "number" ? fi["ascender"] : 800,
    descender: typeof fi["descender"] === "number" ? fi["descender"] : -200,
    capHeight: typeof fi["capHeight"] === "number" ? fi["capHeight"] : 700,
    xHeight: typeof fi["xHeight"] === "number" ? fi["xHeight"] : 500,
    baseline: 0,
    italicAngle: typeof fi["italicAngle"] === "number" ? fi["italicAngle"] : 0,
    lineGap: 0
  };

  // lib.plist
  const libRaw = files.get("lib.plist");
  const lib = (libRaw ? parsePlist(libRaw) : {}) as Record<string, PlistValue>;
  const glyphOrder = Array.isArray(lib["public.glyphOrder"])
    ? (lib["public.glyphOrder"] as string[])
    : undefined;
  const metricsKeysLib =
    lib["com.ductus.metricsKeys"] && typeof lib["com.ductus.metricsKeys"] === "object"
      ? (lib["com.ductus.metricsKeys"] as Record<string, Record<string, string>>)
      : undefined;

  // groups.plist
  const kerningClasses: KerningClasses = { left: {}, right: {} };
  const groupsRaw = files.get("groups.plist");
  if (groupsRaw) {
    const groups = parsePlist(groupsRaw) as Record<string, PlistValue> | null;
    if (groups && typeof groups === "object") {
      for (const [groupName, members] of Object.entries(groups)) {
        if (!Array.isArray(members)) continue;
        const memberNames = members.map(String);
        if (isLeftClass(groupName)) {
          kerningClasses.left[groupName] = memberNames;
        } else if (isRightClass(groupName)) {
          kerningClasses.right[groupName] = memberNames;
        }
      }
    }
  }

  // kerning.plist
  const kerning: KerningPair[] = [];
  const kerningRaw = files.get("kerning.plist");
  if (kerningRaw) {
    const kernDict = parsePlist(kerningRaw) as Record<string, Record<string, number>> | null;
    if (kernDict && typeof kernDict === "object") {
      for (const [left, rights] of Object.entries(kernDict)) {
        if (!rights || typeof rights !== "object") continue;
        for (const [right, value] of Object.entries(rights)) {
          if (typeof value === "number" && value !== 0) {
            kerning.push({
              left,
              right,
              value,
              exception: !isLeftClass(left) || !isRightClass(right)
            });
          }
        }
      }
    }
  }

  // glyphs/contents.plist + glyphs/*.glif
  const glyphs: Record<string, GlyphData> = {};
  const contentsRaw = files.get("glyphs/contents.plist");
  const contentsDict = (contentsRaw ? parsePlist(contentsRaw) : null) as Record<string, string> | null;

  if (contentsDict && typeof contentsDict === "object") {
    for (const [gName, fileName] of Object.entries(contentsDict)) {
      const glifXml = files.get(`glyphs/${fileName}`);
      if (!glifXml) continue;
      const parsed = parseGlifXml(glifXml, gName);
      if (parsed) {
        const mk = metricsKeysLib?.[parsed.name];
        if (mk) {
          if (mk["left"]) parsed.leftMetricsKey = mk["left"];
          if (mk["right"]) parsed.rightMetricsKey = mk["right"];
          if (mk["width"]) parsed.widthMetricsKey = mk["width"];
        }
        glyphs[parsed.name] = parsed;
      }
    }
  } else {
    // Fallback: scan any glyphs/*.glif keys directly
    for (const [key, xml] of files.entries()) {
      if (key.startsWith("glyphs/") && key.endsWith(".glif")) {
        const fallbackName = key.slice(7, -5);
        const parsed = parseGlifXml(xml, fallbackName);
        if (parsed) glyphs[parsed.name] = parsed;
      }
    }
  }

  const masterId = safeFileSegment(styleName) || "regular";
  const master: FontMaster = {
    id: masterId,
    name: styleName,
    location: {},
    metrics
  };

  return {
    schemaVersion: "1.0",
    id: safeFileSegment(`${familyName}-${styleName}`).toLowerCase(),
    familyName,
    styleName,
    postscriptName,
    versionMajor,
    versionMinor,
    ...(typeof fi["copyright"] === "string" ? { copyright: fi["copyright"] } : {}),
    ...(typeof fi["trademark"] === "string" ? { trademark: fi["trademark"] } : {}),
    ...(typeof fi["openTypeNameDesigner"] === "string" ? { designer: fi["openTypeNameDesigner"] } : {}),
    ...(typeof fi["openTypeNameDesignerURL"] === "string" ? { designerURL: fi["openTypeNameDesignerURL"] } : {}),
    ...(typeof fi["openTypeNameManufacturer"] === "string" ? { manufacturer: fi["openTypeNameManufacturer"] } : {}),
    ...(typeof fi["openTypeNameManufacturerURL"] === "string" ? { manufacturerURL: fi["openTypeNameManufacturerURL"] } : {}),
    ...(typeof fi["openTypeNameLicense"] === "string" ? { license: fi["openTypeNameLicense"] } : {}),
    ...(typeof fi["openTypeNameLicenseURL"] === "string" ? { licenseURL: fi["openTypeNameLicenseURL"] } : {}),
    ...(typeof fi["openTypeOS2VendorID"] === "string" ? { vendorID: fi["openTypeOS2VendorID"] } : {}),
    ...(glyphOrder ? { glyphOrder } : {}),
    metrics,
    axes: [],
    masters: [master],
    activeMasterId: masterId,
    glyphs,
    kerning,
    kerningClasses,
    features: []
  };
}

/**
 * Parses a Designspace 5.0 XML string plus its referenced UFO file maps into a multi-master FontProject.
 */
export function parseDesignspace(
  designspaceXml: string,
  ufos: Map<string, Map<string, string>>
): FontProject {
  const root = parseXml(designspaceXml);
  if (!root || root.tag !== "designspace") {
    throw new Error("Invalid designspace XML: missing <designspace> root element.");
  }

  // 1. Parse axes
  const axes: DesignAxis[] = [];
  const axisNameToTag = new Map<string, string>();
  const axesNode = root.children.find((c) => c.tag === "axes");
  if (axesNode) {
    for (const ax of axesNode.children) {
      if (ax.tag !== "axis") continue;
      const tag = ax.attrs["tag"] ?? "wght";
      const name = ax.attrs["name"] ?? tag;
      const min = parseFloat(ax.attrs["minimum"] ?? "0");
      const def = parseFloat(ax.attrs["default"] ?? String(min));
      const max = parseFloat(ax.attrs["maximum"] ?? String(def));
      axes.push({ tag, name, min, default: def, max });
      axisNameToTag.set(name, tag);
    }
  }

  const parseLocation = (locNode?: XmlNode): Record<string, number> => {
    const loc: Record<string, number> = {};
    if (!locNode) return loc;
    for (const dim of locNode.children) {
      if (dim.tag !== "dimension") continue;
      const dimName = dim.attrs["name"] ?? "";
      const tag = axisNameToTag.get(dimName) ?? dimName;
      const val = parseFloat(dim.attrs["xvalue"] ?? "0");
      loc[tag] = val;
    }
    return loc;
  };

  // 2. Parse sources
  interface ParsedSource {
    filename: string;
    id: string;
    familyName?: string;
    styleName?: string;
    location: Record<string, number>;
    project: FontProject;
  }

  const sources: ParsedSource[] = [];
  const sourcesNode = root.children.find((c) => c.tag === "sources");
  if (sourcesNode) {
    for (const src of sourcesNode.children) {
      if (src.tag !== "source") continue;
      const filename = src.attrs["filename"] ?? "";
      const ufoMap = ufos.get(filename);
      if (!ufoMap) continue;
      const parsedUfo = parseUfo(ufoMap);
      const locNode = src.children.find((c) => c.tag === "location");
      const location = parseLocation(locNode);
      const styleName = src.attrs["stylename"] || parsedUfo.styleName;
      const id = src.attrs["name"] || safeFileSegment(styleName) || `master_${sources.length}`;
      sources.push({
        filename,
        id,
        familyName: src.attrs["familyname"] || parsedUfo.familyName,
        styleName,
        location,
        project: parsedUfo
      });
    }
  }

  if (sources.length === 0) {
    throw new Error("Designspace contains no resolvable UFO sources.");
  }

  // 3. Identify default source (matches every axis default, or first source)
  let defaultIdx = sources.findIndex((s) =>
    axes.every((a) => (s.location[a.tag] ?? a.default) === a.default)
  );
  if (defaultIdx < 0) defaultIdx = 0;

  const baseSource = sources[defaultIdx];
  const baseProject = baseSource.project;

  // 4. Build masters list
  const masters: FontMaster[] = sources.map((s) => ({
    id: s.id,
    name: s.styleName || s.id,
    location: s.location,
    metrics: s.project.metrics
  }));

  // 5. Merge non-default source glyphs into layers[masterId]
  const mergedGlyphs: Record<string, GlyphData> = {};
  for (const [gName, g] of Object.entries(baseProject.glyphs)) {
    mergedGlyphs[gName] = {
      ...g,
      layers: undefined
    };
  }

  for (let i = 0; i < sources.length; i++) {
    if (i === defaultIdx) continue;
    const src = sources[i];
    for (const [gName, mg] of Object.entries(src.project.glyphs)) {
      const target = mergedGlyphs[gName];
      if (!target) continue;
      const layer: GlyphLayer = {
        advanceWidth: mg.advanceWidth,
        contours: mg.contours,
        anchors: mg.anchors,
        components: mg.components
      };
      target.layers = {
        ...(target.layers ?? {}),
        [src.id]: layer
      };
    }
  }

  // 6. Parse instances
  const instances: FontInstance[] = [];
  const instancesNode = root.children.find((c) => c.tag === "instances");
  if (instancesNode) {
    for (const inst of instancesNode.children) {
      if (inst.tag !== "instance") continue;
      const locNode = inst.children.find((c) => c.tag === "location");
      instances.push({
        name: inst.attrs["stylename"] || inst.attrs["name"] || "Instance",
        ...(inst.attrs["postscriptfontname"]
          ? { postscriptName: inst.attrs["postscriptfontname"] }
          : {}),
        location: parseLocation(locNode)
      });
    }
  }

  return {
    ...baseProject,
    familyName: baseSource.familyName || baseProject.familyName,
    styleName: baseSource.styleName || baseProject.styleName,
    axes,
    masters,
    activeMasterId: baseSource.id,
    ...(instances.length > 0 ? { instances } : {}),
    glyphs: mergedGlyphs
  };
}
