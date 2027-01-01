/** OpenType BASE table reader: emits `table BASE { ... } BASE;` FEA for round-trip. */
import type { View } from "../validate/context.js";

const tagAt = (t: View, at: number) => String.fromCharCode(t.u8(at), t.u8(at + 1), t.u8(at + 2), t.u8(at + 3));

function readAxis(t: View, axisAt: number, prefix: "HorizAxis" | "VertAxis"): string[] {
  if (axisAt === 0 || axisAt + 4 > t.length) return [];
  const tagListOff = t.u16(axisAt);
  const scriptListOff = t.u16(axisAt + 2);
  if (tagListOff === 0 || scriptListOff === 0) return [];
  const tagListAt = axisAt + tagListOff;
  const tagCount = t.u16(tagListAt);
  t.checkCount(tagListAt + 2, tagCount, 4);
  const tags = Array.from({ length: tagCount }, (_, i) => tagAt(t, tagListAt + 2 + i * 4));
  const scriptListAt = axisAt + scriptListOff;
  const scriptCount = t.u16(scriptListAt);
  t.checkCount(scriptListAt + 2, scriptCount, 6);

  const scriptEntries: string[] = [];
  const minMaxLines: string[] = [];
  for (let i = 0; i < scriptCount; i++) {
    const recAt = scriptListAt + 2 + i * 6;
    const scriptTag = tagAt(t, recAt);
    const scriptAt = scriptListAt + t.u16(recAt + 4);
    const baseValuesOff = t.u16(scriptAt);
    const minMaxOff = t.u16(scriptAt + 2);
    if (baseValuesOff !== 0) {
      const bvAt = scriptAt + baseValuesOff;
      const defaultIdx = t.u16(bvAt);
      const count = t.u16(bvAt + 2);
      const coords: number[] = [];
      for (let c = 0; c < count; c++) {
        const coordOff = t.u16(bvAt + 4 + c * 2);
        const coordAt = bvAt + coordOff;
        coords.push(coordOff !== 0 && coordAt + 4 <= t.length ? t.i16(coordAt + 2) : 0);
      }
      const defTag = tags[defaultIdx] ?? tags[0] ?? "romn";
      scriptEntries.push(`${scriptTag} ${defTag} ${coords.join(" ")}`);
    }
    if (minMaxOff !== 0) {
      const mmAt = scriptAt + minMaxOff;
      if (mmAt + 6 <= t.length) {
        const minOff = t.u16(mmAt);
        const maxOff = t.u16(mmAt + 2);
        const minVal = minOff !== 0 && mmAt + minOff + 4 <= t.length ? String(t.i16(mmAt + minOff + 2)) : "NULL";
        const maxVal = maxOff !== 0 && mmAt + maxOff + 4 <= t.length ? String(t.i16(mmAt + maxOff + 2)) : "NULL";
        if (minVal !== "NULL" || maxVal !== "NULL") {
          minMaxLines.push(`  ${prefix}.MinMax ${scriptTag} dflt ${minVal} ${maxVal};`);
        }
      }
    }
  }
  if (tags.length === 0 || scriptEntries.length === 0) return [];
  return [
    `  ${prefix}.BaseTagList ${tags.join(" ")};`,
    `  ${prefix}.BaseScriptList ${scriptEntries.join(", ")};`,
    ...minMaxLines,
  ];
}

/** Reads a BASE table into a `table BASE { ... } BASE;` FEA block, or empty string when absent. */
export function readBaseTable(base: View | undefined): string {
  if (!base || base.length < 8) return "";
  const horizLines = readAxis(base, base.u16(4), "HorizAxis");
  const vertLines = readAxis(base, base.u16(6), "VertAxis");
  const lines = [...horizLines, ...vertLines];
  return lines.length > 0 ? `table BASE {\n${lines.join("\n")}\n} BASE;` : "";
}
