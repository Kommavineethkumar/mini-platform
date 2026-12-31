// Small bits of live UI state that pages.ts feeds and the views draw: downloads, page prompts, quiet toasts.
import { signal } from "@preact/signals";
import { MAX_DOWNLOADS, applyDownload, canOpenInReader, canRetry, cleanName, downloadOpenData, retainDownloads, storable, type Download, type DownloadEvent } from "./core/downloads";
import { addPrompt, dropExpired, dropForTab, dropPrompt, forgetOne, remember, remembered, type Prompt, type SitePerms, type Waiting } from "./core/prompts";
import { grantPermit, hasPermit, permitKey, type Permits } from "./core/agentPrompts";
import { noteForAgent } from "./agentNotes";
import { readKeepId, readKept, type Kept } from "./core/keepDownload";
import { KV } from "./core/types";
import { readAskFrom, type AskFrom } from "./core/askAnchor";
import { mini } from "./mini";
import { wv } from "./webview";
import { blockFor } from "./orgPolicy";
import { overPage, sayOverPage } from "./pageNotice";

// ---------------------------------------------------------------- downloads

export const downloads = signal<Download[]>([]);
/** Set when something was downloaded since the popover was last opened (draws the dot on the toolbar button). */
export const downloadsUnseen = signal(0);
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let historyRevision = 0;
let dismissalWrite: Promise<boolean> | undefined;
let historyWrite: Promise<boolean> | undefined;
/** The rows this view has seen in the saved list: one of them that is not there any more was taken out in another window. */
const wereSaved = new Set<string>();
/** A window says this often that its downloads still run. One not heard of for the longer time is gone (a hidden window's timers may run only once a minute). */
export const RUNNING_EVERY_MS = 10_000;
export const RUNNING_FOR_MS = 75_000;
let runningTimer: ReturnType<typeof setInterval> | undefined;
function sayStillRunning() {
  runningTimer ??= setInterval(() => {
    if (downloads.peek().some((d) => d.state === "started" && !d.private)) return void saveDownloadHistory();
    clearInterval(runningTimer); runningTimer = undefined;
  }, RUNNING_EVERY_MS);
}
let goneTimer: ReturnType<typeof setTimeout> | undefined;
/** The rows running in another window fail here once that window has said nothing for too long. */
function watchOtherWindows() {
  clearTimeout(goneTimer); goneTimer = undefined;
  const last = downloads.peek().flatMap((d) => d.runningAt ?? []);
  if (last.length) goneTimer = setTimeout(() => {
    if (downloads.peek().some((d) => d.runningAt && !stillRuns(d))) downloads.value = downloads.peek().map((d) => stillRuns(d) ? d : notRunning(d));
    watchOtherWindows();
  }, Math.max(0, Math.min(...last) + RUNNING_FOR_MS - Date.now()));
}
const stillRuns = (d: { runningAt?: number }) => d.runningAt !== undefined && Math.abs(Date.now() - d.runningAt) < RUNNING_FOR_MS;
const notRunning = <T extends { runningAt?: number }>({ runningAt: _at, ...d }: T) => d as T;
/** The rows whose download this view was told of itself. Any other row is a copy of what a window saved, and the saved one is newer. */
const heardHere = new Set<string>();

/** `gone`: the rows the person took off the list here ("all" for the whole list). */
function saveDownloadHistory(gone?: ReadonlySet<string> | "all"): Promise<boolean> {
  const snapshot = storable(downloads.value);
  const workspace = mini.context?.workspace;
  const persist = async () => {
    try {
      let rows = snapshot;
      if (gone !== "all") {
        // A transfer can finish before this view has loaded the saved list, and another window saves its own there.
        if (!gone && mini.context?.workspace !== workspace) return false;
        const saved = readSavedDownloadRows(await mini.kv.get<unknown>(KV.downloads));
        if (mini.context?.workspace !== workspace || (!saved && !gone)) return false;
        // A list that can't be made out is replaced by what is left here once the person takes something off it.
        const others = missingSavedDownloads(saved ?? [], snapshot).filter((d) => !gone?.has(d.id));
        rows = settledElsewhere(snapshot, saved ?? []);
        // Newest first, as in the list: the oldest go when there are too many.
        if (others.length) rows = storable([...rows, ...others].sort((a, b) => b.startedAt - a.startedAt));
      }
      await mini.kv.set(KV.downloads, rows);
      for (const d of rows) wereSaved.add(d.id);
      return true;
    } catch { return false; }
  };
  const write = historyWrite ? historyWrite.then(persist) : persist();
  historyWrite = write;
  void write.then(() => { if (historyWrite === write) historyWrite = undefined; });
  return write;
}

