// Recording a page check: the live half. A small script in the page (page/agent.js) notes what the person does; this reads those
// notes on a timer, because the host has no page-to-app channel, and turns them into steps (core/steps.ts). Only while the person
// records, only in the tab they started in, never a private tab or an agent's.
import { effect, signal } from "@preact/signals";
import { addMove, addStep, choicesFor, stepFrom, STEPS_MAX, suggestCheck, type Blank, type Must, type PageEvent, type PointedAt, type Pointed, type Step } from "./core/steps";
import { clean, keepUrl } from "./core/redact";
import { suggestName } from "./core/store";
import type { PageReply } from "./core/wire";
import { askPage } from "./page/script";
import { pageChecksOn, panel, runView } from "./checks";
import { quietToast } from "../live";
import { evalIn, webviewIdOf } from "../pages";
import { activeTab, tabs, uid } from "../state";
import { hostOf, isWebUrl } from "../core/url";
import type { Tab } from "../core/types";
import { wv } from "../webview";

export const recordTuning = { pollMs: 250, pickMs: 120 };
const TIP = "Click the part to check. Up arrow: a wider part. Esc: go back";

export interface Recording {
  tabId: string; steps: Step[]; phase: "on" | "pointing" | "choosing";
  /** The field being typed in now, shown until its value is a step. */
  typing?: string;
  /** Parts that must be gone: noted when they go, or at the end. */
  waiting: { id: string; must: Extract<Must, { is: "gone" }>; /** The site it was on: another one is never asked about it. */ site: string }[];
  pointed?: PointedAt;
  /** The page answered since the bar is there: what the person does now is noted. Until then the bar says "Getting ready". */
  ready?: true;
  /** Plain lines on what was seen and could not be recorded, each once. */
  left: string[];
}
export const recording = signal<Recording | null>(null);
/** The tab a recording was asked for in, until its page has answered. */
export const gettingReady = signal<string | null>(null);
/** Leave it before it began. */
export function stopGettingReady(): void { if (gettingReady.peek()) { session++; gettingReady.value = null; } }
/** A finished recording, until it is saved or thrown away. In memory only. */
export interface Draft { name: string; steps: Step[]; suggestion: Step | null; left: string[]; width?: number; profile?: string; /** Values that got a name while looking through the steps. */ blanks?: Blank[] }
export const draft = signal<Draft | null>(null);

/** Whether this tab can be recorded, or why not, in a sentence. */
export function whyNot(tab: Pick<Tab, "id" | "url" | "private" | "agent"> | null | undefined): string | null {
  if (!tab || !isWebUrl(tab.url)) return "Open the web page to record first.";
  if (tab.private) return "A private tab is never recorded. Open the page in an ordinary tab.";
  if (tab.agent) return "An agent uses this tab. Open the page in a tab of your own.";
  if (!webviewIdOf(tab.id)) return "Page checks need a page Mini can see into. Use the Mini desktop app, or choose Chromium under How Mini browses.";
  return null;
}

const siteOf = (url: unknown): string => { try { return new URL(String(url)).origin; } catch { return ""; } };
/** The name the page gave a note, so the same one is never taken twice. */
const noteId = (ev: PageEvent): string => (typeof ev.n === "string" && ev.n.length <= 40 ? ev.n : "");
let session = 0, stopSession: (() => void) | null = null;
const tabNow = (id: string) => tabs.peek().tabs.find((t) => t.id === id);

interface Drained { events?: unknown; recording?: string | null; typing?: string | null; gone?: unknown; from?: boolean; nav?: string; w?: number }

