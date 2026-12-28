#!/usr/bin/env node
// Has git run the hooks in scripts/hooks, for this clone only. `npm install`
// calls it. Hooks that somebody has set up already stay.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const HOOKS = "scripts/hooks";

const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
const configured = () => {
  try {
    return git("config", "core.hooksPath");
  } catch {
    return "";
  }
};

// Without git, as in an archive of the sources, there is nothing to push either
if (existsSync(join(root, ".git"))) {
  try {
    const own = configured();
    if (own === "") git("config", "--local", "core.hooksPath", HOOKS);
    else if (own !== HOOKS) console.log(`use-hooks: git uses the hooks in ${own}, so ${HOOKS}/pre-push does not run by itself`);
  } catch {
    console.log("use-hooks: git could not be set up to check before a push");
  }
}