function saveDismissedHistory(gone: ReadonlySet<string> | "all") {
  historyRevision++;
  const write = saveDownloadHistory(gone);
  dismissalWrite = write;
  void write.then((confirmed) => {
    if (dismissalWrite !== write) return;
    dismissalWrite = undefined;
    if (!confirmed) quietToast("Browser couldn’t confirm the Downloads list was saved.");
  });
}

const rid = () => `d_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** Told of every change a live download event makes to this view's list (not of the saved list being read back). Downloads land uses it. */
export const downloadChanges = new Set<(before: Download[], after: Download[]) => void>();

/** Set while files are saved together (pageFiles.ts): says whether a download that just started is one of them. */
export const batchClaim: { take?: (row: Download) => boolean } = {};

export function noteDownload(e: DownloadEvent, ctx: { private?: boolean; tabId?: string; wvId?: string; now?: number; blocked?: boolean; pageUrl?: string }) {
  const before = downloads.value;
  let next = applyDownload(before, e, { now: ctx.now ?? Date.now(), id: rid, private: ctx.private, tabId: ctx.tabId, wvId: ctx.wvId, blocked: ctx.blocked, pageUrl: ctx.pageUrl });
  if (batchClaim.take) {
    const mine = next.find((d) => !before.some((b) => b.id === d.id));
    if (mine && batchClaim.take(mine)) next = next.map((d) => (d === mine ? { ...d, batch: true } : d));
  }
  downloads.value = next;
  for (const fn of downloadChanges) { try { fn(before, next); } catch { /* a listener never breaks the list */ } }
  const previousRows = new Set(before);
  const row = next.find(d => !previousRows.has(d))!;
  heardHere.add(row.id);
  if (row.state === "started" && !row.private) sayStillRunning();
  if (row.downloadId && quietTimers.has(row.downloadId)) {
    if (row.state === "started") waitForWord(row.downloadId);
    else { clearTimeout(quietTimers.get(row.downloadId)); quietTimers.delete(row.downloadId); }
  }
  // Byte updates are live only. A progress event may also be the first event for a transfer.
  if (e.state === "progress" && row.state === "started" && before.some(d => d.id === row.id && d.private === row.private)) return row;
  downloadsUnseen.value++;
  if (!ctx.private && !saveTimer) saveTimer = setTimeout(() => { saveTimer = null; void saveDownloadHistory(); }, 1500);
  return row;
}
export const clearDownloads = (reviewed?: readonly Download[]) => {
  const current = downloads.value;
  const seen = reviewed === undefined ? undefined : new Set(reviewed);
  const removed = new Set<string>();
  const next = current.filter(d => {
    if (d.state === "started" || d.runningAt || (seen && !seen.has(d))) return true;
    if (!d.private) removed.add(d.id);
    return false;
  });
  if (seen && next.length === current.length) return;
  downloads.value = next;
  // Clear only applies to the reviewed rows. Clearing session-only entries must not overwrite unloaded history.
  if (!seen || removed.size) saveDismissedHistory(seen ? removed : "all");
};
export const cancellingDownloads = signal<string[]>([]);

// Chromium reports a cancelled transfer as "failed", either side of the command reply.
// Keep only opaque IDs while awaiting a late event, never the file or its URL.
const pendingCancels = new Map<string, { failed: boolean }>();
const confirmedCancels = new Set<string>();
export function isCancellationEvent(page: string, downloadId: string): boolean {
  const key = JSON.stringify([page, downloadId]);
  const pending = pendingCancels.get(key);
  if (!pending) return confirmedCancels.delete(key);
  pending.failed = true;
  return true;
}

/** A page that went away takes its downloads with it: rows still "started" for that webview would never finish. */
export function failDownloadsFor(wvId: string) { failStarted((d) => d.wvId === wvId); }
function failStarted(gone: (d: Download) => boolean) {
  if (!downloads.value.some((d) => d.state === "started" && gone(d))) return;
  const now = Date.now();
  downloads.value = downloads.value.map((d) => d.state === "started" && gone(d) ? { ...d, state: "failed", endedAt: now } : d);
  void saveDownloadHistory();
}

/** How long a download whose page was closed may say nothing before its row says it failed. Chromium tells of one that runs many times a second. */
export const DOWNLOAD_QUIET_MS = 20_000;
const quietTimers = new Map<string, ReturnType<typeof setTimeout>>();
/**
 * The Browser closed a page while it was downloading. An engine that names each download (Chromium) goes on with it and keeps
 * telling of it under the closed page's id, so the row goes on too; any other never says how it ended, so the row fails now.
 */
export function letDownloadsGo(wvId: string) {
  failStarted((d) => d.wvId === wvId && !d.downloadId);
  for (const d of downloads.value) if (d.wvId === wvId && d.state === "started" && d.downloadId) waitForWord(d.downloadId);
}
function waitForWord(downloadId: string) {
  clearTimeout(quietTimers.get(downloadId));
  quietTimers.set(downloadId, setTimeout(() => {
    quietTimers.delete(downloadId);
    failStarted((d) => d.downloadId === downloadId);
  }, DOWNLOAD_QUIET_MS));
}
export async function cancelDownload(id: string, removeOnSuccess = false) {
  const d = downloads.value.find((row) => row.id === id);
  if (!d || d.state !== "started" || cancellingDownloads.value.includes(id)) return;
  if (!d.wvId || !d.downloadId) {
    quietToast("This download can’t be cancelled individually.");
    return;
  }
  cancellingDownloads.value = [...cancellingDownloads.value, id];
  const key = JSON.stringify([d.wvId, d.downloadId]);
  const pending = { failed: false };
  pendingCancels.set(key, pending);
  let confirmed = false;
  try { confirmed = (await wv.cancelDownload(d.wvId, d.downloadId)).ok === true; }
  catch { /* Some hosts do not support cancelling an individual download. */ }
  finally {
    pendingCancels.delete(key);
    cancellingDownloads.value = cancellingDownloads.value.filter(rowId => rowId !== id);
  }

  if (!downloads.value.some(row => row.id === id && row.state === "started")) return;
  if (!confirmed) {
    if (pending.failed) {
      noteDownload({ downloadId: d.downloadId, state: "failed" }, { wvId: d.wvId, private: d.private });
      quietToast(`${d.name} didn't download`);
    } else quietToast("Couldn’t confirm download cancellation.");
    return;
  }
  if (!pending.failed) {
    if (confirmedCancels.size >= MAX_DOWNLOADS) {
      const oldest = confirmedCancels.values().next();
      if (!oldest.done) confirmedCancels.delete(oldest.value);
    }
    confirmedCancels.add(key);
  }
  if (removeOnSuccess) {
    dismissDownload(id);
    return;
  }
  downloads.value = downloads.value.map(row => row.id === id ? { ...row, state: "cancelled", endedAt: Date.now() } : row);
  if (!d.private) void saveDownloadHistory();
}
export const removeDownload = (id: string) => {
  if (downloads.peek().some(d => d.id === id && d.state === "started")) {
    void cancelDownload(id, true);
    return;
  }
  dismissDownload(id);
};
const dismissDownload = (id: string) => {
  const list = downloads.peek();
  const item = list.find(d => d.id === id);
  if (!item) return;
  downloads.value = list.filter(d => d.id !== id);
  // Removing a session-only item must not rewrite or invalidate the saved Downloads list.
  if (!item.private) saveDismissedHistory(new Set([id]));
};
/**
 * Undo of Remove or Clear: the rows taken away go back to their places in `order`, the list as it was before. Downloads that
 * arrived since stay on top, and a row that is still here keeps its newer state. Only the list changes, never a file.
 */
