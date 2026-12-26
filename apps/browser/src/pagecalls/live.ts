// "Calls this page makes" (Labs, the Browser's own switch `labsPageCalls`, off by default): the live half. While the panel is open
// and the Browser is on screen, the engine is asked every moment for what it has noted since the last answer; core/calls.ts says
// what that comes to. Everything is in memory and goes with the panel: nothing is stored, sent or given to a model or an agent.
import { computed, effect, signal } from "@preact/signals";
import { byItself, byTime, callFrom, CALLS_MAX, curlOf, digest, reportText, sameKey, type Call, type Digest } from "./core/calls";
import { cover } from "./core/cover";
import { ownerOf } from "../core/xrayOwners";
import { TRACKER_PURPOSES } from "../core/xrayTrackers";
import { registrableDomain } from "../core/prompts";
import { isWebUrl } from "../core/url";
import { reportsUnsupported } from "../core/automation";
import type { Tab } from "../core/types";
import { automationOf, engineById } from "../engines/registry";
import { shortName } from "../engines/model";
import { panel } from "../pagecheck/checks";
import { invokeWaiting } from "../markup/files";
import { mini } from "../mini";
import { engineOfTab, evalIn, pages, visible, webviewIdOf } from "../pages";
import { activeTab, settings } from "../state";
import { copyAndToast } from "../tabActions";
import { wv } from "../webview";

export const pageCallsOn = computed(() => settings.value.labsPageCalls === true);
export const callsTuning = { pollMs: 700, watchMs: 350, limit: 500, settleMs: 1500 };

/** The panel is open; `back` leads to where the person came from (a page check's result). */
export const shown = signal<{ back?: () => void } | null>(null);
export interface Look {
  tabId: string; wvId: string; calls: readonly Call[];
  /** When the page now in the tab was opened, in its own computer's clock. Unknown: the engine's whole memory of the tab is shown. */
  openedAt?: number;
  state: "reading" | "ready" | "unavailable";
  /** The engine's list says how each call went. */
  complete: boolean;
}
export const look = signal<Look | null>(null);
/** "Watch what this does": from one press to the next. `to` is set once the person said it is done. */
export interface Watch { tabId: string; from: number; to?: number; /** Calls that came and went at an even pace before, so nobody's press caused them. */ alone: ReadonlySet<string> }
export const watch = signal<Watch | null>(null);
/** Tests is not in this Mini: the panel offers to get it. */
export const noTests = signal(false);

/** Why the calls of this tab can't be listed, in a sentence, or null. */
export function whyNoCalls(tab: Pick<Tab, "id" | "url"> | null | undefined): string | null {
  if (!tab || !isWebUrl(tab.url)) return "Open a web page to see its calls.";
  if (reportsUnsupported(automationOf(engineOfTab(tab.id)), "network")) return "This browser engine can't list a page's calls. Choose Chromium under How Mini browses.";
  if (!webviewIdOf(tab.id)) return pages.peek()[tab.id]?.loading ? null : "Mini has to be able to see into the page. Use the Mini desktop app, or choose Chromium under How Mini browses.";
  return null;
}

export const openCalls = (back?: () => void): void => { shown.value = back ? { back } : {}; };
export function closeCalls(): void { shown.value = null; watch.value = null; noTests.value = false; }

/** A site Mini knows as ads or analytics, unless it is the page's own or run by the same company. */
export function trackerFor(pageHost: string): (host: string) => boolean {
  const bare = (h: string) => registrableDomain(h.replace(/:\d+$/, ""));
  const page = bare(pageHost), owner = ownerOf(page)?.company;
  return (host) => { const site = bare(host), o = ownerOf(site); return !!o && site !== page && o.company !== owner && TRACKER_PURPOSES.includes(o.purpose); };
}
/** WebKit's own engine notes when a call ended; the others when it was sent. */
export const endStamped = (engineId: string | undefined): boolean => { const e = engineById(engineId); return !!e?.builtIn && e.family === "webkit"; };

// ------------------------------------------------------------------ reading

const PAGE_CLOCK = "[performance.timeOrigin, Date.now()]";
const DAY = 86_400_000;
/** When the page was opened and what time it is there. A page can answer anything, so only a sensible answer counts. */
async function pageClock(tabId: string): Promise<{ opened: number; now: number } | null> {
  const r = await evalIn<unknown>(tabId, PAGE_CLOCK).catch(() => null);
  if (!Array.isArray(r) || typeof r[0] !== "number" || typeof r[1] !== "number") return null;
  const [opened, now] = r as [number, number];
  return Math.abs(now - Date.now()) < 2 * DAY && opened > 0 && opened <= now + 1000 ? { opened, now } : null;
}

