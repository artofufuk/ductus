/** The web test of the font, in the browser of the system. */
import { compileTTF, compileVariableTTF, encodeWoff2 } from "@ductus/compiler";
import { generateFeatures, isColorFont } from "@ductus/font-engine";
import { buildWebTest } from "@ductus/font-engine/web-test";
import type { FontProject } from "@ductus/shared";
import { safeFileBase } from "./file-names";
import { nodeModule } from "./node";
import { removeOldPrivateFiles, writePrivately } from "./private-files";
import { nodeSystem } from "./system";

const CHUNK = 0x8000;
/** BROTLI_PARAM_QUALITY: nobody downloads the test, and the best quality takes seconds in a large font. */
const FAST = { params: { 1: 5 } };

function toBase64(bytes: Uint8Array): string {
  let text = "";
  for (let i = 0; i < bytes.length; i += CHUNK) text += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  return btoa(text);
}

/** The page with the font in it, as it is sent to the web: compressed where that is possible. */
export function webTestPage(project: FontProject, compress?: (data: Uint8Array) => Uint8Array): string {
  const features = generateFeatures(project);
  const isVariable = project.masters.length > 1 && project.axes.length > 0;
  const { bytes } = (isVariable ? compileVariableTTF : compileTTF)(project, { features, includeColor: isColorFont(project), quadraticTolerance: 1, includeKerning: true, includeMarks: true });
  const font = compress ? encodeWoff2(bytes, compress) : bytes;
  return buildWebTest(project, {
    source: `data:font/${compress ? "woff2" : "ttf"};base64,${toBase64(font)}`,
    format: compress ? "woff2" : "truetype",
    features,
    isVariable
  });
}

export function openWebTest(project: FontProject): void {
  const system = nodeSystem();
  const processes = nodeModule<{ execFile: (file: string, args: string[], cb?: () => void) => void }>("child_process");
  if (!system || !processes) {
    const url = URL.createObjectURL(new Blob([webTestPage(project)], { type: "text/html" }));
    window.open(url);
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    return;
  }
  const { os, zlib } = system;
  const page = webTestPage(project, zlib ? (data) => new Uint8Array(zlib.brotliCompressSync(data, FAST)) : undefined);
  removeOldPrivateFiles();
  const base = safeFileBase(project.postscriptName.replace(/[^A-Za-z0-9-]/g, ""));
  const file = writePrivately(system, `${base}.html`, [page]);
  if (os.platform() === "darwin") processes.execFile("open", [file], () => {});
  else processes.execFile("explorer.exe", [file], () => {});
}