export function restoreDownloads(gone: readonly Download[], order: readonly Download[]) {
  const current = downloads.peek();
  const here = new Map(current.map(d => [d.id, d]));
  const back = new Set(gone.filter(d => !here.has(d.id)).map(d => d.id));
  if (!back.size) return;
  const known = new Set(order.map(d => d.id));
  downloads.value = retainDownloads([
    ...current.filter(d => !known.has(d.id)),
    ...order.flatMap(d => here.get(d.id) ?? (back.has(d.id) ? [d] : [])),
  ]);
  if (gone.some(d => back.has(d.id) && !d.private)) saveDismissedHistory(new Set());
}
export const openingDownloads = signal<string[]>([]);

/** A download action must still match the completed file shown when its control was rendered. */
export function reviewedDownload(d: Download): Download | undefined {
  return downloads.value.find(row => row.id === d.id && row.state === "completed" && row.path === d.path && !!row.path);
}

/**
 * Open a finished PDF in Reader through the `open.file` intent (the one open path the Browser has). Nothing else is ever
 * opened or run. Kin: it names the tab the download came from (`kinFrom`, the tab's sidebar id), never a private tab's.
 */
export async function openDownloadInReader(d: Download): Promise<void> {
  const current = reviewedDownload(d);
  if (!current || !canOpenInReader(current) || openingDownloads.value.includes(d.id)) return;
  openingDownloads.value = [...openingDownloads.value, d.id];
  try {
    const result = await mini.intents.send({ intent: "open.file", data: downloadOpenData(current) });
    if (!result.ok) {
      if (result.status === "none") quietToast("Reader isn’t available to open this download.");
      else if (result.status === "denied") quietToast(result.error?.message ?? "Browser wasn’t allowed to open this download in Reader.");
      else if (result.status === "error") quietToast(result.error?.message ?? "Reader is unavailable.");
    }
  } catch (e) { quietToast((e as Error).message); }
  finally { openingDownloads.value = openingDownloads.value.filter(id => id !== d.id); }
}

