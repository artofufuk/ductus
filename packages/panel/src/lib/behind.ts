/** Which other masters are shown behind the letters on the artboards. A habit of the person, and no part of the font. */
import { artboardMasterId, createOutlineResolver, masterDrawing, masterLayer } from "@ductus/font-engine";
import type { FontProject, GlyphContour } from "@ductus/shared";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { isRunningInIllustrator } from "./cep";
import { showBehindInIllustrator } from "./illustrator";

const KEY = "ductus.behind.v1";
export const ALL_MASTERS = "*";
const DELAY_MS = 350;
/** Illustrator looks through all artboards for each part, which costs more than drawing sixty letters. */
const BATCH = 60;
const BATCH_NODES = 3000;
/** Drawing the letters of other masters for more takes Illustrator too long. */
const MOST_GLYPHS = 400;

const listeners = new Set<() => void>();
const read = () => window.localStorage.getItem(KEY) ?? "";

/** The name of a master rather than its number, so that the choice holds for other fonts; "" for none. */
export function showBehind(choice: string): void {
  window.localStorage.setItem(KEY, choice);
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  // The Masters panel may stand on its own
  const onStorage = ({ key }: StorageEvent) => key === KEY && listener();
  listeners.add(listener);
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
};

export const useBehind = () => useSyncExternalStore(subscribe, read);

/** The outlines of the chosen masters for each letter on an artboard. */
export function outlinesBehind(project: FontProject, choice: string): { glyphName: string; contours: GlyphContour[] }[] {
  const shown = artboardMasterId(project);
  const masters = project.masters.filter(({ id, name }) => id !== shown && (choice === ALL_MASTERS || name === choice));
  if (masters.length === 0) return [];
  return Object.values(project.glyphs)
    .filter(({ sourceDrawing }) => sourceDrawing)
    .slice(0, MOST_GLYPHS)
    .flatMap(({ name }) => masters.map(({ id }) => ({ glyphName: name, contours: masterDrawing(project, name, id)?.contours ?? [] })))
    .filter(({ contours }) => contours.length > 0);
}

const outlineWithParts = createOutlineResolver();
const partsOf = new WeakMap<GlyphContour[], GlyphContour[]>();

/** The parts of letters that have an artboard: they are no paths there, and are shown where the font has them. */
export function partsBehind(project: FontProject): { glyphName: string; contours: GlyphContour[] }[] {
  const shown = artboardMasterId(project);
  return Object.values(project.glyphs).filter(({ sourceDrawing, components }) => sourceDrawing && components.length > 0).flatMap(({ name }) => {
    const all = outlineWithParts(project, name, shown);
    const parts = partsOf.get(all) ?? all.slice(masterLayer(project, name, shown)?.contours.length ?? 0);
    partsOf.set(all, parts);
    return parts.length > 0 ? [{ glyphName: name, contours: parts }] : [];
  });
}

/** What is behind the letters, by their names. */
export function behindByLetter(project: FontProject, choice: string): Map<string, GlyphContour[][]> {
  const found = new Map<string, GlyphContour[][]>();
  for (const { glyphName, contours } of [...outlinesBehind(project, choice), ...partsBehind(project)]) {
    const own = found.get(glyphName);
    if (own) own.push(contours);
    else found.set(glyphName, [contours]);
  }
  return found;
}

const isSame = (a: GlyphContour[][] | undefined, b: GlyphContour[][] | undefined) => a === b || (a !== undefined && b !== undefined && a.length === b.length && a.every((contours, i) => contours === b[i]));

/** The next few letters behind which something else has to be drawn, and those with nothing behind them any more. Null when all is as it should be. */
export function nextBehind(drawn: ReadonlyMap<string, GlyphContour[][]>, wanted: ReadonlyMap<string, GlyphContour[][]>): { names: string[]; gone: string[] } | null {
  const names: string[] = [];
  let nodes = 0;
  for (const [name, own] of wanted) {
    if (isSame(drawn.get(name), own)) continue;
    nodes += own.reduce((sum, contours) => contours.reduce((all, contour) => all + contour.nodes.length, sum), 0);
    if (names.length === BATCH || (names.length > 0 && nodes > BATCH_NODES)) break;
    names.push(name);
  }
  const gone = [...drawn.keys()].filter((name) => !wanted.has(name));
  return names.length > 0 || gone.length > 0 ? { names, gone } : null;
}

/** Keeps what is behind the letters of a document as the font has it. `isBusy` says that Illustrator has other work to do first. */
export function useOutlinesBehind(project: FontProject, isBusy: () => boolean, documentName: () => string): void {
  const choice = useBehind();
  const drawn = useRef<{ document: string | null; letters: Map<string, GlyphContour[][]> }>({ document: null, letters: new Map() });
  const run = useRef(0);
  useEffect(() => {
    if (!isRunningInIllustrator()) return;
    const mine = ++run.current;
    let timer = 0;
    const attempt = async (): Promise<void> => {
      if (mine !== run.current) return;
      if (isBusy()) {
        timer = window.setTimeout(() => void attempt(), DELAY_MS);
        return;
      }
      const wanted = behindByLetter(project, choice);
      const { unitsPerEm, descender } = project.metrics;
      const document = documentName();
      // Of another document it is not known what is there
      if (drawn.current.document !== document) drawn.current = { document: null, letters: new Map() };
      const { letters } = drawn.current;
      try {
        for (;;) {
          const isFirst = drawn.current.document === null;
          const next = nextBehind(letters, wanted) ?? (isFirst ? { names: [], gone: [] } : null);
          if (!next || mine !== run.current) return;
          const glyphs = next.names.flatMap((glyphName) => wanted.get(glyphName)!.map((contours) => ({ glyphName, contours })));
          await showBehindInIllustrator({ glyphs, gone: next.gone, isFirst, unitsPerEm, descender });
          drawn.current.document = document;
          for (const name of next.gone) letters.delete(name);
          for (const name of next.names) letters.set(name, wanted.get(name)!);
        }
      } catch {
        // Illustrator is busy; the next edit tries again, from the beginning
        drawn.current = { document: null, letters: new Map() };
      }
    };
    timer = window.setTimeout(() => void attempt(), DELAY_MS);
    return () => {
      run.current++;
      window.clearTimeout(timer);
    };
  }, [project, choice, isBusy, documentName]);
}
