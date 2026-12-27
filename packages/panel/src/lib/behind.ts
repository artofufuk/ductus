/** Which other masters are shown behind the letters on the artboards. A habit of the person, and no part of the font. */
import { artboardMasterId, createOutlineResolver, masterDrawing, masterLayer } from "@ductus/font-engine";
import type { FontProject, GlyphContour } from "@ductus/shared";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { isRunningInIllustrator } from "./cep";
import { showBehindInIllustrator } from "./illustrator";

const KEY = "ductus.behind.v1";
export const ALL_MASTERS = "*";
const DELAY_MS = 350;
const BATCH = 14;
/** Drawing more takes Illustrator too long. */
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
  return Object.values(project.glyphs).filter(({ sourceDrawing, components }) => sourceDrawing && components.length > 0).slice(0, MOST_GLYPHS).flatMap(({ name }) => {
    const all = outlineWithParts(project, name, shown);
    const parts = partsOf.get(all) ?? all.slice(masterLayer(project, name, shown)?.contours.length ?? 0);
    partsOf.set(all, parts);
    return parts.length > 0 ? [{ glyphName: name, contours: parts }] : [];
  });
}

/** Keeps what is behind the letters as the font has it. `isBusy` says that Illustrator has other work to do first. */
export function useOutlinesBehind(project: FontProject, isBusy: () => boolean): void {
  const choice = useBehind();
  const drawn = useRef<{ glyphName: string; contours: GlyphContour[] }[]>([]);
  const run = useRef(0);
  useEffect(() => {
    if (!isRunningInIllustrator()) return;
    const mine = ++run.current;
    const attempt = async (): Promise<void> => {
      if (mine !== run.current) return;
      if (isBusy()) {
        window.setTimeout(() => void attempt(), DELAY_MS);
        return;
      }
      const wanted = [...outlinesBehind(project, choice), ...partsBehind(project)];
      const last = drawn.current;
      if (wanted.length === last.length && wanted.every((own, i) => own.glyphName === last[i].glyphName && own.contours === last[i].contours)) return;
      const { unitsPerEm, descender } = project.metrics;
      try {
        for (let i = 0; i === 0 || i < wanted.length; i += BATCH) {
          await showBehindInIllustrator({ glyphs: wanted.slice(i, i + BATCH), isFirst: i === 0, unitsPerEm, descender });
          if (mine !== run.current) {
            drawn.current = [];
            return;
          }
        }
        drawn.current = wanted;
      } catch {
        // Illustrator is busy; the next edit tries again
        drawn.current = [];
      }
    };
    const timer = window.setTimeout(() => void attempt(), DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [project, choice, isBusy]);
}