/** Pending row -> webview. Distinct retries cannot both tell the same page to navigate. */
export const retryingDownloads = signal<ReadonlyMap<string, string>>(new Map());
export const retryPendingInView = (wvId: string): boolean => [...retryingDownloads.peek().values()].includes(wvId);

/**
 * Try again for a row that failed or was cancelled: send the same address to the page that started it, as a click on a link in that page would. The
 * tab's own address, title and history are not touched. The row goes only once the engine has taken the request; the new
 * download arrives as an ordinary event with its own row. "skipped" = nothing was sent. The organization's address rules are asked
 * first, as navigate() does, so a blocked or plain-http address is never requested. `beforeSend` runs right before the engine is
 * told, for the caller to say the Browser (not the page) is sending the page on (Look again's sign-in watch, pages.ts `pageLeftBy`).
 */
export async function retryDownload(
  d: Download,
  tab: { id: string; url: string; private: boolean; agent: boolean } | undefined,
  page: { wvId?: string; loading?: boolean } | undefined,
  beforeSend?: () => void,
): Promise<"started" | "refused" | "skipped"> {
  const current = downloads.value.find(row => row.id === d.id);
  const wvId = page?.wvId;
  if (!current || !wvId || !canRetry(current, tab, page) || current.url !== d.url || current.startedAt !== d.startedAt ||
      blockFor(current.url, { agent: false }) || retryingDownloads.peek().has(d.id) || retryPendingInView(wvId)) return "skipped";
  retryingDownloads.value = new Map(retryingDownloads.peek()).set(d.id, wvId);
  try {
    beforeSend?.();
    await wv.navigate(wvId, current.url);
    // The row may have changed or gone while the engine answered: only the row that was retried is removed.
    if (downloads.peek().some(row => row.id === d.id && row.state === current.state && row.url === current.url)) dismissDownload(d.id);
    return "started";
  } catch {
    // Never the address or the engine's words: both can carry what the page put there.
    quietToast("Couldn’t start that download again.");
    return "refused";
  } finally {
    const next = new Map(retryingDownloads.peek());
    next.delete(d.id);
    retryingDownloads.value = next;
  }
}

