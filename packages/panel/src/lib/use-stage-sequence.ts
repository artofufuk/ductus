/** The letters in the kerning stage: typed there, chosen in the sheet, or the pair chosen in the list. */
import { glyphNameForCodepoint } from "@ductus/font-engine";
import type { FontProject } from "@ductus/shared";
import { useMemo, useState } from "react";
import { useKernMaster } from "./kern-master";

const MAX_PAIRS = 300;
const isLetter = (name: string) => name !== ".notdef" && name !== "space";

export function useStageSequence(project: FontProject) {
  const { kerning } = useKernMaster(project).view;
  const [isTyping, setTyping] = useState(false);
  const [typedText, setTypedText] = useState("");
  const [chosenNames, setChosenNames] = useState<string[]>([]);
  const [pair, setPair] = useState<[string, string] | null>(null);
  const [pairIndex, setPairIndex] = useState(0);

  const sequence = useMemo(() => {
    if (isTyping && typedText.trim() !== "") {
      const byCharacter = new Map(Object.values(project.glyphs).map((glyph) => [glyph.character, glyph.name]));
      const names = [...typedText].map((char) => (char === " " ? "space" : (byCharacter.get(char) ?? glyphNameForCodepoint(char.codePointAt(0)!))));
      return names.length === 1 ? [names[0], names[0]] : names;
    }
    if (chosenNames.length >= 2) return chosenNames;
    if (pair) return [...pair];
    const all = Object.keys(project.glyphs).filter(isLetter);
    const letters = all.filter((name) => /^\p{L}$/u.test(project.glyphs[name].character ?? ""));
    const names = letters.length > 0 ? letters : all;
    return names.length > 0 ? [names[0], names[1] ?? names[0]] : ["A", "V"];
  }, [isTyping, typedText, chosenNames, pair, project.glyphs]);

  /** Those with kerning first, then all others. */
  const pairs = useMemo(() => {
    const found = new Map<string, [string, string]>();
    for (const { left, right } of kerning) found.set(`${left}|${right}`, [left, right]);
    const names = Object.keys(project.glyphs).filter(isLetter).sort((a, b) => a.localeCompare(b));
    for (const left of names) {
      for (const right of names) {
        if (found.size >= MAX_PAIRS) return [...found.values()];
        found.set(`${left}|${right}`, [left, right]);
      }
    }
    return [...found.values()];
  }, [project.glyphs, kerning]);

  const stepPair = (direction: -1 | 1) => {
    if (pairs.length === 0) return;
    const at = pairs.findIndex(([left, right]) => left === sequence[0] && right === sequence[1]);
    setPair(pairs[at < 0 ? 0 : (at + direction + pairs.length) % pairs.length]);
    setPairIndex(0);
  };

  /** Goes to a pair where it stands among the chosen letters, or shows it by itself. */
  const showPair = (left: string, right: string) => {
    const at = chosenNames.findIndex((name, i) => name === left && chosenNames[i + 1] === right);
    if (chosenNames.length >= 2) {
      if (at >= 0) setPairIndex(at);
      return;
    }
    setPair([left, right]);
    setPairIndex(0);
  };

  return { sequence, chosenNames, setChosenNames, isTyping, setTyping, typedText, setTypedText, pairIndex, setPairIndex, stepPair, showPair };
}
