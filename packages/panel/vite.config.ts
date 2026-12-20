import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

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
  server: {
    port: 5178
  },
  build: {
    outDir: "dist",
    target: "chrome99",
    sourcemap: true
  }
});
