/** Where the list of a menu goes, so that all of it is seen in a panel of any size. */

export interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

const MOST_HEIGHT = 390;
const LEAST_HEIGHT = 60;
const MARGIN = 4;

/** What of the panel is seen around `element`: the window, or the part of it that scrolls. */
export function visibleArea(element: HTMLElement): Box {
  const area = { left: 0, right: window.innerWidth, top: 0, bottom: window.innerHeight };
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    const { overflowX, overflowY } = getComputedStyle(parent);
    if (overflowX === "visible" && overflowY === "visible") continue;
    const box = parent.getBoundingClientRect();
    area.left = Math.max(area.left, box.left);
    area.right = Math.min(area.right, box.right);
    area.top = Math.max(area.top, box.top);
    area.bottom = Math.min(area.bottom, box.bottom);
  }
  return area;
}

/** A list is never narrower than its field, and else as wide as its longest entry, up to this. */
export const widestList = (field: Box, area: Box): number => Math.max(field.right - field.left, area.right - area.left - 2 * MARGIN);

/** Below the field or above it, wherever there is room, moved by `shift` to the side when it would leave the panel. A list that is too high scrolls. */
export function placeOfList(field: Box, list: { width: number; height: number }, area: Box, wish: "down" | "up", align: "left" | "right"): { isUp: boolean; maxHeight: number; shift: number } {
  const [above, below] = [field.top - area.top - MARGIN, area.bottom - field.bottom - MARGIN];
  const isUp = wish === "up" ? above >= Math.min(list.height, below) : below < Math.min(list.height, above);
  const left = align === "right" ? field.right - list.width : field.left;
  const fits = Math.max(area.left + MARGIN, Math.min(left, area.right - MARGIN - list.width));
  return { isUp, maxHeight: Math.min(MOST_HEIGHT, Math.max(LEAST_HEIGHT, isUp ? above : below)), shift: Math.round(fits - left) };
}