let next: number | undefined, busy = false, timer: ReturnType<typeof setTimeout> | undefined, run = 0, offEvents = () => {};
const patch = (mine: number, p: Partial<Look>) => { const l = look.peek(); if (l && mine === run) look.value = { ...l, ...p }; };

async function findOpened(mine: number): Promise<void> {
  const l = look.peek();
  const at = l && (await pageClock(l.tabId));
  // A little before: the first request of a page is noted a moment before the page's own clock starts, on some engines.
  if (at) patch(mine, { openedAt: at.opened - 60 });
}
async function read(mine: number): Promise<void> {
  const l = look.peek();
  if (!l || busy) return;
  busy = true;
  try {
    for (let i = 0; i < 4; i++) {
      const r = await wv.network(l.wvId, { ...(next === undefined ? {} : { since: next }), limit: callsTuning.limit });
      if (mine !== run) return;
      const got = Array.isArray(r?.entries) ? r.entries : [], end = endStamped(engineOfTab(l.tabId));
      next = typeof r?.next === "number" ? r.next : next;
      const now = look.peek();
      if (!now) return;
      const seen = new Set(now.calls.map((c) => c.seq)), more = got.map((e) => callFrom(e, end)).filter((c): c is Call => !!c && !seen.has(c.seq));
      if (more.length || now.state !== "ready" || now.complete !== (r?.complete !== false)) {
        look.value = { ...now, state: "ready", complete: r?.complete !== false, calls: more.length ? keepThese([...now.calls, ...more].sort(byTime), now) : now.calls };
      }
      if (got.length < callsTuning.limit) break;
    }
  } catch { if (mine === run && look.peek()?.state === "reading") patch(mine, { state: "unavailable" }); } finally { busy = false; }
}
/** Pages the person has left go, except while they watch what one press does: that may lead to another page. */
function keepThese(calls: Call[], l: Look): Call[] {
  const from = Math.min(l.openedAt ?? 0, watch.peek()?.tabId === l.tabId ? watch.peek()?.from ?? 0 : Number.POSITIVE_INFINITY);
  return calls.filter((c) => c.at >= from).slice(-CALLS_MAX);
}

function stopReading(): void { run++; offEvents(); offEvents = () => {}; clearTimeout(timer); timer = undefined; next = undefined; busy = false; }
function startReading(tabId: string, wvId: string): void {
  stopReading();
  const mine = run;
  look.value = { tabId, wvId, calls: [], state: "reading", complete: true };
  void findOpened(mine);
  offEvents = wv.onEvent((e) => { if (e.id === wvId && (e.event === "navigated" || e.event === "loaded")) void findOpened(mine); });
  const go = async () => { await read(mine); if (mine === run) timer = setTimeout(() => void go(), watch.peek() && watch.peek()?.to === undefined ? callsTuning.watchMs : callsTuning.pollMs); };
  void go();
}

const docSeen = signal(typeof document === "undefined" || document.visibilityState !== "hidden");
if (typeof document !== "undefined") document.addEventListener("visibilitychange", () => { docSeen.value = document.visibilityState !== "hidden"; });
/** The page to read now, or nothing: the panel is closed or behind another, the Browser is out of sight, or there is no page to ask. */
const wanted = computed(() => {
  const tab = activeTab.value, wvId = tab ? pages.value[tab.id]?.wvId : undefined;
  if (!pageCallsOn.value || !shown.value || panel.value || !visible.value || !docSeen.value || !tab || !wvId || whyNoCalls(tab)) return "";
  return `${tab.id}\n${wvId}`;
});
effect(() => {
  const [tabId, wvId] = wanted.value.split("\n");
  if (tabId && wvId) startReading(tabId, wvId); else stopReading();
});
/** Closed or switched off, nothing of what was read stays. */
effect(() => { if (!shown.value || !pageCallsOn.value) { look.value = null; watch.value = null; if (shown.peek()) shown.value = null; } });

// ------------------------------------------------------------------ what the panel shows

