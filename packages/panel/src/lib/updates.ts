/** Checks GitHub for a newer release and opens its installer. */
import { askUser, showAlert } from "./alert";
import { nodeModule } from "./node";
import { nodeSystem } from "./system";
import { BUILD, VERSION } from "./version";

const RELEASES_API = "https://api.github.com/repos/artofufuk/ductus/releases";
const RELEASE_API = `${RELEASES_API}/latest`;
const REPOSITORY = "https://github.com/artofufuk/ductus/";
const RELEASES_PAGE = `${REPOSITORY}releases/latest`;

interface ReleaseAsset {
  name?: string;
  size?: number;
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

function parseVersion(raw: string): { core: number[]; pre: string[] | null } {
  const clean = raw.replace(/^v/i, "").split("+")[0].trim();
  const dash = clean.indexOf("-");
  const coreText = dash >= 0 ? clean.slice(0, dash) : clean;
  const preText = dash >= 0 ? clean.slice(dash + 1) : "";
  const core = coreText.split(".").map((n) => parseInt(n, 10) || 0);
  const pre = preText ? preText.split(".") : null;
  return { core, pre };
}

export function isNewer(latest: string, current: string): boolean {
  const a = parseVersion(latest);
  const b = parseVersion(current);
  const length = Math.max(a.core.length, b.core.length);
  for (let i = 0; i < length; i++) {
    const left = a.core[i] ?? 0;
    const right = b.core[i] ?? 0;
    if (left !== right) return left > right;
  }
  if (!a.pre && !b.pre) return false;
  if (!a.pre) return true;
  if (!b.pre) return false;
  const preLength = Math.max(a.pre.length, b.pre.length);
  for (let i = 0; i < preLength; i++) {
    const left = a.pre[i];
    const right = b.pre[i];
    if (left === undefined) return false;
    if (right === undefined) return true;
    if (left === right) continue;
    const leftNum = /^\d+$/.test(left);
    const rightNum = /^\d+$/.test(right);
    if (leftNum && rightNum) return Number(left) > Number(right);
    if (leftNum !== rightNum) return rightNum;
    return left > right;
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

/** What this computer knows about releases: when GitHub answered, what it said, and which version somebody has closed. */
interface Known {
  /** When GitHub answered last. */
  answeredAt?: number;
  /** Not before this time again: after an error, and while another panel asks. */
  waitUntil?: number;
  failures?: number;
  latest?: ReleaseNote;
  dismissed?: string;
}

const KNOWN_KEY = "ductus.releases.v2";
const MINUTE = 60_000;
/** So long an answer counts. A panel that stays open for days asks again after it. */
const ANSWER_LASTS_MS = 24 * 60 * MINUTE;
/** After the first error, the second and so on. */
const RETRY_MS = [15 * MINUTE, 60 * MINUTE, 4 * 60 * MINUTE];
/** A question takes no longer than this. */
const TIMEOUT_MS = 10_000;
const FIRST_LOOK_MS = 5000;
const LOOK_EVERY_MS = 10 * MINUTE;

function readKnown(): Known {
  try {
    return (JSON.parse(localStorage.getItem(KNOWN_KEY) ?? "{}") as Known) ?? {};
  } catch {
    return {};
  }
}

/** False where nothing can be remembered: then nobody asks by itself, or it would do so every few minutes. */
function writeKnown(change: Partial<Known>): boolean {
  try {
    localStorage.setItem(KNOWN_KEY, JSON.stringify({ ...readKnown(), ...change }));
    return true;
  } catch {
    return false;
  }
}

/** Closes the notice of a version for good. The next version has one again. */
export function dismissUpdate(version: string): void {
  writeKnown({ dismissed: version });
}

async function askGitHub(address: string, signal?: AbortSignal): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), TIMEOUT_MS);
  signal?.addEventListener("abort", () => controller.abort());
  try {
    return await fetch(address, { headers: { Accept: "application/vnd.github+json" }, signal: controller.signal });
  } finally {
    window.clearTimeout(timer);
  }
}

/** The version that is worth a notice: newer than this one, and not closed. */
function newsOf({ latest, dismissed }: Known): ReleaseNote | null {
  return latest && isNewer(latest.version, VERSION) && latest.version !== dismissed ? latest : null;
}

/** Asks GitHub if it is time to, and remembers the answer. */
async function lookQuietly(isBackOnline: boolean): Promise<void> {
  const now = Date.now();
  const { answeredAt = 0, waitUntil = 0, failures = 0 } = readKnown();
  // A clock that was set back must not keep it from asking for years
  if (answeredAt <= now && now - answeredAt < ANSWER_LASTS_MS) return;
  if (waitUntil > now && waitUntil - now <= RETRY_MS[RETRY_MS.length - 1] && !(isBackOnline && failures > 0)) return;
  if (navigator.onLine === false) return;
  // Two panels that look at the same moment ask once
  if (!writeKnown({ waitUntil: now + 2 * TIMEOUT_MS })) return;
  try {
    const response = await askGitHub(RELEASE_API);
    // Without a release there is an answer, too
    if (!response.ok && response.status !== 404) throw new Error(refusalOf(response.status));
    const latest = response.ok ? releaseNote((await response.json()) as LatestRelease) : null;
    writeKnown({ answeredAt: Date.now(), waitUntil: 0, failures: 0, latest: latest ?? undefined });
  } catch {
    writeKnown({ waitUntil: Date.now() + RETRY_MS[Math.min(failures, RETRY_MS.length - 1)], failures: failures + 1 });
  }
}

