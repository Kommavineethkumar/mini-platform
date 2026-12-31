// Downloads list for the popover: built from the desktop's `download` webview events.
import { sourceUrl, type PageSource } from "@mini/sdk";
import { readKeepId, type Kept } from "./keepDownload";
import { sizeStep } from "./sizeStep";

export interface Download {
  id: string;
  downloadId?: string; wvId?: string; suggestedFilename?: string; receivedBytes?: number; totalBytes?: number;
  name: string;
  url: string;
  path?: string;
  state: "started" | "completed" | "failed" | "cancelled";
  startedAt: number;
  endedAt?: number;
  /** From a private tab: shown for this session only, never stored. */
  private?: boolean;
  tabId?: string;
  /** The organization's policy does not allow downloads (browser.downloads = block): the row says so. */
  blocked?: boolean;
  /** The page address the download started from: kept in memory for Try again, never saved. */
  pageUrl?: string;
  /** The desktop took hidden characters out of the name the page suggested before it saved the file (it sends only the clean name). */
  nameCleaned?: boolean;
  /** The host's id for a finished file it may copy into the workspace's folder (core/keepDownload.ts). It means nothing after Mini is started again. */
  keepId?: string;
  /** The copy made of it, if any. */
  kept?: Kept;
  /** One of several files saved together (pageFiles.ts): one line speaks for all of them, so this one says nothing on its own. Never saved. */
  batch?: true;
  /** When another window last said it is still downloading this one. Without it, a failed row really failed. */
  runningAt?: number;
}

export interface DownloadEvent { id?: string; keepId?: string; downloadId?: string; suggestedFilename?: string; nameCleaned?: boolean; receivedBytes?: number; totalBytes?: number; state?: string; url?: string; path?: string | null; filename?: string | null; name?: string | null }

export const MAX_DOWNLOADS = 30;

/**
 * Characters that make a file name read differently from what it is: control characters, soft hyphen, zero-width and
 * bidirectional marks, overrides and isolates (a right-to-left override turns "photo<RLO>gpj.exe" into "photoexe.jpg"),
 * word joiner and invisible operators, the byte order mark, interlinear marks and the invisible tag characters. Joiners
 * (U+200C, U+200D) stay: emoji and several scripts need them. The desktop drops the same set from the file it saves
 * (`clean_download_name` in crates/mini-host/src/engines/mod.rs), so the name shown is the name on disk.
 */
const HIDDEN_IN_NAME = /[\p{Cc}\u00ad\u061c\u180e\u200b\u200e\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb\u{e0000}-\u{e007f}]/gu;
export const cleanName = (name: string): string => name.replace(HIDDEN_IN_NAME, "");

