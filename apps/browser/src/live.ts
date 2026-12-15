// Small bits of live UI state that pages.ts feeds and the views draw: downloads, page prompts, quiet toasts.
import { signal } from "@preact/signals";
import { MAX_DOWNLOADS, applyDownload, canOpenInReader, canRetry, downloadOpenData, retainDownloads, storable, type Download, type DownloadEvent } from "./core/downloads";
import { addPrompt, dropExpired, dropForTab, dropPrompt, forgetOne, remember, remembered, type Prompt, type SitePerms, type Waiting } from "./core/prompts";
import { grantPermit, hasPermit, permitKey, type Permits } from "./core/agentPrompts";
import { noteForAgent } from "./agentNotes";
import { KV } from "./core/types";
import { readAskFrom, type AskFrom } from "./core/askAnchor";
import { mini } from "./mini";
import { wv } from "./webview";
import { blockFor } from "./orgPolicy";

// ---------------------------------------------------------------- downloads

export const downloads = signal<Download[]>([]);
/** Set when something was downloaded since the popover was last opened (draws the dot on the toolbar button). */
export const downloadsUnseen = signal(0);
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let historyRevision = 0;
let dismissalWrite: Promise<boolean> | undefined;
let historyWrite: Promise<boolean> | undefined;

const downloadHistoryScope = () => {
  const { account, org, workspace, project } = mini.context ?? {};
  return { account, org, workspace, project };
};
type CompletedDismissal = { id: string; scope: ReturnType<typeof downloadHistoryScope> };
const currentDownloadHistoryScope = (scope: CompletedDismissal["scope"]) => {
  const live = downloadHistoryScope();
  return live.account === scope.account && live.org === scope.org && live.workspace === scope.workspace && live.project === scope.project;
};

function saveDownloadHistory(mode: "append" | "dismiss" | CompletedDismissal = "append"): Promise<boolean> {
  const snapshot = storable(downloads.value);
  const workspace = mini.context?.workspace;
  const persist = async () => {
    try {
      if (typeof mode === "object") {
        if (!currentDownloadHistoryScope(mode.scope)) return false;
        const storeWorkspace = mode.scope.workspace;
        const saved = readSavedDownloadRows(await (storeWorkspace === undefined
          ? mini.kv.get<unknown>(KV.downloads) : mini.kv.get<unknown>(KV.downloads, storeWorkspace)));
        if (!saved || !currentDownloadHistoryScope(mode.scope) || saved.some(row => row.private)) return false;
        // A single completed-row dismissal cannot replace the part of history this view hasn't loaded.
        const rest = saved.filter(row => row.id !== mode.id);
        const savedIds = new Set(rest.map(row => row.id));
        const extra = snapshot.filter(row => row.id !== mode.id && !savedIds.has(row.id)).slice(0, Math.max(0, MAX_DOWNLOADS - rest.length));
        if (rest.length === saved.length && !extra.length) return true;
        const rows = [...extra, ...rest];
        if (storeWorkspace === undefined) await mini.kv.set(KV.downloads, rows);
        else await mini.kv.set(KV.downloads, rows, storeWorkspace);
        return true;
      }
      let rows = snapshot;
      if (mode === "append") {
        // A transfer can finish before this view has loaded the saved list.
        if (mini.context?.workspace !== workspace) return false;
        const saved = readSavedDownloadRows(await mini.kv.get<unknown>(KV.downloads));
        if (!saved || mini.context?.workspace !== workspace) return false;
        rows = storable([...snapshot, ...missingSavedDownloads(saved, snapshot)]);
      }
      await mini.kv.set(KV.downloads, rows);
      return true;
    } catch { return false; }
  };
  const write = historyWrite ? historyWrite.then(persist) : persist();
  historyWrite = write;
  void write.then(() => { if (historyWrite === write) historyWrite = undefined; });
  return write;
}

