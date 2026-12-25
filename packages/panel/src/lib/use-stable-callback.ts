import { useCallback, useLayoutEffect, useRef } from "react";

/** A callback that never changes its identity but always runs the latest `fn`. For event handlers only. */
export function useStableCallback<Args extends unknown[], Result>(fn: (...args: Args) => Result): (...args: Args) => Result {
  const latest = useRef(fn);
  useLayoutEffect(() => {
    latest.current = fn;
  });
  return useCallback((...args: Args) => latest.current(...args), []);
}
