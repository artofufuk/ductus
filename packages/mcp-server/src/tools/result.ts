/** What tools answer. */
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

export function text(value: string): CallToolResult {
  return { content: [{ type: "text", text: value }] };
}

export function json(value: unknown, isError = false): CallToolResult {
  return { ...text(JSON.stringify(value, null, 2)), ...(isError && { isError }) };
}