/**
 * Looks for a new release by itself, once a day for as long as the panel is
 * open, and tells about it. After an error it tries again in a quarter of an
 * hour, and at once when the computer is back online. Nothing is downloaded.
 */
export function watchReleases(tell: (news: ReleaseNote | null) => void): () => void {
  let isStopped = false;
  let isLooking = false;
  const look = async (isBackOnline = false) => {
    if (isLooking || isStopped) return;
    isLooking = true;
    await lookQuietly(isBackOnline).catch(() => {});
    isLooking = false;
    if (!isStopped) tell(newsOf(readKnown()));
  };
  const onOnline = () => void look(true);
  const first = window.setTimeout(() => void look(), FIRST_LOOK_MS);
  const again = window.setInterval(() => void look(), LOOK_EVERY_MS);
  window.addEventListener("online", onOnline);
  return () => {
    isStopped = true;
    window.clearTimeout(first);
    window.clearInterval(again);
    window.removeEventListener("online", onOnline);
  };
}

/** The check that somebody asks for: at any time, with an answer in every case, and a question before anything is downloaded. */
export async function checkForUpdates(): Promise<void> {
  let release: LatestRelease;
  try {
    const response = await askGitHub(RELEASE_API);
    if (!response.ok) {
      if (response.status === 404) writeKnown({ answeredAt: Date.now(), waitUntil: 0, failures: 0, latest: undefined });
      return await showAlert("Cannot Check for Updates", refusalOf(response.status));
    }
    release = (await response.json()) as LatestRelease;
  } catch {
    return showAlert("Cannot Check for Updates", "GitHub could not be reached. Check your connection and try again.");
  }
  const note = releaseNote(release);
  writeKnown({ answeredAt: Date.now(), waitUntil: 0, failures: 0, latest: note ?? undefined });

  const latest = typeof release?.tag_name === "string" ? release.tag_name.replace(/^v/, "").trim() : "";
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
  /** Of the release itself, on GitHub. */
  image?: string;
}

/** Larger pictures are left out: a notice is not worth so much of somebody's connection. */
const LARGEST_IMAGE = 12 * 1024 * 1024;
const LONGEST_NOTES = 60_000;

/** The notes as plain text. Nothing in them is run, opened or loaded. */
const plainNotes = (body: string) =>
  body
    .slice(0, LONGEST_NOTES)
    .replace(/<!--[^]*?-->/g, "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/<[^>\n]*>/g, "")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/(\*\*|__|`)/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

/** What a stable release says about itself. Null for drafts, trials and other tags. */
export function releaseNote(release: LatestRelease): ReleaseNote | null {
  const tag = release?.tag_name;
  if (typeof tag !== "string" || !/^v?\d+\.\d+\.\d+$/.test(tag) || release.draft || release.prerelease) return null;
  const assets = Array.isArray(release.assets) ? release.assets : [];
  const media = assets.find(
    ({ name, size, browser_download_url: url }) => typeof name === "string" && /^preview\.(gif|png|jpg|webp)$/.test(name) && typeof size === "number" && size > 0 && size <= LARGEST_IMAGE && url && isDownload(url, tag, name)
  );
  return { version: tag.replace(/^v/, ""), text: plainNotes(String(release.body || release.name || "")), ...(media && { image: media.browser_download_url }) };
}

/** The first lines of the notes, for a notice. */
export function summaryOf({ text }: ReleaseNote, longest = 160): string {
  const line = text.split("\n").map((own) => own.replace(/^\s*[-*]\s+/, "").trim()).filter((own) => own.length > 0 && !/^(ductus )?v?\d+\.\d+\.\d+$/i.test(own)).join(" ");
  return line.length > longest ? `${line.slice(0, longest).replace(/\s+\S*$/, "")}\u2026` : line;
}

const RELEASES_AT_ONCE = 100;

/** Stable releases, the newest first: a page of up to 100. `hasMore` tells whether older ones follow. */
export async function releaseHistory(page: number, signal?: AbortSignal): Promise<{ notes: ReleaseNote[]; hasMore: boolean }> {
  let response: Response;
  try {
    response = await askGitHub(`${RELEASES_API}?per_page=${RELEASES_AT_ONCE}&page=${page}`, signal);
  } catch {
    throw new Error("GitHub could not be reached. Check your connection and try again.");
  }
  if (!response.ok) throw new Error(refusalOf(response.status));
  let rows: unknown;
  try {
    rows = await response.json();
  } catch {
    throw new Error("GitHub gave no list of releases.");
  }
  if (!Array.isArray(rows)) throw new Error("GitHub gave no list of releases.");
  return { notes: (rows as LatestRelease[]).map(releaseNote).filter((item): item is ReleaseNote => item !== null), hasMore: rows.length === RELEASES_AT_ONCE };
}

/** Pages of the project that the info window leads to. */
export const PAGES = {
  project: REPOSITORY,
  releases: `${REPOSITORY}releases`,
  issues: `${REPOSITORY}issues`,
  license: `${REPOSITORY}blob/main/LICENSE`
} as const;
export const openPage = (page: keyof typeof PAGES): void => openInBrowser(PAGES[page]);
