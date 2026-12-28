/** Modules of the panel, as Vite compiles them, for tests in Node. */
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const startServer = () =>
  createServer({
    root: fileURLToPath(new URL("..", import.meta.url)),
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    appType: "custom",
    logLevel: "error",
    optimizeDeps: { noDiscovery: true },
  });

export async function loadModules(...paths) {
  const server = await startServer();
  try {
    return await Promise.all(paths.map((path) => server.ssrLoadModule(path)));
  } finally {
    await server.close();
  }
}

/** The same for modules that load others later, as the main panel does with its drawers. `close` when the tests are over. */
export async function keepModules(...paths) {
  const server = await startServer();
  return { modules: await Promise.all(paths.map((path) => server.ssrLoadModule(path))), close: () => server.close() };
}
