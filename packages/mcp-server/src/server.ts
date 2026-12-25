import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { IllustratorBridge } from "./bridge.js";
import { Workspace } from "./project.js";
import { registerDesignTools } from "./tools/design.js";
import { registerExportTools } from "./tools/export.js";
import { registerIllustratorTools } from "./tools/illustrator.js";
import { registerProjectTools } from "./tools/project.js";

/** An MCP server with every Ductus tool, working on an empty project. */
export function createServer(bridge: IllustratorBridge, version: string): McpServer {
  const server = new McpServer({ name: "ductus", version });
  const workspace = new Workspace();
  registerIllustratorTools(server, workspace, bridge);
  registerDesignTools(server, workspace);
  registerProjectTools(server, workspace);
  registerExportTools(server, workspace);
  return server;
}
