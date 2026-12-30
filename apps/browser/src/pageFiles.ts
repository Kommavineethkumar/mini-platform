// "Save files from this page": the live half (the page scripts are core/pageFilesScript.ts, the rules core/pageFiles.ts, the queue
// core/fileBatch.ts, the panel ui/PageFilesDialog.tsx and the line under the page ui/SavingFiles.tsx).
//
// How a file is saved: a page of its own, unseen and in the tab's own store, opens the file's address, so the person's sign-in on that
// site applies as if they had followed the link. A file the site sends as a download lands in Downloads by itself; one the engine would
// rather show (a PDF, a picture) is then asked for as a download from there, which only works from the file's own site. The tab's page
// never moves. A private tab's sign-ins live in that tab alone, so its files are asked for from the page itself, inside a hidden frame.
// The host saves into Downloads under a name nothing there has yet and never asks where, so many files mean no questions.
//
// What was read lives in memory: the list in the open panel, the files being saved until their line is closed. Nothing is logged.
import { effect, signal } from "@preact/signals";
import type { Download } from "./core/downloads";
import { againItems, countOf, runBatch, type BatchItem, type FailWhy, type Landed, type Started } from "./core/fileBatch";
import { FILE_LIMITS, extOf, isProgram, readFacts, readFiles, type FileFact, type PageFile, type PageFiles } from "./core/pageFiles";
import { askFactsScript, pageFilesScript, stopFactsScript, takeFactsScript } from "./core/pageFilesScript";
import type { Tab } from "./core/types";
import { returnsEvalValues, type EngineInfo } from "./engines/model";
import { engineById } from "./engines/registry";
import { capturePageActionSource, isCurrentPageActionSource, type PageActionSource } from "./integrations";
import { batchClaim, cancelDownload, downloads, removeDownload } from "./live";
import { blockFor, downloadVerdict, orgPolicy } from "./orgPolicy";
import { canTakeTables } from "./pageTables";
import { addSidePage, cookiePolicy, dropSidePage, evalIn, mode, pages, projectArg, type PageInfo } from "./pages";
import { tabs } from "./state";
import { wv, type WebviewEvent } from "./webview";

/** The tab whose files the panel shows, or null while it is closed. */
export const filesTab = signal<string | null>(null);

/** Whether the menu offers it: a page that can be read, in an engine that can receive a file, where the organization allows downloads. */
export function canTakeFiles(tab: Pick<Tab, "url" | "agent"> | null | undefined, page: PageInfo | undefined, engine: EngineInfo | undefined): boolean {
  return canTakeTables(tab, page, engine) && mode.value !== "iframe" && returnsEvalValues(engine) &&
    engine?.features?.page?.download !== false && orgPolicy.value.downloads !== "block";
}