function saveDismissedHistory(completedId?: string) {
  historyRevision++;
  const completed = completedId === undefined ? undefined : { id: completedId, scope: downloadHistoryScope() };
  const write = saveDownloadHistory(completed ?? "dismiss");
  dismissalWrite = write;
  void write.then((confirmed) => {
    if (dismissalWrite !== write) return;
    dismissalWrite = undefined;
    if (!confirmed && (!completed || currentDownloadHistoryScope(completed.scope))) {
      quietToast("Browser couldn’t confirm the Downloads list was saved.");
    }
  });
}

const rid = () => `d_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** Told of every change a live download event makes to this view's list (not of the saved list being read back). Downloads land uses it. */
export const downloadChanges = new Set<(before: Download[], after: Download[]) => void>();

export function noteDownload(e: DownloadEvent, ctx: { private?: boolean; tabId?: string; wvId?: string; now?: number; blocked?: boolean; pageUrl?: string }) {
  const before = downloads.value;
  const next = applyDownload(before, e, { now: ctx.now ?? Date.now(), id: rid, private: ctx.private, tabId: ctx.tabId, wvId: ctx.wvId, blocked: ctx.blocked, pageUrl: ctx.pageUrl });
  downloads.value = next;
  for (const fn of downloadChanges) { try { fn(before, next); } catch { /* a listener never breaks the list */ } }
  const previousRows = new Set(before);
  const row = next.find(d => !previousRows.has(d))!;
  // Byte updates are live only. A progress event may also be the first event for a transfer.
  if (e.state === "progress" && row.state === "started" && before.some(d => d.id === row.id && d.private === row.private)) return row;
  downloadsUnseen.value++;
  if (!ctx.private && !saveTimer) saveTimer = setTimeout(() => { saveTimer = null; void saveDownloadHistory(); }, 1500);
  return row;
}
export const clearDownloads = (reviewed?: readonly Download[]) => {
  const current = downloads.value;
  const seen = reviewed === undefined ? undefined : new Set(reviewed);
  let removedSaved = !seen;
  const next = current.filter(d => {
    if (d.state === "started" || (seen && !seen.has(d))) return true;
    if (!d.private) removedSaved = true;
    return false;
  });
  if (seen && next.length === current.length) return;
  downloads.value = next;
  // Clear only applies to the reviewed rows. Clearing session-only entries must not overwrite unloaded history.
  if (removedSaved) saveDismissedHistory();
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
export function failDownloadsFor(wvId: string) {
  if (!downloads.value.some((d) => d.wvId === wvId && d.state === "started")) return;
  const now = Date.now();
  downloads.value = downloads.value.map((d) => d.wvId === wvId && d.state === "started" ? { ...d, state: "failed", endedAt: now } : d);
  void saveDownloadHistory();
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
  if (!item.private) saveDismissedHistory(item.state === "completed" ? item.id : undefined);
};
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
 * Try again for a failed row: send the same address to the page that started it, as a click on a link in that page would. The
 * tab's own address, title and history are not touched. The failed row goes only once the engine has taken the request; the new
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
    // The row may have changed or gone while the engine answered: only the failed row that was retried is removed.
    if (downloads.peek().some(row => row.id === d.id && row.state === "failed" && row.url === current.url)) dismissDownload(d.id);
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
    [d.endedAt, d.receivedBytes, d.totalBytes].every(v => v === undefined || Number.isFinite(v)) &&
    [d.url, d.path, d.downloadId, d.wvId, d.tabId, d.suggestedFilename].every(v => v === undefined || typeof v === "string") &&
    [d.private, d.blocked].every(v => v === undefined || typeof v === "boolean");
}

function readSavedDownloadRows(raw: unknown): SavedDownload[] | undefined {
  if (raw == null) return [];
  return Array.isArray(raw) && raw.every(isSavedDownload) ? raw : undefined;
}

function missingSavedDownloads(saved: readonly SavedDownload[], live: readonly Download[]): Download[] {
  return saved.filter(d => !live.some(row => row.id === d.id || !!d.downloadId && row.downloadId === d.downloadId))
    .map(d => ({ ...d, url: d.url ?? "" }));
}

export async function loadDownloads(): Promise<boolean> {
  const revision = historyRevision;
  const scope = downloadHistoryScope();
  const current = () => revision === historyRevision && currentDownloadHistoryScope(scope);
  try {
    // Reopening while a dismissal is saving must not read the old on-disk list or switch to a different workspace's list.
    if (dismissalWrite) await dismissalWrite;
    if (!current()) return false;
    const saved = readSavedDownloadRows(await (scope.workspace === undefined
      ? mini.kv.get<unknown>(KV.downloads) : mini.kv.get<unknown>(KV.downloads, scope.workspace)));
    if (!current()) return false;
    // An incomplete snapshot is not an empty history. Keep live rows intact and let the UI offer a read-only retry.
    if (!saved) return false;
    if (!saved.length) return true;
    const live = downloads.value;
    downloads.value = retainDownloads([...live, ...missingSavedDownloads(saved, live)]);
    return true;
  } catch { return false; }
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
export const dropTabPrompts = (tabId: string) => { if (prompts.value.some((p) => p.tabId === tabId)) prompts.value = dropForTab(prompts.value, tabId); };
// Personal entries use the origin. Project entries use an unambiguous (profile, origin) pair.
export const permissionSiteKey = (origin: string, profile?: string) => profile ? JSON.stringify([profile, origin]) : origin;
export const rememberedAnswer = (origin: string, permission: string, profile?: string) => remembered(sitePerms.value, permissionSiteKey(origin, profile), permission);
/** `from` (Labs, Ask from where it asked) is where on the page the request asked from; an answer given without one keeps none. */
export function rememberAnswer(origin: string, permission: string, decision: "allow" | "deny", profile?: string, from?: AskFrom) {
  sitePerms.value = remember(sitePerms.value, permissionSiteKey(origin, profile), permission, decision);
  void mini.kv.set(KV.sitePerms, sitePerms.value).catch(() => {});
  setAskedFrom(permissionSiteKey(origin, profile), permission, from);
}
/** Take back one remembered answer; the page is asked again next time. */
export function forgetAnswer(origin: string, permission: string, profile?: string) {
  sitePerms.value = forgetOne(sitePerms.value, permissionSiteKey(origin, profile), permission);
  void mini.kv.set(KV.sitePerms, sitePerms.value).catch(() => {});
  setAskedFrom(permissionSiteKey(origin, profile), permission, undefined);
}
/** Take back every remembered answer for a site (site information's "Forget this site"); each is asked again next time. */
export function forgetSiteAnswers(origin: string, profile?: string) {
  const key = permissionSiteKey(origin, profile);
  if (sitePerms.value[key]) {
    const { [key]: _gone, ...rest } = sitePerms.value;
    sitePerms.value = rest;
    void mini.kv.set(KV.sitePerms, sitePerms.value).catch(() => {});
  }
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
export async function loadSitePerms() {
  try {
    const v = await mini.kv.get<SitePerms>(KV.sitePerms);
    if (v != null) {
      if (typeof v === "object" && !Array.isArray(v)) sitePerms.value = v;
      return;
    }
    const legacy = await mini.kv.get<unknown>("browser.sitePerms");
    if (!legacy || typeof legacy !== "object" || Array.isArray(legacy)) return;
    const migrated: SitePerms = {};
    for (const [origin, answers] of Object.entries(legacy)) {
      try { if (new URL(origin).origin !== origin) continue; } catch { continue; }
      if (!answers || typeof answers !== "object" || Array.isArray(answers)) continue;
      // Legacy entries have no profile provenance; grants must be requested again.
      const denies: SitePerms[string] = Object.fromEntries(Object.entries(answers).filter(([, answer]) => answer === "deny") as [string, "deny"][]);
      if (Object.keys(denies).length) migrated[origin] = denies;
    }
    sitePerms.value = migrated;
    await mini.kv.set(KV.sitePerms, migrated);
  } catch { /* none */ }
}

// ---------------------------------------------------------------- quiet toasts (inside the Browser, not the shell's)

export interface QuietToast { id: number; text: string; action?: { label: string; run(): void } }
export const toasts = signal<QuietToast[]>([]);
let toastN = 0;
export function quietToast(text: string, action?: QuietToast["action"], ms = 4200) {
  const id = ++toastN;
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
