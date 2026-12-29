#!/usr/bin/env node
import fs from "node:fs/promises";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { IllustratorBridge } from "./bridge.js";
import { createServer } from "./server.js";

async function main(): Promise<void> {
  const packageJson = await fs.readFile(new URL("../package.json", import.meta.url), "utf8");
  const { version } = JSON.parse(packageJson) as { version: string };
  const rawPort = process.env.DUCTUS_WS_PORT;
  const port = rawPort ? Number(rawPort) : 0;
  const bridge = new IllustratorBridge(Number.isFinite(port) && port >= 0 ? port : 0);
  const end = () => void bridge.close().finally(() => process.exit(0));
  // Many clients end their servers with a signal, and without a listener the discovery file would stay behind
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.once(signal, end);
  await bridge.listen();
  await createServer(bridge, version).connect(new StdioServerTransport());
  // The bridge would keep the process alive, and its port from the next client's server
  process.stdin.once("end", end);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
