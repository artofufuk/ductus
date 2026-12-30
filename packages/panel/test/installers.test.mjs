/** What the installer for macOS deletes and says, without a Mac: its script runs with stand-ins for the programs of macOS. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const scripts = fileURLToPath(new URL("../../../scripts/", import.meta.url));
let work;
beforeEach(() => (work = mkdtempSync(join(tmpdir(), "ductus-installers-"))));
afterEach(() => rmSync(work, { recursive: true, force: true }));

describe("the installer for macOS", { skip: process.platform === "win32" }, () => {
  const postinstall = /\/postinstall" <<'EOF'\n([\s\S]*?)\nEOF\n/.exec(readFileSync(join(scripts, "build-pkg.sh"), "utf8"))[1];
  const extensions = ["Library", "Application Support", "Adobe", "CEP", "extensions"];
  const cache = ["Library", "Caches", "CSXS", "cep_cache"];
  let home;

  /** Runs the script as root would, and gives what it says and who has called `rm`. */
  const install = (others = {}) => {
    const bin = join(work, "bin");
    mkdirSync(bin, { recursive: true });
    const programs = {
      stat: "echo mia",
      dscl: 'echo "NFSHomeDirectory: $MIA_HOME"',
      id: "echo 501",
      launchctl: 'shift 2; exec "$@"',
      sudo: 'while [ "$1" != "-u" ]; do shift; done; export NOW_AS="$2"; shift 2; exec "$@"',
      rm: 'echo "${NOW_AS:-root}" >> "$CALLS"; exec /bin/rm "$@"',
      defaults: "exit 0",
      killall: "exit 0",
      ...others,
    };
    for (const [name, text] of Object.entries(programs)) {
      writeFileSync(join(bin, name), `#!/bin/sh\n${text}\n`);
      chmodSync(join(bin, name), 0o755);
    }
    writeFileSync(join(work, "postinstall"), postinstall);
    const calls = join(work, "calls");
    const { status, stdout, stderr } = spawnSync("/bin/sh", [join(work, "postinstall")], { encoding: "utf8", env: { PATH: `${bin}:/usr/bin:/bin`, MIA_HOME: home, CALLS: calls } });
    assert.deepEqual([status, stderr], [0, ""]);
    return { said: stdout, deletedAs: [...new Set(readFileSync(calls, "utf8").trim().split("\n"))] };
  };
  const make = (...path) => {
    mkdirSync(join(home, ...path), { recursive: true });
    writeFileSync(join(home, ...path, "file"), "");
  };
  beforeEach(() => {
    home = join(work, "mia's home");
    mkdirSync(home);
  });

  it("deletes the old copy and its cache as the user, and nothing of others", () => {
    make(...extensions, "com.artofufuk.ductus");
    make(...extensions, "com.other.productus");
    const caches = ["ILST_28.0.0_com.artofufuk.ductus.panel", "ILST_29.1.0_com.artofufuk.ductus", "ILST_28.0.0_com.other.productus", "ILST_28.0.0_com.artofufuk.ductuspro.panel", "ductus-notes"];
    for (const name of caches) make(...cache, name);
    assert.deepEqual(install(), { said: "", deletedAs: ["mia"] });
    assert.deepEqual(readdirSync(join(home, ...extensions)), ["com.other.productus"]);
    assert.deepEqual(readdirSync(join(home, ...cache)).sort(), caches.slice(2).sort());
  });

  it("deletes a link and not what it leads to", () => {
    make("mine");
    mkdirSync(join(home, ...extensions), { recursive: true });
    mkdirSync(join(home, ...cache), { recursive: true });
    const links = [join(home, ...extensions, "com.artofufuk.ductus"), join(home, ...cache, "ILST_28.0.0_com.artofufuk.ductus.panel")];
    for (const link of links) symlinkSync(join(home, "mine"), link);
    install();
    for (const link of links) assert.throws(() => lstatSync(link), /ENOENT/);
    assert.ok(existsSync(join(home, "mine", "file")));
  });

  it("goes on without an old copy, and says when one has to stay", () => {
    assert.equal(install().said, "");
    make(...extensions, "com.artofufuk.ductus");
    // As one that belongs to root
    assert.match(install({ rm: "exit 1" }).said, /older copy in the folder of mia could not be removed/);
  });
});