// Some older records have no URL. They still need an identifiable row and a real transfer state.
type SavedDownload = Omit<Download, "url"> & { url?: string };
function isSavedDownload(value: unknown): value is SavedDownload {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const d = value as Partial<Download>;
  return typeof d.id === "string" && d.id.length > 0 && typeof d.name === "string" &&
    (d.state === "started" || d.state === "completed" || d.state === "failed" || d.state === "cancelled") &&
    Number.isFinite(d.startedAt) &&
    [d.endedAt, d.receivedBytes, d.totalBytes, d.runningAt].every(v => v === undefined || Number.isFinite(v)) &&
    [d.url, d.path, d.downloadId, d.wvId, d.tabId, d.suggestedFilename].every(v => v === undefined || typeof v === "string") &&
    [d.private, d.blocked, d.nameCleaned].every(v => v === undefined || typeof v === "boolean");
}

function readSavedDownloadRows(raw: unknown): SavedDownload[] | undefined {
  if (raw == null) return [];
  return Array.isArray(raw) && raw.every(isSavedDownload) ? raw.map((d) => stillRuns(d) ? d : notRunning(d)) : undefined;
}

function missingSavedDownloads(saved: readonly SavedDownload[], live: readonly Download[]): Download[] {
  return saved.filter(d => !live.some(row => row.id === d.id || !!d.downloadId && row.downloadId === d.downloadId))
    .map(({ keepId, kept, ...d }) => {
      const id = readKeepId(keepId), copy = readKept(kept);
      return { ...d, url: d.url ?? "", name: cleanName(d.name) || "Download", ...(id ? { keepId: id } : {}), ...(copy ? { kept: copy } : {}) };
    });
}

/**
 * A download of another window is a copy of what that window saved: when it says that it still runs, or how it ended, the row here
 * takes it. Gives back `rows` itself when there is nothing new.
 */
function settledElsewhere(rows: Download[], saved: readonly SavedDownload[]): Download[] {
  const stale = (d: Download) => d.state === "failed" && !d.private && !heardHere.has(d.id);
  const here = new Map(rows.filter(stale).map((d) => [d.id, d]));
  const ended = new Map(saved.filter((d) => here.has(d.id) && (d.state !== "failed" || d.runningAt !== here.get(d.id)?.runningAt)).map((d) => [d.id, d]));
  if (!ended.size) return rows;
  return rows.map((d) => {
    const now = stale(d) ? ended.get(d.id) : undefined;
    return (now && missingSavedDownloads([now], [])[0]) ?? d;
  });
}

/** Remember the copy that was made of a download, with its row. A row taken off the list meanwhile keeps nothing. */
export function noteKept(id: string, kept: Kept): void {
  if (!downloads.peek().some(d => d.id === id && !d.private)) return;
  downloads.value = downloads.peek().map(d => d.id === id ? { ...d, kept } : d);
  void saveDownloadHistory();
}

/** Mini no longer has the id it gave this download (it was started again since), so a copy is not offered for it any more. */
export function dropKeepId(id: string): void {
  if (!downloads.peek().some(d => d.id === id && d.keepId)) return;
  downloads.value = downloads.peek().map(({ keepId, ...d }) => d.id === id || !keepId ? d : { ...d, keepId });
  void saveDownloadHistory();
}

export async function loadDownloads(): Promise<boolean> {
  const revision = historyRevision;
  try {
    // Reopening while a dismissal is saving must not read the old on-disk list.
    if (dismissalWrite) await dismissalWrite;
    if (revision !== historyRevision) return false;
    const saved = readSavedDownloadRows(await mini.kv.get<unknown>(KV.downloads));
    if (revision !== historyRevision) return false;
    // An incomplete snapshot is not an empty history. Keep live rows intact and let the UI offer a read-only retry.
    if (!saved) return false;
    for (const d of saved) wereSaved.add(d.id);
    if (!saved.length) return true;
    const live = settledElsewhere(downloads.value, saved);
    downloads.value = retainDownloads([...live, ...missingSavedDownloads(saved, live)]);
    watchOtherWindows();
    return true;
  } catch { return false; }
}