export type FilesRead =
  | { state: "ready"; source: PageActionSource; list: PageFiles }
  | { state: "loading" | "failed" | "changed" | "gone" };

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** What `p` answers, or null when it takes longer than `ms` or fails. */
const within = async <T>(p: Promise<T>, ms: number): Promise<T | null> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((r) => { timer = setTimeout(() => r(null), ms); });
  return Promise.race([p.catch(() => null), late]).finally(() => clearTimeout(timer));
};
const bare = (u: string) => u.replace(/#.*$/, "");
const originOf = (u: string): string => { try { return new URL(u).origin; } catch { return ""; } };

/** Read the tab's files. The answer counts only for the very page that was asked. */
export async function readPageFiles(tabId: string): Promise<FilesRead> {
  const source = capturePageActionSource(tabId);
  if (!source) return { state: "gone" };
  if (tabs.peek().tabs.some((t) => t.id === tabId && t.agent)) return { state: "failed" };
  if (source.loading) return { state: "loading" };
  const raw = await within(evalIn<unknown>(tabId, pageFilesScript()), 15_000);
  if (!capturePageActionSource(tabId)) return { state: "gone" };
  if (!isCurrentPageActionSource(source)) return { state: "changed" };
  const list = readFiles(raw);
  if (!list) return { state: "failed" };
  if (bare(list.url) !== bare(source.url)) return { state: "changed" };
  return { state: "ready", source, list };
}

let keys = 0;
const newKey = () => `__f${(++keys).toString(36)}${Math.random().toString(36).slice(2, 10)}`;
const FACTS_MS = 20_000;

/**
 * Ask the page's own site for the type and size of its files, as answers come. Other sites do not answer a page's question, and a
 * picture that is on the page is known to be there. Returns the way to stop asking.
 */
export function askFacts(source: PageActionSource, list: PageFiles, onFacts: (f: FileFact[]) => void): () => void {
  const asks = list.files.filter((f) => f.own && !(f.size && f.bytes)).slice(0, FILE_LIMITS.save).map((f) => ({ id: f.id, url: f.url }));
  const still = () => isCurrentPageActionSource(source) && !tabs.peek().tabs.some(t => t.id === source.tabId && t.agent);
  if (!asks.length || !still()) return () => {};
  const key = newKey();
  let on = true;
  const end = () => { if (!on) return; on = false; if (still()) void evalIn(source.tabId, stopFactsScript(key)).catch(() => {}); };
  void (async () => {
    if (!on || !still()) return;
    await evalIn(source.tabId, askFactsScript(key, asks));
    for (const until = Date.now() + FACTS_MS; on && Date.now() < until;) {
      await wait(350);
      if (!on || !still()) return;
      const raw = await evalIn<unknown>(source.tabId, takeFactsScript(key));
      if (!on || !still()) return;
      const got = readFacts(raw);
      if (!got) return;
      if (got.facts.length) onFacts(got.facts);
      if (got.done) { on = false; return; }
    }
    end();
  })().catch(() => { on = false; });
  return end;
}

// ---------------------------------------------------------------- saving

export interface Saving { id: number; tabId: string; private: boolean; phase: "saving" | "stopping" | "done"; items: BatchItem[] }
/** The files being saved, or how it ended, until the person closes the line. One set at a time in a Browser view. */
export const saving = signal<Saving | null>(null);
export const savingNow = (): boolean => !!saving.value && saving.value.phase !== "done";

/** How long the site gets to begin sending a file, and how long a private page's frame does. */
const BEGIN_MS = 45_000, FRAME_MS = 20_000, ENDED_MS = 1200;
let runs = 0;
let stopRun: AbortController | null = null;
interface Where { tab: Tab; page: Pick<PageInfo, "wvId" | "loadCompletion" | "engine" | "adapter"> }
let from: Where | null = null;

/** Save these files. False when another set is still being saved or the page has gone. */
export function saveFiles(source: PageActionSource, files: readonly PageFile[]): boolean {
  const tab = tabs.peek().tabs.find((t) => t.id === source.tabId), page = pages.peek()[source.tabId];
  if (savingNow() || !files.length || !tab || tab.agent || !page?.wvId || !isCurrentPageActionSource(source)) return false;
  from = { tab: { ...tab }, page: { ...page } };
  start(files.slice(0, FILE_LIMITS.save).map((file) => ({ file, state: "waiting" })));
  return true;
}

/** The files that failed once more, or the ones a Stop left out. */
export function saveAgain(which: "failed" | "stopped"): void {
  const s = saving.peek();
  if (s?.phase !== "done" || !from) return;
  // As with one file's Try again, a failed row in the Downloads list makes room for the new one.
  for (const i of s.items) if (i.state === which && i.row && downloads.peek().some((d) => d.id === i.row && d.state !== "started" && d.state !== "completed")) removeDownload(i.row);
  start(againItems(s.items, which));
}

export function stopSaving(): void {
  const s = saving.peek();
  if (s?.phase !== "saving") return;
  saving.value = { ...s, phase: "stopping" };
  stopRun?.abort();
  // An engine that can take back a download under way is asked to. The built-in one cannot, so what has started finishes.
  for (const i of s.items) if (i.state === "saving" && i.row && downloads.peek().some((d) => d.id === i.row && d.downloadId)) void cancelDownload(i.row);
}

export function closeSaving(): void {
  if (saving.peek()?.phase !== "done") return;
  saving.value = null; from = null;
}

function start(items: BatchItem[]): void {
  const at = from;
  if (!at) return;
  const id = ++runs, stop = new AbortController();
  stopRun = stop;
  saving.value = { id, tabId: at.tab.id, private: at.tab.private, phase: "saving", items };
  const way = at.tab.private ? inPage(at, stop.signal) : beside(at, stop.signal);
  const show = (next: BatchItem[]) => { if (saving.peek()?.id === id) saving.value = { ...(saving.peek() as Saving), items: next }; };
  void runBatch(items, { start: (f) => way.start(f), changed: show, pause: () => wait(200) }, stop.signal)
    .catch(() => saving.peek()?.items.map((i): BatchItem => (countOf([i]).open ? { ...i, state: "failed", why: "failed" } : i)) ?? [])
    .then((end) => {
      way.end();
      if (stopRun === stop) stopRun = null;
      if (saving.peek()?.id === id) saving.value = { ...(saving.peek() as Saving), phase: "done", items: end };
    });
}

// A private tab that closes takes the names of its files with it.
effect(() => {
  const s = saving.value;
  if (!s?.private || tabs.value.tabs.some((t) => t.id === s.tabId)) return;
  stopRun?.abort();
  saving.value = null; from = null;
});

interface Way { start(f: PageFile): Promise<Started>; end(): void }

const nameOnDisk = (d: Download): string => d.path?.split(/[\\/]/).pop() || d.name;

/** The next download that is this file: the engine says that one started, and from which address, but not who asked. */
function expect(file: PageFile, wvId: string, signal: AbortSignal): { row: Promise<Download | null>; also(address: string): void; asked(): void; off(): void } {
  const wants = new Set([file.url]);
  let done: (d: Download | null) => void = () => {};
  const row = new Promise<Download | null>((r) => { done = r; });
  const take = (d: Download): boolean => {
    // The built-in engine on Linux names the page of this store that loaded last, not always the one that asked, so the address counts too.
    if (!wants.has(d.url) && d.wvId !== wvId && d.name !== file.name) return false;
    off();
    // The row is on the list only after this answers.
    queueMicrotask(() => done(downloads.peek().find((x) => x.id === d.id) ?? null));
    return true;
  };
  const give = () => { off(); done(null); };
  function off() { if (batchClaim.take === take) delete batchClaim.take; signal.removeEventListener("abort", give); }
  batchClaim.take = take;
  signal.addEventListener("abort", give);
  if (signal.aborted) give();
  // Once the site has been asked for the file, a Stop cannot take that back: the engine saves it whenever the answer comes.
  return { row, also: (a) => { wants.add(a); }, asked: () => signal.removeEventListener("abort", give), off };
}

/** Follow one download to its end. */
function begun(d: Download, file: PageFile): Started {
  const clash = !!d.path && downloads.peek().some((x) => x.id !== d.id && x.state === "started" && x.path === d.path);
  const name = nameOnDisk(d);
  // The page called it a document and the site sends a program: it is taken back where the engine can.
  if (isProgram(name) && !isProgram(file.name) && d.downloadId) void cancelDownload(d.id);
  let off = () => {};
  const landed = new Promise<Landed>((r) => {
    off = downloads.subscribe((all) => {
      const now = all.find((x) => x.id === d.id);
      if (now?.state === "started") return;
      if (now?.state === "completed" && !now.blocked) r({ ok: true, name: nameOnDisk(now) });
      else r({ ok: false, why: !now || now.state === "cancelled" ? "stopped" : now.blocked ? "blocked" : clash ? "clash" : "failed" });
    });
  });
  void landed.then(() => off());
  return { ok: true, row: d.id, name, landed };
}

const lit = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
const pressIn = (doc: string, url: string, name: string) =>
  `var a=${doc}.createElement('a');a.href=${lit(url)};a.setAttribute('download',${lit(name)});a.style.display='none';(${doc}.body||${doc}.documentElement).appendChild(a);a.click();a.remove();`;

/** Files of an ordinary tab: from a page of their own, in the tab's store and engine. */
function beside(at: Where, signal: AbortSignal): Way {
  // Chromium lets a page start one download on its own and holds the next ones back until somebody answers it, which nobody can in a
  // page that is not seen. Opening an address anew sets that count back, so there each file is opened.
  const openEach = engineById(at.page.engine ?? "system")?.family === "chromium";
  let page: Promise<string> | undefined, id = "", here = "", refused = 0, loaded = 0;
  const onEvent = (e: WebviewEvent) => {
    if (!id || e.id !== id) return;
    if (e.event === "loaded" || e.event === "loadError") loaded = Date.now();
    // Nobody sees this page, so nobody could answer it.
    if (e.event === "authRequest" && e.requestId) { refused++; void wv.answerAuth(id, e.requestId, { cancel: true }).catch(() => {}); }
    else if (e.event === "dialog" && e.requestId) void wv.answerDialog(id, e.requestId, e.kind === "beforeunload").catch(() => {});
    else if (e.event === "permission" && e.requestId) void wv.answerPermission(id, e.requestId, false).catch(() => {});
    else if (e.event === "fileChooser" && e.requestId) void wv.answerFileChooser(id, e.requestId, { cancel: true }).catch(() => {});
    else if ((e.event === "navigated" || e.event === "loading") && e.url && blockFor(e.url, { agent: false })) { refused++; void wv.stop(id).catch(() => {}); }
    else if (e.event === "closed") { dropSidePage(id); id = ""; page = undefined; here = ""; }
  };
  let deaf = () => {};
  const open = () => page ??= (async () => {
    deaf = wv.onEvent(onEvent);
    const made = await wv.create({
      url: "about:blank", bounds: { x: 0, y: 0, w: 1000, h: 700 }, visible: false, private: false, agent: false, ...projectArg(at.tab),
      ...(at.page.engine ? { engine: at.page.engine } : {}), ...(at.page.adapter === "offscreen" ? { scale: 1 } : {}), thirdPartyCookies: cookiePolicy(),
    });
    addSidePage(made.id, at.tab);
    id = made.id;
    // Its own empty document ends loading first, so that this is not taken for the end of the first file's load.
    for (let i = 0; i < 20 && !loaded; i++) await wait(50);
    return id;
  })().catch((e) => { page = undefined; throw e; });

  /** From a page on the file's own site: ask whether it is a file, without opening it. */
  const isFile = async (wvId: string, url: string): Promise<boolean> => {
    const r = await within(wv.eval<unknown>(wvId, `(function(){try{var x=new XMLHttpRequest();x.open('HEAD',${lit(url)},false);x.send();return [x.status,x.getResponseHeader('content-type')||'',x.getResponseHeader('content-disposition')||''];}catch(e){return null;}})()`), 12_000);
    return Array.isArray(r) && typeof r[0] === "number" && r[0] >= 200 && r[0] < 300 && typeof r[1] === "string" && (!/^\s*(?:text\/html|application\/xhtml)/i.test(r[1]) || (typeof r[2] === "string" && /attachment/i.test(r[2])));
  };
  /** Go to an address. `new`: a document of it is there, `ended`: the load ended without one, `slow`: neither in time. */
  const go = async (wvId: string, url: string, ms: number, over: () => boolean): Promise<{ at: "new"; href: string; type: string } | { at: "ended" | "slow" | "over" }> => {
    const mark = newKey();
    // The document that is there now is marked, so the next one can be told from it: a file that comes as a download leaves it in place.
    await within(wv.eval(wvId, `(window[${lit(mark)}]=1,true)`), 3000);
    loaded = 0;
    await wv.navigate(wvId, url);
    for (const until = Date.now() + ms; Date.now() < until;) {
      await wait(250);
      if (over()) return { at: "over" };
      const now = await within(wv.eval<unknown>(wvId, `(window[${lit(mark)}]?null:[location.href,document.contentType||''])`), 5000);
      if (over()) return { at: "over" };
      if (Array.isArray(now) && typeof now[0] === "string" && /^https?:/.test(now[0])) { here = originOf(now[0]); return { at: "new", href: bare(now[0]), type: String(now[1]) }; }
      // A download can be told of a moment after the load that led to it has ended.
      if (loaded && Date.now() - loaded > ENDED_MS) return { at: "ended" };
    }
    return { at: "slow" };
  };

  const startOne = async (file: PageFile): Promise<Started> => {
    if (blockFor(file.url, { agent: false })) return { ok: false, why: "blocked" };
    const wvId = await open(), site = originOf(file.url);
    if (signal.aborted) return { ok: false, why: "answer" };
    let came = expect(file, wvId, signal);
    const askFor = async (url: string): Promise<Started> => {
      if (signal.aborted) return { ok: false, why: "answer" };
      came.also(url);
      came.asked();
      await wv.eval(wvId, `(function(){try{window.stop();}catch(e){}${pressIn("document", url, file.asks ?? "")}return true;})()`);
      const row = await within(came.row, BEGIN_MS);
      return row ? begun(row, file) : { ok: false, why: "answer" };
    };
    try {
      if (!openEach && here === site && ((file.checked && !file.trouble) || await isFile(wvId, file.url))) return await askFor(file.url);
      const was = refused;
      let row: Download | null | undefined;
      void came.row.then((d) => { row = d; });
      const got = await go(wvId, file.url, BEGIN_MS, () => row !== undefined || refused > was);
      if (row) return begun(row, file);
      if (refused > was) return { ok: false, why: "page" };
      if (got.at === "new") {
        // A page where a file should be is most often a sign-in or "not found": nobody wants that saved.
        return /^(?:text\/html|application\/xhtml\+xml)$/.test(got.type) ? { ok: false, why: "page" } : await askFor(got.href);
      }
      if (got.at !== "ended" || signal.aborted) return { ok: false, why: "answer" };
      // The built-in engine on Linux drops a file it cannot show unless the site calls it an attachment. Asked for from a document
      // of its own site it is saved, and every site can answer for this one small text, if only that it has none.
      came.off();
      if (here !== site && (await go(wvId, `${site}/robots.txt`, 15_000, () => signal.aborted)).at !== "new") return { ok: false, why: "answer" };
      if (here !== site) return { ok: false, why: "answer" };
      came = expect(file, wvId, signal);
      return await askFor(file.url);
    } finally { came.off(); }
  };
  return {
    start: startOne,
    end: () => {
      const last = id;
      id = ""; page = undefined; here = "";
      deaf();
      if (last) void wv.close(last).catch(() => {}).then(() => { dropSidePage(last); });
    },
  };
}

/** Files of a private tab: from its own page, in a hidden frame, while it is still the page that was read. */
function inPage(at: Where, signal: AbortSignal): Way {
  const wvId = at.page.wvId ?? "", key = newKey();
  const there = () => { const p = pages.peek()[at.tab.id]; return !!wvId && p?.wvId === wvId && p.loadCompletion === at.page.loadCompletion && !p.failed; };
  const home = originOf(at.tab.url);
  return {
    async start(file) {
      if (!there()) return { ok: false, why: "gone" };
      if (blockFor(file.url, { agent: false })) return { ok: false, why: "blocked" };
      if (file.trouble === "page") return { ok: false, why: "page" };
      const came = expect(file, wvId, signal);
      let deaf = () => {};
      const moved = new Promise<null>((r) => { deaf = pages.subscribe(() => { if (!there()) r(null); }); });
      try {
        if (signal.aborted) return { ok: false, why: "answer" };
        came.asked();
        await wv.eval(wvId, `(function(){var K=${lit(key)},f=document.createElement('iframe');f.style.display='none';f.setAttribute('aria-hidden','true');(window[K]=window[K]||[]).push(f);(document.body||document.documentElement).appendChild(f);var d=f.contentDocument;${pressIn("d", file.url, file.asks ?? "")}return true;})()`);
        const row = await within(Promise.race([came.row, moved]), originOf(file.url) === home ? BEGIN_MS : FRAME_MS);
        if (row) return begun(row, file);
        return { ok: false, why: !there() ? "gone" : originOf(file.url) === home ? "answer" : "shown" };
      } finally { came.off(); deaf(); }
    },
    end: () => { if (there()) void wv.eval(wvId, `(function(){var K=${lit(key)},l=window[K]||[];for(var i=0;i<l.length;i++)l[i].remove();delete window[K];return true;})()`).catch(() => {}); },
  };
}

/** A saved file that is a program although the page named something else, for the line to say so. */
export const oddOnes = (items: readonly BatchItem[]): string[] => items.flatMap((i) => (i.state === "saved" && i.savedAs && isProgram(i.savedAs) && extOf(i.savedAs) !== extOf(i.file.name) ? [i.savedAs] : []));
/** What the organization wants said before files are saved, or "". */
export const policyNote = (): string => downloadVerdict(orgPolicy.value).note ?? "";
export type { FailWhy };
