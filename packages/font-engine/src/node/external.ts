/** fontc and Python fontTools, for callers that allow external compilers. */
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export interface CompileResult {
  ok: boolean;
  compiler: "fontc" | "fonttools";
  outputPath: string;
  stdout: string;
  stderr: string;
}

/** What a failed child process wrote, or why it did not start. */
function processError(error: unknown): { stdout: string; stderr: string; message: string } {
  const { stdout = "", stderr = "", message = String(error) } = error as { stdout?: string; stderr?: string; message?: string };
  return { stdout, stderr, message };
}

const DEFAULT_TIMEOUT_MS = 120_000;

/** Compiles a `.designspace` or `.ufo` source using Google Fonts' Rust `fontc` binary. */
export async function compileWithFontc(
  designspacePath: string,
  outputFontPath: string,
  fontcBin = process.env.FONTC_BIN || "fontc"
): Promise<CompileResult> {
  const result = { compiler: "fontc", outputPath: outputFontPath } as const;
  try {
    const { stdout, stderr } = await execFileAsync(fontcBin, [designspacePath, "--output-file", outputFontPath], {
      maxBuffer: 10 * 1024 * 1024,
      timeout: DEFAULT_TIMEOUT_MS,
    });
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

const FONTTOOLS_SCRIPT = fileURLToPath(new URL("../../python/compile_font.py", import.meta.url));

/** Compiles with fontTools in Python, which has to be installed. */
export async function compileWithFontTools(job: FontToolsJob): Promise<{ ok: boolean; error?: string }> {
  try {
    await execFileAsync(process.env.PYTHON_BIN || "python3", [FONTTOOLS_SCRIPT, JSON.stringify(job)], {
      maxBuffer: 10 * 1024 * 1024,
      timeout: DEFAULT_TIMEOUT_MS,
    });
    return { ok: true };
  } catch (error) {
    const { stdout, stderr, message } = processError(error);
    return { ok: false, error: stderr || stdout || message };
  }
}