/** Another window saved the list: what was removed there goes here too, or this view would put it back with its next download,
 *  and a download that ended there says so here. */
export async function followSavedDownloads(): Promise<void> {
  // What this view is about to save comes first; saving it brings this here again.
  if (saveTimer || historyWrite) return;
  const revision = historyRevision;
  const saved = readSavedDownloadRows(await mini.kv.get<unknown>(KV.downloads).catch(() => "unread"));
  if (!saved || saveTimer || historyWrite || revision !== historyRevision) return;
  const there = new Set(saved.map((d) => d.id));
  const gone = (d: Download) => !d.private && d.state !== "started" && wereSaved.has(d.id) && !there.has(d.id);
  const rows = settledElsewhere(downloads.peek(), saved);
  if (rows.some(gone)) downloads.value = rows.filter((d) => !gone(d));
  else if (rows !== downloads.peek()) downloads.value = rows;
  watchOtherWindows();
}

// ---------------------------------------------------------------- prompts

export const prompts = signal<Prompt[]>([]);
export const sitePerms = signal<SitePerms>({});
const queuedListeners = new Set<(p: Prompt) => void>();
/** Be told when a new prompt is queued (the agent actions race their op against a dialog opening). Returns the way to stop. */
export const onPromptQueued = (fn: (p: Prompt) => void) => { queuedListeners.add(fn); return () => { queuedListeners.delete(fn); }; };
export const queuePrompt = (p: Prompt) => {
  const before = prompts.value;
  prompts.value = addPrompt(before, p);
  if (prompts.value !== before) for (const f of [...queuedListeners]) { try { f(p); } catch { /* a listener must not stop the queue */ } }
};
export const promptsOf = (tabId: string): Prompt[] => prompts.value.filter((p) => p.tabId === tabId);
/**
 * An agent run is waiting for the person to answer this prompt: keep it past the engine's backstop and show it with the run's name.
 * Returns false when the prompt is gone.
 */