export const pageHost = (): string => { try { return new URL(activeTab.peek()?.url ?? "").host; } catch { return ""; } };
/** The calls since the page opened, or those of the watch. */
export function callsShown(l: Look, w: Watch | null): { calls: Call[]; alone: number } {
  if (w?.tabId !== l.tabId) return { calls: l.calls.filter((c) => c.at >= (l.openedAt ?? 0)), alone: 0 };
  const during = l.calls.filter((c) => c.at >= w.from && c.at <= (w.to ?? Number.POSITIVE_INFINITY));
  const calls = during.filter((c) => !w.alone.has(sameKey(c)));
  return { calls, alone: during.length - calls.length };
}
export const starting = signal(false);
/** Press, do one thing on the page, press again. The page's clock decides, so the engine may run on another computer. */
export async function startWatch(): Promise<void> {
  const l = look.peek();
  if (!l || starting.peek()) return;
  starting.value = true;
  const at = await Promise.race([pageClock(l.tabId), new Promise<null>((r) => setTimeout(() => r(null), 1500))]);
  await read(run);
  starting.value = false;
  if (look.peek()?.tabId !== l.tabId || !shown.peek()) return;
  const from = at?.now ?? Date.now();
  watch.value = { tabId: l.tabId, from, alone: byItself((look.peek()?.calls ?? []).filter((c) => c.at < from)) };
}
/** Just after Done: an engine tells of an answer the page never read a second late, so "no calls" is not said yet. */
export const settling = signal(false);
export async function endWatch(): Promise<void> {
  const w = watch.peek();
  if (!w || w.to !== undefined) return;
  // What is still on its way is listed when it ends: it was sent before now.
  const at = await Promise.race([pageClock(w.tabId), new Promise<null>((r) => setTimeout(() => r(null), 800))]);
  if (watch.peek() !== w) return;
  settling.value = true;
  watch.value = { ...w, to: Math.max(w.from, at?.now ?? Date.now()) };
  await new Promise((r) => setTimeout(r, callsTuning.settleMs));
  settling.value = false;
}

// ------------------------------------------------------------------ taking a call along

export const TESTS_OPEN = "testing.request.open.v1", TESTS_APP = "dev.mini.testing";
export const NOT_KNOWN = "Mini knows how and where this was sent, not its headers, sign-in or body.";
/** Fill in a new request in Tests. Keys in the address go as named blanks, so none is handed on. */
export async function openInTests(c: Call): Promise<void> {
  noTests.value = false;
  try { await invokeWaiting(TESTS_OPEN, { text: curlOf(c.method, cover(c.url).blanks) }); } catch (e) {
    const { code, message = "" } = (e ?? {}) as { code?: string; message?: string };
    if (code === "not_found" && /installed app|no action/i.test(message)) { noTests.value = true; return; }
    mini.ui.toastError(code === "request_denied" ? "You said no to it." : code === "denied_by_rule" ? "One of your rules blocks this. You can change it in Settings, under Trust." : "Tests couldn't be opened. Check that it is on and up to date.");
    return;
  }
  mini.ui.toast("Add the headers, sign-in and body before you send it.");
}
/** Tests among the apps to get. Its settings page (`appId`) is only for an app that is here. */
export const getTests = (): void => { mini.ui.openView({ app: "core", view: "library", params: { tab: "apps", show: TESTS_APP } }); };
const care = (c: Call): string => (cover(c.url).hid ? " It holds a key, so take care where you paste it." : "");
export const copyAddress = (c: Call): Promise<boolean> => copyAndToast(c.url, `Address copied.${care(c)}`, "Couldn't copy the address");
export const copyCurl = (c: Call): Promise<boolean> => copyAndToast(curlOf(c.method, c.url), `Copied without headers, sign-in or body.${care(c)}`, "Couldn't copy the command");

const clock = (at: number): string => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
/** The failed and slow calls as text. Keys in addresses are covered. */
export function copyReport(d: Digest, line: string): Promise<boolean> {
  const t = activeTab.peek();
  const text = reportText(d, line, {
    page: cover(t?.url ?? "").url, when: new Date().toLocaleString([], { dateStyle: "long", timeStyle: "short" }), engine: shortName(engineById(t ? engineOfTab(t.id) : undefined)),
    pageHost: pageHost(), told: d.told, pathOf: (c) => cover(c.url).path, clock,
  });
  return copyAndToast(text, "Copied for a bug report", "Couldn't copy it");
}
export const digestFor = (calls: readonly Call[]): Digest => digest(calls, trackerFor(pageHost()));
export { clock as clockSaid };
