import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { flexGapMargins } from "./scripts/flex-gaps";

const { version } = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as { version: string };

/** The commit that is built, for the menu of the panel: "91af75d", with "-dirty" when something else is in it. Empty outside of git. */
function commit(): string {
  try {
    return execFileSync("git", ["describe", "--always", "--dirty", "--abbrev=7", "--exclude=*"], { cwd: new URL(".", import.meta.url), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
}

/**
 * Illustrator opens the panel from a file. The browsers of Illustrator 2025 and
 * before refuse modules there whose type the system does not tell them, and
 * show an empty panel, so that the build is one plain script.
 */
function plainScript(): Plugin {
  return {
    name: "plain-script",
    apply: "build",
    transformIndexHtml: {
      order: "post",
      handler: (html) => html.replace(/<script type="module"(?: crossorigin)? src=/g, "<script defer src=").replace(/\s+crossorigin\b/g, "")
    }
  };
}

function gapsForOldBrowsers(): Plugin {
  return {
    name: "gaps-for-old-browsers",
    apply: "build",
    enforce: "post",
    generateBundle(_options, bundle) {
      const css = Object.values(bundle).flatMap((file) => (file.type === "asset" && file.fileName.endsWith(".css") ? [String(file.source)] : []));
      this.emitFile({ type: "asset", fileName: "assets/flex-gaps.css", source: flexGapMargins(css.join("\n")) });
    }
  };
}

export default defineConfig({
  plugins: [react(), plainScript(), gapsForOldBrowsers()],
  base: "./",
  define: {
    __DUCTUS_VERSION__: JSON.stringify(version),
    __DUCTUS_COMMIT__: JSON.stringify(commit())
  },
  server: {
    port: 5178
  },
  build: {
    outDir: "dist",
    target: "chrome74",
    sourcemap: true,
    cssCodeSplit: false,
    // One file: a chunk that is loaded later would be a module again
    chunkSizeWarningLimit: 1500,
    rollupOptions: {
      output: { format: "iife", inlineDynamicImports: true }
    }
  }
});
