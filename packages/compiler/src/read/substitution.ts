/** The substitutions of a GSUB table as feature code. */
import type { OpenTypeFeatureSpec } from "@ductus/shared";
import type { View } from "../validate/context.js";
import { list16, readCoverage, type LayoutTable } from "./layout.js";
import { contextRules, featureCode, lookupsUsed, LookupWriter, type ClassNames, type GlyphNames, type RuleWriter } from "./rules.js";

export interface FeatureSource {
  /** Glyph classes and lookups, which the features refer to. */
  header: string;
  features: OpenTypeFeatureSpec[];
  warnings: string[];
}

/** Built again from the other features when a font is compiled. */
const isRead = (tag: string) => tag !== "aalt";

export function readSubstitutions(table: LayoutTable, names: GlyphNames, classes: ClassNames): FeatureSource {
  const writer = new LookupWriter(table.lookups, names, classes, ({ type, subtables }, _, own) => [subtables.flatMap((t) => rulesOf(type, t, own))], {
    prefix: "sub",
    title: "Substitution",
  });
  // Lookups run in the order in which they are written, whatever the order of the features
  for (const index of lookupsUsed(table, isRead)) writer.write(index);
  const tags = [...new Set(table.uses.map(({ tag }) => tag))].filter(isRead);
  const features = tags.flatMap((tag): OpenTypeFeatureSpec[] => {
    const code = featureCode(table.uses.filter((use) => use.tag === tag), (index) => writer.write(index));
    return code === "" ? [] : [{ tag, title: tag, enabled: true, autoGenerate: false, code }];
  });
  return { header: writer.blocks.join("\n\n"), features, warnings: writer.warnings };
}

function rulesOf(type: number, t: View, writer: RuleWriter): string[] {
  const { nameOf } = writer.names;
  const format = t.u16(0);
  if (type === 5 || type === 6) return contextRules(t, type === 6, "sub", writer);
  const covered = readCoverage(t, t.u16(2));
  switch (type) {
    case 1:
      return covered.map((gid, i) => `sub ${nameOf(gid)} by ${nameOf(format === 1 ? (gid + t.i16(4)) & 0xffff : t.u16(6 + i * 2))};`);
    case 2:
      return covered.map((gid, i) => {
        const at = t.u16(6 + i * 2);
        const output = list16(t, at + 2, t.u16(at));
        return `sub ${nameOf(gid)} by ${output.length > 0 ? output.map(nameOf).join(" ") : "NULL"};`;
      });
    case 3:
      return covered.map((gid, i) => {
        const at = t.u16(6 + i * 2);
        return `sub ${nameOf(gid)} from [${list16(t, at + 2, t.u16(at)).map(nameOf).join(" ")}];`;
      });
    case 4:
      return covered.flatMap((gid, i) => {
        const set = t.u16(6 + i * 2);
        return list16(t, set + 2, t.u16(set)).map((offset) => {
          const at = set + offset;
          const rest = list16(t, at + 4, t.u16(at + 2) - 1);
          return `sub ${[gid, ...rest].map(nameOf).join(" ")} by ${nameOf(t.u16(at))};`;
        });
      });
    case 8: {
      const back = list16(t, 6, t.u16(4)).map((at) => readCoverage(t, at));
      const aheadAt = 6 + back.length * 2;
      const ahead = list16(t, aheadAt + 2, t.u16(aheadAt)).map((at) => readCoverage(t, at));
      const outputAt = aheadAt + 2 + ahead.length * 2;
      const context = (sets: number[][]) => sets.map((set) => writer.group(set)).join(" ");
      return covered.map((gid, i) =>
        `rsub ${context([...back].reverse())} ${nameOf(gid)}' ${context(ahead)} by ${nameOf(t.u16(outputAt + 2 + i * 2))};`.replace(/ +/g, " ")
      );
    }
    default:
      return [];
  }
}
