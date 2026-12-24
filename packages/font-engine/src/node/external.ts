/** fontc and Python fontTools, for callers that allow external compilers. */
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { FONTTOOLS_COMPILER_SCRIPT } from "./fonttools-script.js";

const execFileAsync = promisify(execFile);

export interface CompileResult {
  ok: boolean;
  compiler: "fontc" | "fonttools" | "glyphometry";
  outputPath: string;
  stdout: string;
  stderr: string;
}

/** What a failed child process wrote, or why it did not start. */
function processError(error: unknown): { stdout: string; stderr: string; message: string } {
  const { stdout = "", stderr = "", message = String(error) } = error as { stdout?: string; stderr?: string; message?: string };
  return { stdout, stderr, message };
}

/** Compiles a `.designspace` or `.ufo` source using Google Fonts' Rust `fontc` binary. */
export async function compileWithFontc(
  designspacePath: string,
  outputFontPath: string,
  fontcBin = process.env.FONTC_BIN || "fontc"
): Promise<CompileResult> {
  const result = { compiler: "fontc", outputPath: outputFontPath } as const;
  try {
    const { stdout, stderr } = await execFileAsync(fontcBin, [designspacePath, "--output-file", outputFontPath]);
    return { ...result, ok: true, stdout, stderr };
  } catch (error) {
    const { stdout, stderr, message } = processError(error);
    return { ...result, ok: false, stdout, stderr: stderr || message };
  }
}

/** What the bundled fontTools script compiles. */
export interface FontToolsJob {
  designspacePath: string;
  defaultUfoPath: string;
  format: "ttf" | "otf" | "woff2" | "variable-ttf";
  outputPath: string;
}

export async function compileWithFontTools(job: FontToolsJob): Promise<{ ok: boolean; error?: string }> {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "ductus-fonttools-"));
  try {
    const script = path.join(directory, "compile.py");
    await fs.writeFile(script, FONTTOOLS_COMPILER_SCRIPT, "utf8");
    await execFileAsync(process.env.PYTHON_BIN || "python3", [script, JSON.stringify(job)], { maxBuffer: 10 * 1024 * 1024 });
    return { ok: true };
  } catch (error) {
    const { stdout, stderr, message } = processError(error);
    return { ok: false, error: stderr || stdout || message };
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
}