export function holdForPerson(requestId: string, w: Omit<Waiting, "since">, now = Date.now()): boolean {
  const p = prompts.value.find((x) => x.requestId === requestId);
  if (!p) return false;
  if (!p.waiting) prompts.value = prompts.value.map((x) => (x.requestId === requestId ? ({ ...x, waiting: { ...w, since: now } } as Prompt) : x));
  return true;
}
/** The person answered (or the agent did): `outcome` is told to the agent in its next result when the prompt came up on an agent tab. */
export const settlePrompt = (requestId: string, outcome?: string) => {
  const p = prompts.value.find((x) => x.requestId === requestId);
  if (p && outcome && (p.agent || p.waiting)) noteForAgent(p.tabId, `The person answered the page's ${p.kind === "dialog" ? p.dialog : p.kind} prompt: ${outcome}.`);
  prompts.value = dropPrompt(prompts.value, requestId);
};
// The person's yes to a permission an agent run handed over, kept for that tab and origin for the task.
export const permits = signal<Permits>({});
export const permitFor = (tabId: string, origin: string, permission: string) => hasPermit(permits.value, permitKey(tabId, origin, permission), Date.now());
export const grantFor = (tabId: string, origin: string, permission: string) => { permits.value = grantPermit(permits.value, permitKey(tabId, origin, permission), Date.now()); };
export const clearPermits = () => { permits.value = {}; };
export const dropExpiredPrompts = (now = Date.now()) => { const next = dropExpired(prompts.value, now); if (next !== prompts.value) prompts.value = next; };
export const dropTabPrompts = (tabId: string, over?: (p: Prompt) => boolean) => { const next = dropForTab(prompts.value, tabId, over); if (next !== prompts.value) prompts.value = next; };
// Personal entries use the origin. Project entries use an unambiguous (profile, origin) pair.
export const permissionSiteKey = (origin: string, profile?: string) => profile ? JSON.stringify([profile, origin]) : origin;
export const rememberedAnswer = (origin: string, permission: string, profile?: string) => remembered(sitePerms.value, permissionSiteKey(origin, profile), permission);
type PermChange = (p: SitePerms) => SitePerms;
const readPerms = (v: unknown): SitePerms | undefined => (v && typeof v === "object" && !Array.isArray(v) ? v as SitePerms : undefined);
/** Changes this view shows that are not stored yet. One that can't be stored goes with the next, or holds until the Browser closes. */
let permChanges: PermChange[] = [];
let permQueue: Promise<unknown> = Promise.resolve();
const permsInLine = <T>(fn: () => Promise<T>): Promise<T> => { const p = permQueue.then(fn, fn); permQueue = p.catch(() => {}); return p; };
const showPerms = (stored: SitePerms) => { sitePerms.value = permChanges.reduce((p, fn) => fn(p), stored); };
/** Change the kept answers as they are stored now: another window may have been given one, or had one taken back, since this one read them. */
function changePerms(fn: PermChange): void {
  const workspace = mini.context?.workspace;
  permChanges.push(fn);
  sitePerms.value = fn(sitePerms.value);
  void permsInLine(async () => {
    if (mini.context?.workspace !== workspace) { permChanges = permChanges.filter((c) => c !== fn); return; }
    const mine = permChanges.slice(0, permChanges.indexOf(fn) + 1);
    if (!mine.length) return;
    for (let attempt = 0; attempt < 5; attempt++) {
      const raw = await mini.kv.get<unknown>(KV.sitePerms, workspace);
      const next = mine.reduce((p, c) => c(p), readPerms(raw) ?? {});
      const swapped = await mini.kv.compareExchange?.(KV.sitePerms, raw, next, workspace);
      if (swapped === false) continue;
      if (swapped === undefined) await mini.kv.set(KV.sitePerms, next, workspace);
      if (mini.context?.workspace !== workspace) return;
      permChanges = permChanges.filter((c) => !mine.includes(c));
      showPerms(next);
      return;
    }
  }).catch(() => {});
}
/** `from` (Labs, Ask from where it asked) is where on the page the request asked from; an answer given without one keeps none. */
export function rememberAnswer(origin: string, permission: string, decision: "allow" | "deny", profile?: string, from?: AskFrom) {
  changePerms((p) => remember(p, permissionSiteKey(origin, profile), permission, decision));
  setAskedFrom(permissionSiteKey(origin, profile), permission, from);
}
/** Take back one remembered answer; the page is asked again next time. */
export function forgetAnswer(origin: string, permission: string, profile?: string) {
  changePerms((p) => forgetOne(p, permissionSiteKey(origin, profile), permission));
  setAskedFrom(permissionSiteKey(origin, profile), permission, undefined);
}
/** Take back every remembered answer for a site (site information's "Forget this site"); each is asked again next time. */
export function forgetSiteAnswers(origin: string, profile?: string) {
  const key = permissionSiteKey(origin, profile);
  changePerms((p) => { const { [key]: _gone, ...rest } = p; return key in p ? rest : p; });
  if (askedFrom.value[key]) {
    const { [key]: _gone, ...rest } = askedFrom.value;
    askedFrom.value = rest;
    void mini.kv.set(KV.askFrom, askedFrom.value).catch(() => {});
  }
}

