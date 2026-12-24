/** Names in generated feature code. */

/** `raw` as a feature-file identifier; UFO kerning groups get their `MMK_` name. */
export function feaIdentifier(raw: string): string {
  const name = raw
    .replace(/^@/, "")
    .replace(/^public\.kern([12])\./, (_, side) => (side === "1" ? "MMK_L_" : "MMK_R_"))
    .replace(/[^A-Za-z0-9_.]/g, "_");
  return /^[A-Za-z_]/.test(name) ? name : `_${name}`;
}
