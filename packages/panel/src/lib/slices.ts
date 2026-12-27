/** Work that is done bit by bit, so that the panel stays awake. */

const SLICE_MS = 10;
const PAUSE_MS = 16;

export const pause = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

/** For so many milliseconds from now on. */
export const timeFor = (ms: number) => {
  const end = performance.now() + ms;
  return () => performance.now() < end;
};

/** Calls `work` now and then until it says that it is done, which `whenDone` hears of. Returns what stops it. */
export function inSlices(work: (hasTime: () => boolean) => boolean, whenDone?: () => void, delayMs = PAUSE_MS): () => void {
  let timer = 0;
  const goOn = () => {
    if (work(timeFor(SLICE_MS))) whenDone?.();
    else timer = window.setTimeout(goOn, PAUSE_MS);
  };
  timer = window.setTimeout(goOn, delayMs);
  return () => window.clearTimeout(timer);
}