// Labs, Ask from where it asked (round eighteen): where on the page each remembered answer asked from, kept beside sitePerms under
// the same keys, so site information can say "Asked when you used “Join with camera”". A label only: it decides nothing.
export type AskedFrom = Record<string, Record<string, AskFrom>>;
export const askedFrom = signal<AskedFrom>({});
const ASKED_FROM_MAX = 200;
function setAskedFrom(key: string, permission: string, from: AskFrom | undefined) {
  const cur = askedFrom.value[key];
  if (!from && !cur?.[permission]) return;
  let next: AskedFrom;
  if (from) {
    const keys = Object.keys(askedFrom.value);
    const base = keys.length >= ASKED_FROM_MAX && !cur ? Object.fromEntries(keys.slice(-(ASKED_FROM_MAX - 50)).flatMap((k) => { const v = askedFrom.value[k]; return v ? [[k, v] as const] : []; })) : askedFrom.value;
    next = { ...base, [key]: { ...base[key], [permission]: from } };
  } else {
    if (!cur) return;
    const { [permission]: _x, ...left } = cur;
    const { [key]: _k, ...rest } = askedFrom.value;
    next = Object.keys(left).length ? { ...rest, [key]: left } : rest;
  }
  askedFrom.value = next;
  void mini.kv.set(KV.askFrom, next).catch(() => {});
}
/** Where a remembered answer asked from, if it was kept. */
export const askedFromOf = (origin: string, permission: string, profile?: string): AskFrom | undefined => askedFrom.value[permissionSiteKey(origin, profile)]?.[permission];
export async function loadAskedFrom() {
  try {
    const v = await mini.kv.get<unknown>(KV.askFrom);
    if (!v || typeof v !== "object" || Array.isArray(v)) return;
    const out: AskedFrom = {};
    for (const [key, perms] of Object.entries(v as Record<string, unknown>).slice(-ASKED_FROM_MAX)) {
      if (!perms || typeof perms !== "object" || Array.isArray(perms)) continue;
      const kept: Record<string, AskFrom> = {};
      for (const [p, f] of Object.entries(perms as Record<string, unknown>)) { const r = readAskFrom(f); if (r && p.length <= 60) kept[p] = r; }
      if (Object.keys(kept).length) out[key] = kept;
    }
    askedFrom.value = out;
  } catch { /* none */ }
}
export const loadSitePerms = (): Promise<void> => permsInLine(async () => {
  const workspace = mini.context?.workspace;
  const v = await mini.kv.get<unknown>(KV.sitePerms, workspace);
  if (mini.context?.workspace !== workspace) return;
  if (v != null) {
    const kept = readPerms(v);
    if (kept) showPerms(kept);
    return;
  }
  const legacy = await mini.kv.get<unknown>("browser.sitePerms", workspace);
  if (!legacy || typeof legacy !== "object" || Array.isArray(legacy)) return;
  const migrated: SitePerms = {};
  for (const [origin, answers] of Object.entries(legacy)) {
    try { if (new URL(origin).origin !== origin) continue; } catch { continue; }
    if (!answers || typeof answers !== "object" || Array.isArray(answers)) continue;
    // Legacy entries have no profile provenance; grants must be requested again.
    const denies: SitePerms[string] = Object.fromEntries(Object.entries(answers).filter(([, answer]) => answer === "deny") as [string, "deny"][]);
    if (Object.keys(denies).length) migrated[origin] = denies;
  }
  showPerms(migrated);
  await mini.kv.set(KV.sitePerms, migrated, workspace);
}).catch(() => { /* none */ });

// ---------------------------------------------------------------- quiet toasts (inside the Browser; over a native page, the shell's)

export interface QuietToast { id: number; text: string; action?: { label: string; run(): void } }
export const toasts = signal<QuietToast[]>([]);
let toastN = 0;
export function quietToast(text: string, action?: QuietToast["action"], ms = 4200) {
  const id = ++toastN;
  if (overPage()) { sayOverPage(text, action); return id; }
  toasts.value = [...toasts.value.slice(-2), { id, text, action }];
  setTimeout(() => dismissToast(id), ms);
  return id;
}
export const dismissToast = (id: number) => { toasts.value = toasts.value.filter((t) => t.id !== id); };

// ---------------------------------------------------------------- what the agent is doing (the control bar's words)

export interface AgentStep { text: string; at: number; error?: string }
export const agentSteps = signal<Record<string, AgentStep>>({});
export const setAgentStep = (tabId: string, text: string) => { agentSteps.value = { ...agentSteps.value, [tabId]: { text, at: Date.now() } }; };
export const failAgentStep = (tabId: string, error: string) => {
  const cur = agentSteps.value[tabId];
  agentSteps.value = { ...agentSteps.value, [tabId]: { text: cur?.text ?? "", at: Date.now(), error } };
};
export const clearAgentStep = (tabId: string) => { if (tabId in agentSteps.value) { const { [tabId]: _g, ...rest } = agentSteps.value; agentSteps.value = rest; } };
