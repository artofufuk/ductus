/**
 * Illustrator takes every key that is pressed while a panel is in front, unless
 * somebody types in a field or the panel has asked for the key. The stage asks
 * for its own keys while it has the keyboard, and gives them back after that,
 * so that no shortcut of Illustrator is lost anywhere else.
 */
interface Key {
  keyCode: number;
  shiftKey?: true;
  altKey?: true;
}

/** Numbers of keys, which are other ones on a Mac. */
const MAC = { left: 123, right: 124, tab: 48, zero: 29, escape: 53, backspace: 51, space: 49 };
const WINDOWS = { left: 37, right: 39, tab: 9, zero: 48, escape: 27, backspace: 8, space: 32 };
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
/** Letters, figures and signs. On a Mac 36 is Return, and 48 is Tab. */
const TYPED_ON_MAC = range(0, 50).filter((code) => ![10, 36, 48].includes(code));
const TYPED_ON_WINDOWS = [...range(48, 57), ...range(65, 90), ...range(186, 192), ...range(219, 222), 226];

const isMac = () => /Mac/i.test(navigator.platform ?? "");

/** What the stage does something with; with `isTyping` all that somebody may type, too. */
export function stageKeys(isTyping: boolean, onMac = isMac()): Key[] {
  const { left, right, tab, zero, escape, backspace, space } = onMac ? MAC : WINDOWS;
  const arrows = [left, right].flatMap((keyCode): Key[] => [{ keyCode }, { keyCode, shiftKey: true }, { keyCode, altKey: true }]);
  const own: Key[] = [...arrows, { keyCode: tab }, { keyCode: tab, shiftKey: true }, { keyCode: zero }];
  if (!isTyping) return own;
  const typed = [...new Set([...(onMac ? TYPED_ON_MAC : TYPED_ON_WINDOWS), space])].flatMap((keyCode): Key[] => [{ keyCode }, { keyCode, shiftKey: true }]);
  return [...own.filter(({ keyCode }) => keyCode !== zero), ...typed, { keyCode: escape }, { keyCode: backspace }];
}

function askFor(keys: readonly Key[]): void {
  try {
    window.__adobe_cep__?.registerKeyEventsInterest?.(keys.length > 0 ? JSON.stringify(keys) : "");
  } catch {
    // An Illustrator that does not know this keeps the keys, as before
  }
}

export const takeStageKeys = (isTyping: boolean): void => askFor(stageKeys(isTyping));
export const returnStageKeys = (): void => askFor([]);
