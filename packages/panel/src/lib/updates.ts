/** Checks GitHub for a newer release and opens its installer. */
import { askUser, showAlert } from "./alert";
import { nodeModule } from "./node";
import { nodeSystem } from "./system";

declare const __DUCTUS_VERSION__: string;

const RELEASE_API = "https://api.github.com/repos/artofufuk/ductus/releases/latest";
const RELEASES_PAGE = "https://github.com/artofufuk/ductus/releases/latest";

interface ReleaseAsset {
  name?: string;
  browser_download_url?: string;
}

interface LatestRelease {
  tag_name?: string;
  html_url?: string;
  assets?: ReleaseAsset[];
}

function isNewer(latest: string, current: string): boolean {
  const a = latest.replace(/^v/, "").split(".").map((n) => parseInt(n, 10) || 0);
  const b = current.replace(/^v/, "").split(".").map((n) => parseInt(n, 10) || 0);
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i++) {
    const left = a[i] ?? 0;
    const right = b[i] ?? 0;
    if (left !== right) return left > right;
  }
  return false;
}

function openInBrowser(url: string): void {
  const cep = (window as unknown as { cep?: { util?: { openURLInDefaultBrowser?: (target: string) => void } } }).cep;
  if (cep?.util?.openURLInDefaultBrowser) {
    cep.util.openURLInDefaultBrowser(url);
    return;
  }
  const cp = nodeModule<{ execFile: (file: string, args: string[]) => void }>("child_process");
  const system = nodeSystem();
  if (cp && system) {
    if (system.os.platform() === "darwin") cp.execFile("open", [url]);
    else cp.execFile("rundll32.exe", ["url.dll,FileProtocolHandler", url]);
    return;
  }
  window.open(url, "_blank", "noopener");
}

export async function checkForUpdates(): Promise<void> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 10_000);
  let release: LatestRelease;
  try {
    const response = await fetch(RELEASE_API, {
      headers: { Accept: "application/vnd.github+json" },
      signal: controller.signal
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    release = (await response.json()) as LatestRelease;
  } catch {
    await showAlert("Cannot Check for Updates", "GitHub could not be reached. Check your connection and try again.");
    return;
  } finally {
    window.clearTimeout(timer);
  }

  const latest = (release.tag_name ?? "").replace(/^v/, "").trim();
  if (!latest || !isNewer(latest, __DUCTUS_VERSION__)) {
    await showAlert("Up to Date", `Ductus ${__DUCTUS_VERSION__} is the latest version.`, false);
    return;
  }

  const wanted = nodeSystem()?.os.platform() === "darwin" ? "Ductus-macOS.pkg" : "Ductus-Windows.exe";
  const asset = release.assets?.find((item) => item.name === wanted && item.browser_download_url);
  const url = asset?.browser_download_url || release.html_url || RELEASES_PAGE;
  if (await askUser("Update Available", `Ductus ${latest} is out (you have ${__DUCTUS_VERSION__}). Download the installer?`)) {
    openInBrowser(url);
  }
}
