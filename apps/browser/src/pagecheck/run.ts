// Running a page check: the live half. The order of things is core/replay.ts; this gives it a page to work on: a tab of its own
// (or the one in front), the engine's own presses and keys where it has them, the page's questions, the person for what only
// they may do, and one picture of the place that failed.
import { signal } from "@preact/signals";
import { runSteps, type Driver, type Outcome, type PersonAsk, type Repair } from "./core/replay";
import { clean, safeLine } from "./core/redact";
import { isCallsRule } from "./core/steps";
import { PICTURE_CHARS, PICTURE_SIDE, valuesFor, type PageCheck, type Picture } from "./core/store";
import type { Box, Facts, LookReply, NearName } from "./core/wire";
import { askPage } from "./page/script";
import { change, checkById, keepRun, pageChecksOn, panel, runs, runView } from "./checks";
import { recording, whyNot } from "./record";
import { blockFor } from "../orgPolicy";
import { prompts, settlePrompt } from "../live";
import { ensurePage, evalIn, navigate, pages, webviewIdOf } from "../pages";
import { hostOf } from "../core/url";
import { activeTab, dispatch, settings, tabs } from "../state";
import { activate, closeTab, openTab } from "../tabActions";
import { warnedTabs } from "../linkWarn";
import { heldTabs } from "../profileState";
import { wv } from "../webview";

export const runTuning = { openMs: 25_000, personMs: 180_000, limitMs: 10_000, callsMs: 1_300 };

/** What the run waits on the person for, and the way to answer. */
export interface Asking { ask: PersonAsk; answer(r: "go" | "stop"): void; since: number }
export const asking = signal<Asking | null>(null);
/** Better ways to find an element, found in the last run of a check, offered until taken, put away or run again. */
export const offers = signal<Readonly<Record<string, readonly Repair[]>>>({});

/** What a run's calls came to (pagecalls/), loaded only for a run that asks. */
const pageCalls = () => import("../pagecalls/forChecks");

let stopping = false, active = false;
export const isRunning = (): boolean => active;
/** Stop the run now. What it did on the page stays as it is. */
export function stopRun(): void { stopping = true; queue = []; asking.peek()?.answer("stop"); }

const finite = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && Math.abs(v) < 1e6 ? v : 0);
const cleanBox = (b: unknown): Box => { const o = (b ?? {}) as Partial<Box>; return { x: finite(o.x), y: finite(o.y), w: Math.max(0, finite(o.w)), h: Math.max(0, finite(o.h)) }; };
/** What the page said about an element, checked: a page can answer anything. */
function cleanFacts(raw: unknown): Facts | null {
  const f = raw as Partial<Facts> | null;
  if (!f || typeof f !== "object" || typeof f.key !== "number") return null;
  return { key: f.key, name: clean(f.name, 100), role: clean(f.role, 40), tag: clean(f.tag, 40), box: cleanBox(f.box), off: f.off === true, readonly: f.readonly === true };
}
function cleanLook(raw: unknown): LookReply {
  const r = (raw ?? {}) as Partial<LookReply>;
  return { ready: r.ready === true, quiet: finite(r.quiet), person: r.person === true, hits: (Array.isArray(r.hits) ? r.hits : []).slice(0, 12).map((h) => ({ all: finite(h?.all), seen: finite(h?.seen), at: cleanFacts(h?.at) })) };
}

const unsupported = (e: unknown): boolean => /unsupported|bad_args|not_found/.test(`${(e as { code?: string })?.code} ${(e as { detail?: { code?: string } })?.detail?.code}`);

