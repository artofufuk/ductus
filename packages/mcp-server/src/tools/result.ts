/** What tools answer. */
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

export function text(value: string): CallToolResult {
  return { content: [{ type: "text", text: value }] };
}

export function json(value: unknown, isError = false): CallToolResult {
  return { ...text(JSON.stringify(value, null, 2)), ...(isError && { isError }) };
}

/** A PNG picture, with what there is to say about it. */
export function picture(png: Uint8Array, value: unknown): CallToolResult {
  return { content: [{ type: "image", data: Buffer.from(png).toString("base64"), mimeType: "image/png" }, ...json(value).content] };
}
