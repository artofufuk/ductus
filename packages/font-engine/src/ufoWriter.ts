import fs from "node:fs/promises";
import path from "node:path";
import type { FontProject, GlyphData } from "@glyphometry-studio/shared";

function xmlEscape(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function glyphFileName(name: string): string {
  // UFO 3 filename convention: append '_' after uppercase letters to avoid case-insensitive FS collisions
  return (
    name
      .replace(/([A-Z])/g, "$1_")
      .replace(/[^A-Za-z0-9._-]/g, "_") + ".glif"
  );
}

export function renderGlifXml(glyph: GlyphData): string {
  const lines: string[] = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<glyph name="${xmlEscape(glyph.name)}" format="2">`,
    `  <advance width="${Math.round(glyph.advanceWidth)}"/>`
  ];

  if (glyph.unicode !== null) {
    lines.push(
      `  <unicode hex="${glyph.unicode.toString(16).toUpperCase().padStart(4, "0")}"/>`
    );
  }

  for (const anchor of glyph.anchors) {
    lines.push(
      `  <anchor x="${Math.round(anchor.x)}" y="${Math.round(anchor.y)}" name="${xmlEscape(anchor.name)}"/>`
    );
  }

  lines.push(`  <outline>`);

  for (const comp of glyph.components) {
    lines.push(
      `    <component base="${xmlEscape(comp.baseGlyph)}" xOffset="${comp.xOffset}" yOffset="${comp.yOffset}"/>`
    );
  }

  for (const contour of glyph.contours) {
    if (contour.nodes.length === 0) continue;
    lines.push(`    <contour>`);
    const nodes = contour.nodes;
    for (let i = 0; i < nodes.length; i++) {
      const prev = nodes[(i - 1 + nodes.length) % nodes.length];
      const curr = nodes[i];
      if (prev.degree === 3) {
        lines.push(`      <point x="${Math.round(prev.outX)}" y="${Math.round(prev.outY)}"/>`);
        lines.push(`      <point x="${Math.round(curr.inX)}" y="${Math.round(curr.inY)}"/>`);
        lines.push(
          `      <point x="${Math.round(curr.x)}" y="${Math.round(curr.y)}" type="curve"${curr.smooth ? ' smooth="yes"' : ""}/>`
        );
      } else if (prev.degree === 2) {
        lines.push(`      <point x="${Math.round(prev.outX)}" y="${Math.round(prev.outY)}"/>`);
        lines.push(
          `      <point x="${Math.round(curr.x)}" y="${Math.round(curr.y)}" type="qcurve"${curr.smooth ? ' smooth="yes"' : ""}/>`
        );
      } else {
        lines.push(
          `      <point x="${Math.round(curr.x)}" y="${Math.round(curr.y)}" type="line"/>`
        );
      }
    }
    lines.push(`    </contour>`);
  }

  lines.push(`  </outline>`, `</glyph>`);
  return lines.join("\n") + "\n";
}

/**
 * Exports a FontProject as a clean, Git-friendly UFO v3 directory plus a
 * `.designspace` manifest ready for `fontc` or `fontmake`.
 */
export async function exportProjectToUfo(
  project: FontProject,
  outputDir: string
): Promise<{ ufoDir: string; designspacePath: string; glyphCount: number }> {
  const safeBase = project.postscriptName.replace(/[^A-Za-z0-9_-]/g, "_");
  const ufoDir = path.join(outputDir, `${safeBase}.ufo`);
  const glyphsDir = path.join(ufoDir, "glyphs");

  await fs.mkdir(glyphsDir, { recursive: true });

  // 1. metainfo.plist
  await fs.writeFile(
    path.join(ufoDir, "metainfo.plist"),
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>creator</key>
  <string>com.artofufuk.glyphometry.studio</string>
  <key>formatVersion</key>
  <integer>3</integer>
</dict>
</plist>
`,
    "utf8"
  );

  // 2. fontinfo.plist
  const m = project.metrics;
  await fs.writeFile(
    path.join(ufoDir, "fontinfo.plist"),
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>familyName</key>
  <string>${xmlEscape(project.familyName)}</string>
  <key>styleName</key>
  <string>${xmlEscape(project.styleName)}</string>
  <key>postscriptFontName</key>
  <string>${xmlEscape(project.postscriptName)}</string>
  <key>versionMajor</key>
  <integer>${project.versionMajor}</integer>
  <key>versionMinor</key>
  <integer>${project.versionMinor}</integer>
  <key>unitsPerEm</key>
  <integer>${m.unitsPerEm}</integer>
  <key>ascender</key>
  <integer>${m.ascender}</integer>
  <key>descender</key>
  <integer>${m.descender}</integer>
  <key>capHeight</key>
  <integer>${m.capHeight}</integer>
  <key>xHeight</key>
  <integer>${m.xHeight}</integer>
  <key>italicAngle</key>
  <real>${m.italicAngle}</real>
</dict>
</plist>
`,
    "utf8"
  );

  // 3. glyphs/*.glif + glyphs/contents.plist
  const contentsEntries: string[] = [];
  const glyphValues = Object.values(project.glyphs);
  for (const glyph of glyphValues) {
    const fileName = glyphFileName(glyph.name);
    await fs.writeFile(path.join(glyphsDir, fileName), renderGlifXml(glyph), "utf8");
    contentsEntries.push(
      `  <key>${xmlEscape(glyph.name)}</key>\n  <string>${xmlEscape(fileName)}</string>`
    );
  }

  await fs.writeFile(
    path.join(glyphsDir, "contents.plist"),
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
${contentsEntries.join("\n")}
</dict>
</plist>
`,
    "utf8"
  );

  // 4. kerning.plist
  const kernByLeft = new Map<string, { right: string; value: number }[]>();
  for (const pair of project.kerning) {
    const list = kernByLeft.get(pair.left) ?? [];
    list.push({ right: pair.right, value: pair.value });
    kernByLeft.set(pair.left, list);
  }
  const kernBlocks: string[] = [];
  for (const [left, rights] of kernByLeft.entries()) {
    const inner = rights
      .map(
        (r) =>
          `    <key>${xmlEscape(r.right)}</key>\n    <integer>${Math.round(r.value)}</integer>`
      )
      .join("\n");
    kernBlocks.push(`  <key>${xmlEscape(left)}</key>\n  <dict>\n${inner}\n  </dict>`);
  }
  await fs.writeFile(
    path.join(ufoDir, "kerning.plist"),
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
${kernBlocks.join("\n")}
</dict>
</plist>
`,
    "utf8"
  );

  // 5. features.fea
  const feaBody = project.features
    .filter((f) => f.enabled)
    .map((f) => `# --- ${f.tag}: ${f.title} ---\n${f.code}`)
    .join("\n\n");
  await fs.writeFile(path.join(ufoDir, "features.fea"), feaBody + "\n", "utf8");

  // 6. .designspace manifest
  const designspacePath = path.join(outputDir, `${safeBase}.designspace`);
  const axesXml = project.axes
    .map(
      (a) =>
        `    <axis tag="${xmlEscape(a.tag)}" name="${xmlEscape(a.name)}" minimum="${a.min}" default="${a.default}" maximum="${a.max}"/>`
    )
    .join("\n");

  await fs.writeFile(
    designspacePath,
    `<?xml version='1.0' encoding='UTF-8'?>
<designspace format="5.0">
  <axes>
${axesXml}
  </axes>
  <sources>
    <source filename="${xmlEscape(path.basename(ufoDir))}" name="${xmlEscape(project.styleName)}" familyname="${xmlEscape(project.familyName)}" stylename="${xmlEscape(project.styleName)}">
      <location>
${project.axes
  .map((a) => `        <dimension name="${xmlEscape(a.name)}" xvalue="${a.default}"/>`)
  .join("\n")}
      </location>
    </source>
  </sources>
</designspace>
`,
    "utf8"
  );

  return { ufoDir, designspacePath, glyphCount: glyphValues.length };
}