/** A page for one run. `tabId` is the tab it works in; without one the first address opens a tab of its own. */
function pageDriver(tabId: string | undefined, profile: string | undefined, onTab: (id: string) => void, callsFrom?: number): Driver & { tab(): string | undefined; shot(): Picture | null } {
  let tab = tabId, shot: Picture | null = null;
  const ask = async <T>(op: Parameters<typeof askPage>[1], args?: unknown) => { if (!tab) throw new Error("No page is open yet."); const t = tab; return askPage<T>((s) => evalIn(t, s), op, args); };
  const view = () => { const id = tab ? webviewIdOf(tab) : undefined; if (!id) throw new Error("The page is not open."); return id; };
  /** The next moment's input is the run's own, so the page side does not take it for the person's. */
  const own = async (fn: () => Promise<unknown>) => { await ask("ours", { ms: 2500 }).catch(() => {}); await fn(); await ask("ours", { ms: 60 }).catch(() => {}); };
  const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
  const d: Driver & { tab(): string | undefined; shot(): Picture | null } = {
    tab: () => tab, shot: () => shot,
    now: () => performance.now(), sleep, stopped: () => stopping || !pageChecksOn.peek() || (!!tab && !tabs.peek().tabs.some((t) => t.id === tab)),
    async open(url) {
      const host = hostOf(url);
      if (blockFor(url)) throw new Error(`your organisation does not allow ${host}`);
      const before = tab ? await ask<unknown>("hello").then((r) => r.doc, () => "") : "";
      const from = Date.now();
      if (!tab) {
        tab = await openTab(url, { profile: profile ?? null });
        onTab(tab);
        const t = tabs.peek().tabs.find((x) => x.id === tab);
        // A Browser that is not on screen opens no page by itself.
        if (t && !webviewIdOf(tab)) await ensurePage(t).catch(() => {});
      } else await navigate(tab, url);
      for (;;) {
        await sleep(120);
        if (d.stopped()) return;
        const p = pages.peek()[tab];
        if (p?.failed) throw new Error(`${host} did not open`);
        if (warnedTabs.peek()[tab]) throw new Error(`Mini stopped at a warning about ${host}`);
        if (heldTabs.peek()[tab]) throw new Error("the project this check was recorded in is not here");
        if (p?.askEngine) throw new Error("the Browser asks how to open this page first");
        const r = p?.wvId ? await ask<{ ready?: boolean }>("hello").catch(() => null) : null;
        if (r && /^https?:/.test(r.url) && r.out?.ready && (r.doc !== before || Date.now() - from > 1500)) return;
        if (Date.now() - from > runTuning.openMs) {
          const no = whyNot(tabs.peek().tabs.find((x) => x.id === tab));
          throw new Error(no ? no.replace(/\.$/, "") : `${host} took too long to open`);
        }
      }
    },
    where: async () => { const r = await ask("hello"); return { url: r.url, doc: r.doc, loading: !!(tab && pages.peek()[tab]?.loading) }; },
    look: async (t) => cleanLook((await ask("look", { locators: t.locators })).out),
    on: async <T,>(key: number, what: string, args: Record<string, unknown> = {}) => ((await ask<T>("on", { ...args, key, do: what })).out ?? {}) as T,
    async press(at, key, twice) {
      await own(async () => {
        try { await wv.perform(view(), { action: twice ? "dblclick" : "click", point: at }); }
        catch (e) { if (!unsupported(e)) throw e; await d.on(key, "click"); if (twice) await d.on(key, "click"); }
      });
    },
    key: (name) => own(() => wv.perform(view(), { action: "press", key: name })),
    async typeText(text) {
      try { await own(() => wv.perform(view(), { action: "type", text })); return true; } catch { return false; }
    },
    has: async (text) => (await ask<{ found?: boolean }>("has", { text })).out?.found === true,
    near: async (role) => { const r = (await ask<unknown>("near", { role })).out; return (Array.isArray(r) ? r : []).slice(0, 200).map((x): NearName => ({ role: clean(x?.role, 40), name: clean(x?.name, 100) })); },
    mark: async (key, label, bad) => { await ask("mark", { key, label, bad }); },
    calls: async () => (tab ? (await pageCalls()).failedSince(tab, callsFrom, tabs.peek().tabs.find((t) => t.id === tab)?.url ?? "") : null),
    question: () => { const p = prompts.peek().find((x) => x.kind === "dialog" && x.tabId === tab); return p?.kind === "dialog" ? { says: p.message } : null; },
    async answer(yes, text) {
      const p = prompts.peek().find((x) => x.kind === "dialog" && x.tabId === tab);
      if (p?.kind !== "dialog") return;
      settlePrompt(p.requestId, yes ? "accepted" : "dismissed");
      await wv.answerDialog(p.wvId, p.requestId, yes, yes && p.dialog === "prompt" ? text ?? p.defaultText : undefined);
    },
    person: (a) => new Promise((resolve) => {
      if (stopping) { resolve("stop"); return; }
      if (tab && activeTab.peek()?.id !== tab) void activate(tab);
      let looks: ReturnType<typeof setInterval> | undefined;
      const over = (r: "go" | "stop" | "late") => { clearTimeout(late); clearInterval(looks); if (asking.peek() === mine) asking.value = null; if (r === "go") void ask("ours", { ms: 400 }).then(() => resolve(r), () => resolve(r)); else resolve(r); };
      const late = setTimeout(() => over("late"), runTuning.personMs);
      const mine: Asking = { ask: a, answer: over, since: Date.now() };
      asking.value = mine;
      // A question of the page's own is answered in its own dialog: the run goes on when it is gone.
      looks = setInterval(() => { if (d.stopped()) over("stop"); else if (a.why === "question" && !d.question()) over("go"); }, 200);
    }),
    async picture() {
      // Twice at most: a page that moves while it is photographed gets one more chance, then no picture.
      for (let i = 0; tab && !shot && i < 2; i++) shot = await takePicture(view(), async () => (await ask<unknown>("masks")).out).catch(() => null);
    },
  };
  return d;
}

