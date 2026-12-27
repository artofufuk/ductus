import { readFileSync } from "node:fs";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

const { version } = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as { version: string };

function stripCrossOriginForCep(): Plugin {
  return {
    name: "strip-crossorigin-for-cep",
    transformIndexHtml(html) {
      return html.replace(/\s+crossorigin\b/g, "");
    }
  };
}

export default defineConfig({
  plugins: [react(), stripCrossOriginForCep()],
  base: "./",
  define: {
    __DUCTUS_VERSION__: JSON.stringify(version)
  },
  server: {
    port: 5178
  },
  build: {
    outDir: "dist",
    target: "chrome74",
    sourcemap: true
  }
});
