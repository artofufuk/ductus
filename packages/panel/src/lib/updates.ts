/** Checks GitHub for a newer release and opens its installer. */
import { askUser, showAlert } from "./alert";
import { nodeModule } from "./node";
import { nodeSystem } from "./system";
import { BUILD, VERSION } from "./version";

const RELEASE_API = "https://api.github.com/repos/artofufuk/ductus/releases/latest";
const REPOSITORY = "https://github.com/artofufuk/ductus/";
const RELEASES_PAGE = `${REPOSITORY}releases/latest`;

interface ReleaseAsset {
  name?: string;
  browser_download_url?: string;
}

export interface LatestRelease {
  body?: string;
  name?: string;
  draft?: boolean;
  prerelease?: boolean;
  tag_name?: string;
  assets?: ReleaseAsset[];
}

export function isNewer(latest: string, current: string): boolean {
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

/** What to tell when GitHub answers, but not with a release. */
export function refusalOf(status: number): string {
  if (status === 404) return "There is no release yet.";
  // Without an account it takes 60 questions an hour from one address, which an office shares
  if (status === 403 || status === 429) return "GitHub takes no more questions from this network for now. Try again in an hour.";
  return `GitHub answered with an error (${status}). Try again later.`;
}

/** Whether an address is that of this file in this release, and of nothing else. */
function isDownload(address: string, tag: string, file: string): boolean {
  try {
    // Written out by the browser, so that no other host, port, folder or account hides in it
    return new URL(address).href === `${REPOSITORY}releases/download/${encodeURIComponent(tag)}/${file}`;
  } catch {
    return false;
  }
}

/** The installer for this system. Null while the release does not have it yet. */
export function installerOf({ tag_name = "", assets = [] }: LatestRelease, platform: string | undefined): string | null {
  const wanted = platform === "darwin" ? "Ductus-macOS.pkg" : "Ductus-Windows.exe";
  const url = assets.find(({ name }) => name === wanted)?.browser_download_url;
  return url && isDownload(url, tag_name, wanted) ? url : null;
}

function openInBrowser(url: string): void {
  const cep = (window as unknown as { cep?: { util?: { openURLInDefaultBrowser?: (target: string) => void } } }).cep;
  if (cep?.util?.openURLInDefaultBrowser) {
    cep.util.openURLInDefaultBrowser(url);
    return;
  }
  const cp = nodeModule<{ execFile: (file: string, args: string[], cb?: () => void) => void }>("child_process");
  const system = nodeSystem();
  if (cp && system) {
    if (system.os.platform() === "darwin") cp.execFile("open", [url], () => {});
    else cp.execFile("rundll32.exe", ["url.dll,FileProtocolHandler", url], () => {});
    return;
  }
  window.open(url, "_blank", "noopener");
}

const noticeKey = "ductus.releaseNotice.v1";
const day = 24 * 60 * 60 * 1000;

export function dismissUpdate(version: string) {
  try {
    localStorage.setItem(noticeKey + ".dismissed", version);
  } catch { /* Private storage may be unavailable. */ }
}

export async function checkForUpdates(notify?: (entry: ReleaseNote) => void): Promise<void> {
  if (notify) {
    try {
      const last = Number(localStorage.getItem(noticeKey));
      const elapsed = Date.now() - last;
      if (last && elapsed >= 0 && elapsed < day) return;
      localStorage.setItem(noticeKey, String(Date.now()));
    } catch { return; }
  }
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 10_000);
  let release: LatestRelease;
  try {
    const response = await fetch(RELEASE_API, {
      headers: { Accept: "application/vnd.github+json" },
      signal: controller.signal
    });
    if (!response.ok) {
      if (!notify) await showAlert("Cannot Check for Updates", refusalOf(response.status));
      return;
    }
    release = (await response.json()) as LatestRelease;
  } catch {
    if (!notify) await showAlert("Cannot Check for Updates", "GitHub could not be reached. Check your connection and try again.");
    return;
  } finally {
    window.clearTimeout(timer);
  }

  const latest = typeof release?.tag_name === "string" ? release.tag_name.replace(/^v/, "").trim() : "";
  if (notify) {
    try {
      if (/^\d+\.\d+\.\d+$/.test(latest) && isNewer(latest, VERSION) && localStorage.getItem(noticeKey + ".dismissed") !== latest) {
        const entry = releaseNote(release);
        if (entry) notify(entry);
      }
    } catch { /* Background checks never interrupt drawing. */ }
    return;
  }
  if (!latest || !isNewer(latest, VERSION)) {
    await showAlert("Up to Date", `Ductus ${BUILD} is the latest version.`, false);
    return;
  }

  const url = installerOf(release, nodeSystem()?.os.platform());
  const question = url ? "Download the installer?" : "Its installer for this computer is not there yet. Open the page of the release?";
  if (await askUser("Update Available", `Ductus ${latest} is out (you have ${VERSION}). ${question}`)) {
    openInBrowser(url ?? RELEASES_PAGE);
  }
}

export interface ReleaseNote {
  version: string;
  text: string;
  image?: string;
}

export function releaseNote(release: LatestRelease): ReleaseNote | null {
  const tag = release?.tag_name;
  if (!tag || !/^v?\d+\.\d+\.\d+$/.test(tag) || release.draft || release.prerelease) return null;
  const media = (Array.isArray(release.assets) ? release.assets : []).find((asset) =>
    asset?.name && /^preview\.(gif|png|jpe?g|webp)$/i.test(asset.name) &&
    asset.browser_download_url && isDownload(asset.browser_download_url, tag, asset.name)
  );
  const text = (release.body || release.name || "").replace(/!\[[^\]]*\]\([^)]+\)/g, "").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/^#{1,6}\s+/gm, "").trim();
  return { version: tag.replace(/^v/, ""), text, ...(media ? { image: media.browser_download_url } : {}) };
}

export async function releaseHistory(signal: AbortSignal): Promise<ReleaseNote[]> {
  const response = await fetch("https://api.github.com/repos/artofufuk/ductus/releases?per_page=100", { signal });
  if (!response.ok) throw new Error(refusalOf(response.status));
  const rows: LatestRelease[] = await response.json();
  return rows.map(releaseNote).filter((item): item is ReleaseNote => item !== null);
}

export function openReleaseArchive() {
  openInBrowser(REPOSITORY + "releases");
}
