/** Text for other programs. */

/** Puts `text` on the clipboard, and returns what to say about it: `done`, unless the system does not let it. */
export async function copyText(text: string, done: string): Promise<string> {
  try {
    await window.navigator.clipboard.writeText(text);
    return done;
  } catch {
    // A panel that does not have the focus, for example
    return copySelected(text) ? done : "The clipboard cannot be used now";
  }
}

function copySelected(text: string): boolean {
  const { document } = window;
  const focused = document.activeElement as HTMLElement | null;
  const field = document.createElement("textarea");
  field.value = text;
  field.style.position = "fixed";
  field.style.opacity = "0";
  document.body.appendChild(field);
  field.select();
  try {
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    document.body.removeChild(field);
    focused?.focus?.();
  }
}