/** Start recording the tab in front. Rejects with a sentence when that can't be done. */
export async function startRecording(tabId = activeTab.peek()?.id): Promise<void> {
  if (!pageChecksOn.peek()) throw new Error("Turn on Page checks in Labs first.");
  const busyNow = (): string | null => {
    const run = runView.peek();
    return recording.peek() || (gettingReady.peek() && gettingReady.peek() !== tabId) ? "A page check is being recorded already." : run && !run.done ? "A page check is running. Stop it first." : null;
  };
  const held = busyNow();
  if (held) throw new Error(held);
  if (draft.peek()) { panel.value = { view: "draft" }; throw new Error("Save the last recording first, or throw it away."); }
  const tab = tabId ? tabNow(tabId) : undefined;
  const no = whyNot(tab);
  if (no || !tab) throw new Error(no ?? "Open the web page to record first.");
  const start = keepUrl(tab.url);
  if (!start) throw new Error("This page's address can't be kept, so it can't be opened again later.");
  const id = uid("rec"), mine = ++session;
  const ask = <T>(op: Parameters<typeof askPage>[1], args?: unknown) => askPage<T>((s) => evalIn(tab.id, s), op, args);
  // The bar shows at once, so the page has its final height before anything is recorded and the person sees that it began.
  if (panel.peek()) panel.value = null;
  gettingReady.value = tab.id;
  let first: PageReply<{ w?: number }>;
  try { first = await ask<{ w?: number }>("hello"); await ask("record", { id }); } catch (e) { if (mine !== session) return; gettingReady.value = null; throw e; }
  // While the page was asked, another start, a run, the switch or the tab itself may have changed what is right.
  const late = mine !== session ? "" : !pageChecksOn.peek() ? "Page checks were turned off." : busyNow() ?? whyNot(tabNow(tab.id));
  if (mine === session) gettingReady.value = null;
  if (late !== null) { void ask("stop", { id }).catch(() => {}); if (late) throw new Error(late); return; }

  let doc = first.doc, url = first.url, width = first.out?.w, lastAt = Date.now(), n = 0, busy = false;
  const seenDocs = new Set([doc]);
  const sid = () => `s${++n}`;
  if (panel.peek()) panel.value = null;
  recording.value = { tabId: tab.id, steps: [{ id: sid(), do: "open", url: start }], phase: "on", waiting: [], left: [] };
  const set = (patch: Partial<Recording>) => { const r = recording.peek(); if (mine === session && r) recording.value = { ...r, ...patch }; };
  const push = (s: Step, at = Date.now()) => { const r = recording.peek(); if (!r || mine !== session) return; if (r.steps.length >= STEPS_MAX) { leave(`Only the first ${STEPS_MAX} steps are kept.`); return; } set({ steps: addStep(r.steps, s) }); lastAt = at; };
  const leave = (line: string) => { const r = recording.peek(); if (r && !r.left.includes(line)) set({ left: [...r.left, line] }); };
  const move = (to: string, how: { led: boolean; again?: boolean }) => { const r = recording.peek(); if (!r) return; const next = addMove(r.steps, { url: to, at: Date.now(), ...how }, lastAt, sid()); if (next.length > r.steps.length) lastAt = Date.now(); set({ steps: next }); };

  // Notes the app has: the page keeps each until it is told, because an answer can be lost when the page moves on.
  const have = new Set<string>();
  let had: string[] = [];
  async function read(last = false): Promise<void> {
    const r = recording.peek();
    if (!r || mine !== session) return;
    const site = siteOf(url), watch = r.waiting.filter((w) => w.site === site).map((w) => ({ id: w.id, locators: w.must.target.locators }));
    let got = await ask<Drained>("drain", { watch, last, had });
    // A new document: the script is there again, and with it what the page before noted as it was left. That is asked for at the
    // end too, else a press that left the page a moment before Stop would be lost, and wait in the site's storage.
    if (!got.out?.recording) { await ask("record", { id }); got = await ask<Drained>("drain", { watch, last, had }); }
    if (mine !== session || !recording.peek()) return;
    const out = got.out ?? {};
    if (out.recording === id && !recording.peek()?.ready) set({ ready: true });
    const now = Date.now(), when = (ev: PageEvent | null) => { const at = Number(ev?.at); return at > 0 && at <= now ? at : now; };
    const given = ((Array.isArray(out.events) ? out.events : []).slice(0, 200) as (PageEvent | null)[]).filter((ev): ev is PageEvent => !!ev && typeof ev === "object");
    had = given.map((ev) => noteId(ev)).filter(Boolean);
    const events = given.filter((ev) => !have.has(noteId(ev)));
    for (const k of had) have.add(k);
    for (const ev of [...events].sort((a, b) => when(a) - when(b))) {
      if (ev.k === "went") { move(String(ev.to ?? ""), { led: true, again: true }); continue; }
      if (ev.away === true) leave("A link opened another tab. A page check stays in the tab it started in.");
      const s = stepFrom(ev, sid());
      if (s) push(s, when(ev));
    }
    if (got.doc !== doc || got.url !== url) {
      const fresh = got.doc !== doc, again = fresh && (seenDocs.has(got.doc) || out.nav === "back_forward" || out.nav === "reload");
      const acted = ["click", "press", "answer"].includes(recording.peek()?.steps.at(-1)?.do ?? "");
      // Inside one document the page changes its own address as it likes (a search box, a tab): only a press makes that a move.
      if (fresh || acted) move(got.url, { led: fresh ? out.from === true : true, again });
      doc = got.doc; url = got.url; seenDocs.add(doc);
    }
    const waiting = recording.peek()?.waiting ?? [], said = Array.isArray(out.gone) ? (out.gone as unknown[]) : [], here = siteOf(url);
    // On another site than its own the part is gone whatever that site says.
    const gone = waiting.filter((w) => w.site !== here || said.includes(w.id));
    if (gone.length) {
      set({ waiting: waiting.filter((w) => !gone.includes(w)) });
      for (const g of gone) push({ id: g.id, do: "check", must: g.must });
    }
    const typing = typeof out.typing === "string" ? clean(out.typing, 60) || "a field" : undefined;
    if (recording.peek()?.typing !== typing) set({ typing });
    if (typeof out.w === "number" && out.w > 0) width = out.w;
  }
  let spoke = Date.now();
  const tick = async () => {
    const phase = recording.peek()?.phase;
    // While the person chooses in the panel nothing is read, but the page must hear now and then that the app is still there.
    if (phase === "choosing" && !busy && Date.now() - spoke > 30_000) { spoke = Date.now(); void ask("hello").catch(() => {}); }
    if (busy || phase !== "on") return;
    busy = true;
    try { await read(); } catch { /* the page is loading, or a question holds it: the next look has it */ } finally { busy = false; }
  };
  const timer = setInterval(() => void tick(), recordTuning.pollMs);
  // A page that has just come is read at once: the sooner it listens, the less can be missed.
  const offEvents = wv.onEvent((e) => { if (e.id === webviewIdOf(tab.id) && (e.event === "navigated" || e.event === "loaded" || (e.event === "loading" && e.loading === false))) void tick(); });
  let closed = false, picks = 0;
  finish = async () => {
    let head: { t?: unknown; text?: unknown } | null = null;
    // Give a read that is under way its turn, then take the rest.
    for (let i = 0; busy && i < 20; i++) await new Promise((r) => setTimeout(r, 50));
    busy = true;
    try { if (!closed) head = (await ask<{ t?: unknown; text?: unknown } | null>("heading")).out; } catch { head = null; }
    try { if (!closed) await read(true); } catch { leave("The page was still loading, so the last thing you did may be missing."); }
    const r = recording.peek();
    if (!r || mine !== session) return null;
    const steps = [...r.steps, ...r.waiting.map((w): Step => ({ id: w.id, do: "check", must: w.must }))];
    const must = steps.some((s) => s.do === "check") ? null : suggestCheck(head, url);
    return { name: suggestName(tab.title, hostOf(tab.url)), steps, suggestion: must ? { id: sid(), do: "check", must } : null, left: r.left, ...(width ? { width } : {}), ...(tab.profile ? { profile: tab.profile } : {}) };
  };
  point = async () => {
    const r = recording.peek();
    if (r?.phase !== "on") return;
    const pick = ++picks;
    // What was typed so far is a step before the check, not after it.
    for (let i = 0; busy && i < 20; i++) await new Promise((x) => setTimeout(x, 50));
    await read().catch(() => {});
    if (pick !== picks || recording.peek()?.phase !== "on") return;
    try { await ask("pick", { tip: TIP }); } catch { quietToast("This page can't be pointed at right now. Try again."); return; }
    set({ phase: "pointing" });
    for (;;) {
      await new Promise((x) => setTimeout(x, recordTuning.pickMs));
      // Gone back and pointing again already: the page's answer is the newer one's to read.
      if (pick !== picks) return;
      if (mine !== session || recording.peek()?.phase !== "pointing") { void ask("unpick").catch(() => {}); return; }
      const p = await ask<{ state?: string; out?: Pointed }>("picked").catch(() => null);
      if (pick !== picks || recording.peek()?.phase !== "pointing" || p?.out?.state === "picking") continue;
      const pointed = p?.out?.state === "picked" ? choicesFor(p.out.out, p.url) : null;
      if (p?.out?.state === "picked" && !pointed) quietToast("Mini couldn't tell that part from the rest. Point at another.");
      if (!pointed) { set({ phase: "on" }); return; }
      set({ phase: "choosing", pointed });
      panel.value = { view: "choose" };
      return;
    }
  };
  addChosen = (id, text) => {
    const r = recording.peek();
    if (!r?.pointed) return null;
    const made = r.pointed.build(id, text);
    if (typeof made === "string") return made;
    if ("keep" in made) push({ id: sid(), do: "keep", target: r.pointed.target, name: made.keep });
    else if (made.is === "gone") set({ waiting: [...r.waiting, { id: sid(), must: made, site: siteOf(url) }] });
    else push({ id: sid(), do: "check", must: made });
    backToPage();
    return null;
  };
  let offTabs = () => {};
  stopSession = () => { clearInterval(timer); offEvents(); offTabs(); void ask("stop", { id }).catch(() => {}); };
  // Last, because it looks at once: what it calls to end the recording has to be there.
  offTabs = effect(() => {
    const t = tabs.value.tabs.find((x) => x.id === tab.id);
    if (!t || t.agent || t.private) { closed = !t; leave(t ? "The tab was handed over, so the recording ended there." : "The tab was closed, so the recording ended there."); void stopRecording(); }
  });
  if (mine !== session) offTabs(); else void tick();
}

