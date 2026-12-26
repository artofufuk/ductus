/** What a panel of Illustrator does not do, but a web page would. */

/** Keys of the browser: reload, developer tools, print, save, find, zoom, history. */
function isBrowserKey({ key, metaKey, ctrlKey, altKey, shiftKey }: KeyboardEvent): boolean {
  if (/^F(3|5|7|11|12)$/.test(key) || /^Browser/.test(key)) return true;
  if (!(metaKey || ctrlKey)) return false;
  const letter = key.toLowerCase();
  if ((altKey || shiftKey) && /^[ijcu]$/.test(letter)) return true;
  return /^[rpsfguo+\-=0[\]]$/.test(letter);
}

const isField = (target: EventTarget | null) => target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA)$/.test(target.tagName));

export function behaveLikeAPanel(): void {
  // No menu with Reload and Inspect; the panel's own is behind the three lines in its corner
  window.addEventListener("contextmenu", (event) => event.preventDefault(), { capture: true });
  window.addEventListener("keydown", (event) => isBrowserKey(event) && event.preventDefault(), { capture: true });
  // Pictures, links and marked text stay where they are, and a dropped file does not replace the panel
  window.addEventListener("dragstart", (event) => {
    if (!isField(event.target)) event.preventDefault();
  });
  window.addEventListener("dragover", (event) => event.preventDefault());
  window.addEventListener("drop", (event) => {
    if (!isField(event.target) || (event.dataTransfer?.files.length ?? 0) > 0) event.preventDefault();
  });
  // Pinching zooms the page
  window.addEventListener("wheel", (event) => event.ctrlKey && event.preventDefault(), { passive: false });
  window.addEventListener("auxclick", (event) => event.preventDefault());
}