export function fileName(e: DownloadEvent): string {
  const given = cleanName(e.suggestedFilename || e.filename || e.name || "").trim();
  if (given) return given.slice(0, 200);
  const fromPath = cleanName(e.path ? e.path.split(/[\\/]/).pop() ?? "" : "").trim();
  if (fromPath) return fromPath.slice(0, 200);
  try { const seg = cleanName(decodeURIComponent((e.url ?? "").split(/[?#]/)[0].split("/").filter(Boolean).pop() ?? "")).trim(); if (seg && !/^https?:$/.test(seg)) return seg.slice(0, 200); } catch { /* malformed escape */ }
  return "Download";
}

/** Chromium events carry a stable download id; WebKit correlates by page/path/address. */
export function applyDownload(list: Download[], e: DownloadEvent, ctx: { now: number; id: () => string; private?: boolean; tabId?: string; wvId?: string; blocked?: boolean; pageUrl?: string }): Download[] {
  const url = typeof e.url === "string" ? e.url.slice(0, 2000) : "";
  let i = -1;
  if (e.downloadId) {
    i = list.findIndex(d => d.downloadId === e.downloadId);
  } else if (e.state !== "started") {
    const pending = (d: Download) => !d.downloadId && d.state === "started";
    // Repeated copies of the same URL may have different destinations. Prefer the exact destination over the URL.
    if (e.path) {
      // Prefer this page's transfer if several tabs chose the same path. With no page match, a shared WebKit
      // store can still report completion on a different active page; retain its exact-path fallback.
      if (ctx.wvId) i = list.findIndex(d => pending(d) && d.path === e.path && d.wvId === ctx.wvId);
      if (i < 0) i = list.findIndex(d => pending(d) && d.path === e.path);
    }
    if (i < 0) i = list.findIndex(d => pending(d) && (!e.path || !d.path) && d.url === url &&
      (!ctx.wvId || !d.wvId || d.wvId === ctx.wvId));
    // A row given up when its page was closed, whose file arrived after all (WebKitGTK says so through another page).
    if (i < 0 && e.path && e.state === "completed") i = list.findIndex(d => !d.downloadId && d.state === "failed" && !d.blocked && d.path === e.path);
  }
  // Told of it here, so what another window last said of it no longer counts.
  const { runningAt: _elsewhere, ...known } = list[i] ?? {};
  const previous = list[i];
  // More bytes for a row that was given up: it is still coming.
  const back = e.state === "progress" && previous?.state === "failed" && !previous.blocked;
  const state = e.state === "completed" ? "completed" : ctx.blocked || e.state === "failed" ? "failed" : back ? "started" : previous?.state ?? "started";
  const suggestedFilename = e.suggestedFilename ?? previous?.suggestedFilename;
  const keepId = state === "completed" && !ctx.private && !ctx.blocked ? readKeepId(e.keepId) : undefined;
  const row: Download = {
    ...known, id: previous?.id ?? ctx.id(), url: url || previous?.url || "", state, startedAt: previous?.startedAt ?? ctx.now,
    name: fileName({ ...e, suggestedFilename, filename: e.filename ?? (e.path ? undefined : previous?.name) }),
    ...(e.downloadId ? { downloadId: e.downloadId } : {}),
    ...(ctx.wvId ? { wvId: ctx.wvId } : {}), ...(suggestedFilename ? { suggestedFilename } : {}),
    ...(e.nameCleaned ? { nameCleaned: true } : {}), ...(keepId ? { keepId } : {}),
    ...(e.receivedBytes !== undefined ? { receivedBytes: e.receivedBytes } : {}), ...(e.totalBytes !== undefined ? { totalBytes: e.totalBytes } : {}),
    ...(state !== "started" ? { endedAt: ctx.now } : back ? { endedAt: undefined } : {}), ...(e.path ? { path: e.path } : {}),
    ...(ctx.private ? { private: true } : {}), ...(ctx.tabId ? { tabId: ctx.tabId } : {}), ...(ctx.blocked ? { blocked: true } : {}),
    // The first event's page wins (the row spreads `previous`); a later event never replaces it.
    ...(!previous?.pageUrl && ctx.pageUrl ? { pageUrl: ctx.pageUrl.slice(0, 2000) } : {}),
  };
  return retainDownloads(i < 0 ? [row, ...list] : list.map((d, index) => index === i ? row : d), row);
}

/** Active transfers must keep their controls. Also retain the newest report even if all history slots are occupied. */
export function retainDownloads(rows: Download[], report?: Download): Download[] {
  if (rows.length <= MAX_DOWNLOADS) return rows;
  const keepReport = report?.state !== undefined && report.state !== "started";
  let remaining = Math.max(1, MAX_DOWNLOADS - inProgress(rows)) - (keepReport ? 1 : 0);
  return rows.filter(row => row.state === "started" || row === report || remaining-- > 0);
}

/** A PDF of a private tab stays out of Reader, which keeps a copy in the workspace and remembers it. */
export const canOpenInReader = (d: Download) => d.state === "completed" && !d.blocked && !d.private && !!d.path && /\.pdf$/i.test(d.name);

/** Only web addresses (not blob:, data:, file:), and not one that the 2000-character cut may have shortened. */
function wholeWebAddress(url: string): boolean {
  try { return url.length < 2000 && /^https?:$/.test(new URL(url).protocol); } catch { return false; }
}

/**
 * Open the link again, for a row that failed or was cancelled and whose page is gone (Mini was started again, the person moved on), so
 * Try again has nowhere to ask from: a new tab of the person's own, as if they had pasted the address. Never one from a private tab.
 */
export const canOpenLink = (d: Download): boolean => !d.runningAt && (d.state === "failed" || d.state === "cancelled") && !d.blocked && !d.private && wholeWebAddress(d.url);

/**
 * Try again for a row that failed or was cancelled: the same address is sent to the page that started it, and only while that page is still the
 * one the person is on and is not busy. Anything less certain gets no button, and the row keeps its text.
 */
export function canRetry(
  d: Download,
  tab: { id: string; url: string; private: boolean; agent: boolean } | undefined,
  page: { wvId?: string; loading?: boolean } | undefined,
): boolean {
  // Not a block by the organization, which stays a block.
  if ((d.state !== "failed" && d.state !== "cancelled") || d.blocked || d.runningAt) return false;
  if (!wholeWebAddress(d.url)) return false;
  // The tab that started it, still on the page it started from (a row from an earlier run recorded no page).
  if (!tab || !d.tabId || tab.id !== d.tabId || !d.pageUrl || tab.url !== d.pageUrl) return false;
  // Never an agent's tab, and a private row only in a private tab (and the other way round).
  if (tab.agent || tab.private !== !!d.private) return false;
  // The same page as before, and not in the middle of a load that this would interrupt.
  return !!page?.wvId && page.wvId === d.wvId && !page.loading;
}

/**
 * Where a downloaded file is from, as the shared source shape (docs/design/sources.md): the file's own address, else the page it
 * was found on (a file a page made itself has no address, and one at the 2000-character cut may be only half of it). Never for a
 * private download.
 */
function downloadSource(d: Download): PageSource | undefined {
  if (d.private) return undefined;
  const own = d.url.length < 2000 ? sourceUrl(d.url) : null;
  const url = own ?? (d.pageUrl && d.pageUrl.length < 2000 ? sourceUrl(d.pageUrl) : null);
  return url ? { kind: "page", url } : undefined;
}

/**
 * The `open.file` data for opening a finished PDF in Reader. Kin: `kinFrom` names the tab it was downloaded in (that tab's
 * sidebar id; the host stamps the Browser as the sender), never for a download from a private tab. `source` says where on the
 * web the file is from, so a quote taken from it later can name its address.
 */
export function downloadOpenData(d: Download): { path: string; mime: "application/pdf"; kinFrom?: string; source?: PageSource } {
  const source = downloadSource(d);
  return { path: d.path ?? "", mime: "application/pdf", ...(d.tabId && !d.private ? { kinFrom: d.tabId } : {}), ...(source ? { source } : {}) };
}
// From 999,950 B the KB figure would round up to "1000.0 KB", so megabytes start there (and at 1,023.95 KB on Windows); gigabytes the same way.
const bytes = (n: number, step: number) => n >= (step - 0.05) * step * step ? `${(n / step ** 3).toFixed(1)} GB` : n >= (step - 0.05) * step ? `${(n / (step * step)).toFixed(1)} MB` : n >= step ? `${(n / step).toFixed(1)} KB` : `${n} B`;

export const inProgress = (list: Download[]) => list.filter((d) => d.state === "started").length;

/** What is shown under the file name. */
export function statusLine(d: Download, now: number, step: number = sizeStep()): string {
  const secs = Math.max(0, Math.round(((d.endedAt ?? now) - d.startedAt) / 1000));
  if (d.blocked) return d.state === "completed" ? "Blocked by your organisation. Delete the file if it was saved" : "Blocked by your organisation";
  const took = secs < 2 ? "" : secs < 90 ? ` · ${secs} s` : ` · ${Math.round(secs / 60)} min`;
  if (d.state === "started") {
    const { receivedBytes, totalBytes } = d;
    if (receivedBytes === undefined || (receivedBytes === 0 && !totalBytes)) return `Downloading${took}`;
    return `${bytes(receivedBytes, step)}${totalBytes ? ` / ${bytes(totalBytes, step)}` : ""}`;
  }
  if (d.state === "cancelled") return "Cancelled";
  if (d.runningAt) return "Downloading in another window";
  if (d.state === "failed") return "Failed. Try the link again";
  return "Done"; // how long it took is news to nobody once the file is there
}

const DOCUMENT_EXT = "pdf|docx?|xlsx?|pptx?|odt|ods|odp|rtf|txt|csv|jpe?g|png|gif|webp|heic|svg|mp3|mp4|mov|zip";
const PROGRAM_EXT = "exe|scr|com|bat|cmd|msi|pif|jar|js|jse|vbs|vbe|wsf|wsh|ps1|lnk|hta|cpl|sh|command|pkg|dmg|apk";
// "invoice.pdf.exe", also with spaces between ("invoice.pdf .exe") or after a copy number ("invoice.pdf (1).exe").
const DISGUISED = new RegExp(`\\.(${DOCUMENT_EXT})(?:\\s*\\(\\d+\\))?\\s*\\.(${PROGRAM_EXT})$`, "i");

/** A sentence about the file's name when it is not what it looks like, or "". Shown under the row so the name can be trusted at a glance. */
export function nameWarning(d: Pick<Download, "name" | "suggestedFilename" | "nameCleaned">): string {
  const notes: string[] = [];
  const asked = d.suggestedFilename?.trim();
  if (d.nameCleaned || (asked && cleanName(asked) !== asked)) notes.push("Hidden characters were taken out of the name.");
  const [, looksLike, really] = DISGUISED.exec(d.name) ?? [];
  if (looksLike && really) notes.push(`Looks like a .${looksLike.toLowerCase()} file, but it is a .${really.toLowerCase()} program.`);
  return notes.join(" ");
}

const hostOf = (address: string | undefined): string => {
  if (!address) return "";
  try {
    const u = new URL(address);
    if (u.protocol === "blob:") return hostOf(u.pathname);
    return u.protocol === "https:" || u.protocol === "http:" ? u.host.replace(/^www\./, "") : "";
  } catch { return ""; }
};

/**
 * Where the file came from, in words: "From cdn.example, found on files.example" (the file's own host first, then the page it
 * was found on when that differs), "From files.example" for a blob or one host, or "" for a private download or when no web
 * address is known. Needs no switch: it is built from the row's own addresses.
 */
export function sourceLine(d: Pick<Download, "url" | "pageUrl" | "private">): string {
  if (d.private) return "";
  const file = hostOf(d.url);
  const page = hostOf(d.pageUrl);
  if (file && page && file !== page) return `From ${file}, found on ${page}`;
  const host = file || page;
  return host ? `From ${host}` : "";
}

/** The address to copy for where a file came from: its own, or the page it was on when the page made the file itself. */
export function sourceAddress(d: Pick<Download, "url" | "pageUrl">): string | undefined {
  return [d.url, d.pageUrl].find((u) => !!u && /^https?:\/\//i.test(u));
}

/**
 * Persisted list: never private downloads, never the page a download came from, and no in-progress rows (the app may have closed mid-way).
 * One still running is saved as failed with the time it was last known to run: other windows read it as downloading there until that is old.
 */
export const storable = (list: Download[], now = Date.now()): Download[] => list.filter((d) => !d.private).slice(0, MAX_DOWNLOADS).map(({ pageUrl: _page, batch: _batch, ...d }) => (d.state === "started" ? { ...d, state: "failed" as const, endedAt: d.endedAt ?? d.startedAt, runningAt: now } : d));

/** The top-bar status item while downloads run (CONTRACT § 5, `notify/status`), or null when none do. */
export function downloadStatus(list: Download[]): { icon: string; text: string; tooltip: string; tint: "accent" } | null {
  const running = list.filter((d) => d.state === "started");
  if (!running.length) return null;
  const tooltip = running.length === 1 ? `Downloading ${running[0].name}` : `${running.length} downloads in progress`;
  return { icon: "download", text: String(running.length), tooltip: tooltip.slice(0, 200), tint: "accent" };
}