let finish: (() => Promise<Draft | null>) | null = null;
let point: (() => Promise<void>) | null = null;
let addChosen: ((id: Parameters<PointedAt["build"]>[0], text: string) => string | null) | null = null;

/** "Check something here": the next press on the page points at a part instead of using it. */
export const pointAtPart = (): Promise<void> => point?.() ?? Promise.resolve();
/** Make the check the person chose for the part they pointed at. Answers what is wrong with it, or null. */
export const addCheck = (id: Parameters<PointedAt["build"]>[0], text: string): string | null => addChosen?.(id, text) ?? null;
/** Leave the choice (or the pointing) and go on recording. */
export function backToPage(): void {
  const r = recording.peek();
  if (r) recording.value = { ...r, phase: "on", pointed: undefined };
  if (panel.peek()?.view === "choose") panel.value = null;
}

function end(): void {
  session++;
  stopSession?.();
  stopSession = null; finish = null; point = null; addChosen = null;
  recording.value = null;
  if (panel.peek()?.view === "choose") panel.value = null;
}
let ending = false;
/** Stop, and show the steps to look through. */
export async function stopRecording(): Promise<void> {
  if (ending || !finish) return;
  ending = true;
  try {
    const made = await finish();
    end();
    if (made) { draft.value = made; panel.value = { view: "draft" }; }
  } finally { ending = false; }
}
/** Throw the recording away. */
export const cancelRecording = (): void => { if (recording.peek()) end(); };
/** Turned off, nothing of a recording stays: not the page's listeners, not the steps still to be looked through. */
effect(() => { if (!pageChecksOn.value) { gettingReady.value = null; cancelRecording(); draft.value = null; panel.value = null; } });
export const dropDraft = (): void => { draft.value = null; if (panel.peek()?.view === "draft") panel.value = null; };

