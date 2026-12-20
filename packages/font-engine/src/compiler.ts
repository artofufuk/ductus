import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export interface CompileResult {
  ok: boolean;
  compiler: "fontc" | "glyphometry";
  outputPath: string;
  stdout: string;
  stderr: string;
}

/**
 * Compiles a `.designspace` or `.ufo` source using Google Fonts' Rust `fontc` binary.
 */
export async function compileWithFontc(
  designspacePath: string,
  outputFontPath: string,
  fontcBin = process.env.FONTC_BIN || "fontc"
): Promise<CompileResult> {
  try {
    const { stdout, stderr } = await execFileAsync(fontcBin, [
      designspacePath,
      "--output-file",
      outputFontPath
    ]);
    return {
      ok: true,
      compiler: "fontc",
      outputPath: outputFontPath,
      stdout,
      stderr
    };
  } catch (err: unknown) {
    const e = err as { stdout?: string; stderr?: string; message?: string };
    return {
      ok: false,
      compiler: "fontc",
      outputPath: outputFontPath,
      stdout: e.stdout ?? "",
      stderr: e.stderr ?? e.message ?? String(err)
    };
  }
}
