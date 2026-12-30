/** What the panel and the MCP server agree on besides their messages. */

/** The name of the protocol, which the server answers with. */
export const BRIDGE_PROTOCOL = "ductus";

/**
 * The protocols that a panel asks for. The second has the token of the server
 * in it: a page cannot send headers of its own, and an address ends up in logs.
 */
export function bridgeProtocols(token: string): [string, string] {
  return [BRIDGE_PROTOCOL, `${BRIDGE_PROTOCOL}.token.${encodeURIComponent(token).replace(/[()]/g, (char) => (char === "(" ? "%28" : "%29"))}`];
}

/** A font takes 257 parts at most, see `packProject`. */
export const MOST_PARTS = 4096;
/** Characters in all parts of a font together. With more the panel would run out of memory. */
export const MOST_TEXT = 2 ** 30;

/** Takes the parts of a font as they come, and throws when they are more than a font can have. */
export class FontTransfer {
  readonly parts: string[] = [];
  private length = 0;

  add(part: string): void {
    this.length += part.length;
    if (this.parts.length >= MOST_PARTS || this.length > MOST_TEXT) throw new Error("The font is too large to be sent between Ductus and the MCP server");
    this.parts.push(part);
  }
}
