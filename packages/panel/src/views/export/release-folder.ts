/** What a release has beside its fonts: data about it, its features, a page that shows it and its license. */
import { generateFeatures } from "@ductus/font-engine";
import { buildWebTest } from "@ductus/font-engine/web-test";
import type { FontProject } from "@ductus/shared";

export const versionOf = ({ versionMajor, versionMinor }: FontProject): string => `${versionMajor ?? 1}.${versionMinor ?? 0}`;

function metadata(font: FontProject): string {
  const { familyName, styleName, postscriptName, vendorID, designer, designerURL, manufacturer, manufacturerURL, license, licenseURL, trademark, copyright, metrics } = font;
  const about = {
    familyName,
    styleName,
    postscriptName,
    version: versionOf(font),
    vendorID,
    designer,
    designerURL,
    manufacturer,
    manufacturerURL,
    license,
    licenseURL,
    trademark,
    copyright,
    description: font.description ?? "",
    sampleText: font.sampleText ?? "",
    note: font.note ?? "",
    metrics,
    glyphCount: Object.keys(font.glyphs).length,
    kerningPairCount: font.kerning.length,
    exportedAt: new Date().toISOString()
  };
  return JSON.stringify(about, null, 2);
}

const WEB_FORMATS = { woff2: "woff2", ttf: "truetype", otf: "opentype" } as const;

/** Names and contents of the files. `fonts` are the names of those in the folder `fonts`. */
export function companionsOf(font: FontProject, fonts: readonly string[], isVariable: boolean): [name: string, content: string][] {
  const features = generateFeatures(font);
  // The smallest that a browser can read
  const shown = fonts.find((name) => name.endsWith(".woff2")) ?? fonts[0];
  const { license, licenseURL, copyright } = font;
  return [
    ["metadata.json", metadata(font)],
    ["features.fea", features],
    ...(shown
      ? [["specimen.html", buildWebTest(font, { source: `./fonts/${encodeURIComponent(shown)}`, format: WEB_FORMATS[shown.split(".").pop() as keyof typeof WEB_FORMATS], features, isVariable })] as [string, string]]
      : []),
    ...(license ? [["LICENSE.txt", `${license}\n${licenseURL || ""}\n${copyright || ""}\n`] as [string, string]] : [])
  ];
}
