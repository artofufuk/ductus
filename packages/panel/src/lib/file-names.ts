/** Windows recognises device names even when followed by an extension. */
const DEVICE = /^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[1-9¹²³]) *(?:\.|$)/i;

/** A single file name without its extension, independent of the name inside the font. */
export function safeFileBase(name: string): string {
  const clean = name.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").replace(/[. ]+$/g, "") || "font";
  return DEVICE.test(clean) ? `_${clean}` : clean;
}