interface Mask { w: number; h: number; boxes: Box[] }
/** What the page says must be covered, checked. Null when it can't be relied on. */
export function maskFrom(raw: unknown): Mask | null {
  const m = raw as { w?: unknown; h?: unknown; boxes?: unknown } | null, w = finite(m?.w), h = finite(m?.h);
  return m && Array.isArray(m.boxes) && m.boxes.length <= 500 && w >= 1 && h >= 1 ? { w, h, boxes: m.boxes.map(cleanBox) } : null;
}
export const sameMask = (a: Mask, b: Mask | null): boolean => !!b && JSON.stringify(a) === JSON.stringify(b);

/**
 * The page as it is, small enough to keep, with every private field and every part from another site covered. When the page can't
 * say where those are, no picture is kept.
 */
/** The picture read into `img`, or false when it cannot be or takes longer than any picture does. */
export const loadedPicture = (img: HTMLImageElement, src: string, limitMs = 5_000): Promise<boolean> => new Promise((done) => {
  const end = (ok: boolean) => { clearTimeout(timer); img.onload = img.onerror = null; done(ok); };
  const timer = setTimeout(() => end(false), limitMs);
  img.onload = () => end(true);
  img.onerror = () => end(false);
  img.src = src;
});

async function takePicture(wvId: string, masksOf: () => Promise<unknown>): Promise<Picture | null> {
  const m = maskFrom(await masksOf());
  if (!m) return null;
  const got = await wv.capture(wvId, { format: "jpeg", quality: 85 });
  const src = got.dataUrl ?? (got.data ? `data:${got.mime ?? "image/jpeg"};base64,${got.data}` : got.png ? `data:image/png;base64,${got.png}` : "");
  // The page may have scrolled, moved or filled a field while the picture was taken: covers that no longer fit cover nothing.
  if (!src || !sameMask(m, maskFrom(await masksOf()))) return null;
  const img = new Image();
  // Not `img.decode()`: it never settles while the Browser is out of sight, and a check started from another app would hang on it.
  if (!(await loadedPicture(img, src))) return null;
  const k = Math.min(1, PICTURE_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
  const cv = document.createElement("canvas");
  cv.width = Math.max(1, Math.round(img.naturalWidth * k)); cv.height = Math.max(1, Math.round(img.naturalHeight * k));
  const g = cv.getContext("2d");
  if (!g) return null;
  g.drawImage(img, 0, 0, cv.width, cv.height);
  g.fillStyle = "black";
  const sx = cv.width / m.w, sy = cv.height / m.h;
  for (const b of m.boxes) g.fillRect(b.x * sx - 1, b.y * sy - 1, b.w * sx + 2, b.h * sy + 2);
  for (const q of [0.82, 0.6, 0.4]) {
    const data = cv.toDataURL("image/jpeg", q).replace(/^data:image\/jpeg;base64,/, "");
    if (data && data.length <= PICTURE_CHARS) return { at: Date.now(), mime: "image/jpeg", data, w: cv.width, h: cv.height };
  }
  return null;
}

/** The errors the page wrote to its console since `since`, or null when this engine can't say. */
async function errorsSince(wvId: string | undefined, since: number | undefined): Promise<string[] | null> {
  if (!wvId) return null;
  try { return (await wv.consoleLog(wvId, { levels: ["error"], limit: 20, ...(since === undefined ? {} : { since }) })).entries.map((e) => safeLine(`${e.text}${e.source && !e.text.includes(e.source) ? ` (${e.source})` : ""}`)); } catch { return null; }
}

export interface RunAsk { values?: unknown; /** Run in the tab in front instead of a tab of its own. */ here?: boolean }

/** Run one check to its end and keep how it went. Rejects with a sentence when it could not start. */
export async function runCheck(id: string, how: RunAsk = {}): Promise<{ outcome: Outcome; hasPicture: boolean }> {
  if (!pageChecksOn.peek()) throw new Error("Turn on Page checks in Labs first.");
  if (active) throw new Error("Another page check is running.");
  if (recording.peek()) throw new Error("A page check is being recorded. Stop that first.");
  const c = checkById(id);
  if (!c) throw new Error("That page check is no longer here.");
  const front = how.here ? activeTab.peek() : undefined;
  if (how.here) { const no = whyNot(front); if (no) throw new Error(no); }
  else if (c.steps.find((s) => s.do !== "blind")?.do !== "open") throw new Error("This check has no page to open first. Open the page and run it in this tab.");
  active = true; stopping = false;
  const back = activeTab.peek()?.id;
  offers.value = { ...offers.peek(), [id]: [] };
  runView.value = { checkId: id, name: c.name, steps: [], queue: queue.length, ...(front ? { tabId: front.id } : {}) };
  panel.value = { view: "run" };
  const show = (patch: Partial<NonNullable<typeof runView.value>>) => { const v = runView.peek(); if (v?.checkId === id) runView.value = { ...v, ...patch }; };
  try {
    const since = front ? await wv.consoleLog(webviewIdOf(front.id) ?? "", { limit: 1 }).then((r) => r.next, () => undefined) : undefined;
    const callsFrom = front && (settings.peek().labsPageCalls || c.steps.some(isCallsRule)) ? await (await pageCalls()).callsMark(front.id) : undefined;
    const d = pageDriver(front?.id, c.profile, (tabId) => show({ tabId }), callsFrom);
    const outcome = await runSteps(c.steps, valuesFor(c, how.values), d, { limitMs: runTuning.limitMs, onChange: (steps) => show({ steps }) });
    const tab = d.tab(), shot = d.shot();
    const there = tab ? await askPage<{ w?: number }>((s) => evalIn(tab, s), "hello").catch(() => null) : null;
    const errors = await errorsSince(tab ? webviewIdOf(tab) : undefined, since);
    if (tab) void askPage((s) => evalIn(tab, s), "done").catch(() => {});
    offers.value = { ...offers.peek(), [id]: outcome.repairs };
    // An engine tells of an answer the page never read a second after it came, so a call of the last step needs a moment.
    if (settings.peek().labsPageCalls && !outcome.stopped && !c.steps.some(isCallsRule)) await d.sleep(runTuning.callsMs);
    const went = settings.peek().labsPageCalls ? await d.calls?.().catch(() => null) : null;
    await keepRun(id, outcome, { errors, url: there?.url, width: there?.out?.w, shot: outcome.ok ? null : shot });
    if (went) { const { runCalls } = await pageCalls(); runCalls.value = { ...runCalls.peek(), [id]: { at: runs.peek()[id]?.last?.at ?? 0, failed: went.failed, ...(tab ? { tabId: tab } : {}) } }; }
    show({ steps: outcome.steps, done: outcome });
    // A tab opened for a check that passed has done its work. One that failed stays, so the person can look.
    if (outcome.ok && tab && !how.here) { await closeTab(tab).catch(() => false); if (back && tabs.peek().tabs.some((t) => t.id === back)) await dispatch({ type: "activate", id: back, now: Date.now() }); }
    return { outcome, hasPicture: !outcome.ok && !!shot };
  } finally {
    active = false;
    asking.value = null;
    const v = runView.peek();
    if (v?.checkId === id && !v.done) runView.value = null;
    // However it was started, a finished run is shown as its result, with a way to close it.
    if (panel.peek()?.view === "run" && !queue.length) panel.value = { view: "check", id };
  }
}

let queue: string[] = [];
/** Run several, one after another. A check that fails does not stop the next; Stop ends them all. */
export async function runAll(ids: readonly string[]): Promise<{ passed: number; failed: string[]; stopped: boolean }> {
  if (active) throw new Error("Another page check is running.");
  if (recording.peek()) throw new Error("A page check is being recorded. Stop that first.");
  queue = [...ids];
  const failed: string[] = [];
  let passed = 0;
  for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
    const c = checkById(id);
    if (!c) continue; // deleted since
    try { const { outcome } = await runCheck(id); if (outcome.stopped) return { passed, failed, stopped: true }; if (outcome.ok) passed++; else failed.push(c.name); }
    catch (e) { if (active) { queue = []; throw e; } failed.push(c.name); }
  }
  return { passed, failed, stopped: stopping };
}

/** Take over one offered way to find an element. The check is changed only here, on the person's press. */
export async function takeRepair(id: string, r: Repair): Promise<boolean> {
  const c: PageCheck | undefined = checkById(id);
  if (!c) return false;
  const steps = c.steps.map((s) => (s.id !== r.stepId ? s : "target" in s ? { ...s, target: r.target } : s.do === "check" && "target" in s.must ? { ...s, must: { ...s.must, target: r.target } } : s));
  if (!(await change({ ...c, steps }))) return false;
  putAway(id, r);
  return true;
}
export const putAway = (id: string, r: Repair): void => { offers.value = { ...offers.peek(), [id]: (offers.peek()[id] ?? []).filter((x) => x !== r) }; };
