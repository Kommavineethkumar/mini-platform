// Translate a page (Labs, `labsTranslate`; docs/design/translate-page.md): each tab's translation while it lasts. The person presses
// Translate; the page's script (core/translatePage.ts) hands over the passages in view, then the ones just ahead as they scroll; the
// host asks the person's model (`condense/translate`); what comes back is checked and put into the page.
//
// Everything here is in memory and goes with the document, the tab or the switch. Kept on this device: the last language, the few
// before it, the languages not to offer, and that the one line about seeing the original has been shown. Never a page or its words.
//
// The page is asked on a slow beat, only while its tab is in front and showing the translation. A page can't call the Browser, and
// its scroll position is not sent, so there is nothing else to wait for.
import { effect, signal } from "@preact/signals";
import type { TranslateLanguage, TranslateResult } from "@mini/types";
import { MiniApiError } from "@mini/sdk";
import { checkPassage, directionOf, languageName, languageOf, personLanguages, sameLanguage } from "./core/translate";
import { callScript, DECLARED_LANG, installScript, newKey, readApplied, readKeptAt, readTaken, type Kept, type Passage } from "./core/translatePage";
import { KV } from "./core/types";
import { isWebUrl } from "./core/url";
import { mini } from "./mini";
import { cover, evalIn, pages, visible } from "./pages";
import { activeTab, settings, tabs } from "./state";
import { mayTranslate, translateOn } from "./translateLab";

/** Asked of the model at one time, at most. */
export const AT_ONCE = 2;
/** The first ask is small, so the first words change soon; later ones carry more. */
const FIRST = { passages: 8, chars: 900 }, NEXT = { passages: 24, chars: 2400 };
/** How far below the window to read ahead, in windows. */
const AHEAD = 0.75;
const BEAT = 700, SLOW_BEAT = 1500, QUIET_AFTER = 40;
/** Characters of one page sent before Mini stops to ask, and how many more each "Keep going" (or all of it) allows. */
export const PAGE_CHARS = 40_000, ALL_CHARS = 200_000;
export const MAX_PASSAGE = 3800;
const HOLD_MS = 220;

export type ProblemStep = "retry" | "models" | "anyway" | "frame";
export interface Problem { text: string; step?: { do: ProblemStep; label: string } }
export interface Translation {
  /** The language the page says it is in, when it says one Mini knows. */
  from: TranslateLanguage | null;
  to: TranslateLanguage;
  show: "translated" | "original";
  /** Passages are with the model, or about to be. */
  busy: boolean;
  /** Something on the page is in the new language already. */
  begun: boolean;
  kept: Kept;
  /** Translate the whole page, not only what is near. */
  all: boolean;
  /** A long page: Mini stopped to ask before sending more. */
  paused: boolean;
  /** Say once how to see a passage's original words. */
  tip: boolean;
  problem?: Problem;
}
export const translations = signal<Record<string, Translation>>({});
/** A page in a language the person doesn't have on this device: one quiet line, on this device's reading of its `lang` alone. */
export const translateOffer = signal<{ tabId: string; from: TranslateLanguage } | null>(null);

interface Stored { quiet: TranslateLanguage[]; recent: TranslateLanguage[]; tip?: boolean }
const NOTHING_KEPT: Kept = { number: 0, lost: 0, long: 0 };

/** What a tab's translation is working with. A new one for every start, so an answer to an old one is never used. */
interface Work { key: string; wvId?: string; doc: string | null; epoch: number; out: number; sent: number; limit: number; first: boolean; again: Set<number>; looks: number; still: number; stumbles: number; keptAt: number; looking: boolean; timer?: ReturnType<typeof setTimeout> }
const works = new Map<string, Work>();

export interface TranslateDeps {
  evalIn: (tabId: string, script: string) => Promise<unknown>;
  translate: (req: { texts: string[]; to: TranslateLanguage; from?: TranslateLanguage }) => Promise<TranslateResult>;
  languages: () => readonly string[];
  offline: () => boolean;
  load: () => Promise<unknown>;
  /** Save over `was`, what was read. False: another window saved something else since. */
  save: (v: Stored, was: unknown) => Promise<boolean | undefined>;
  remember: (to: TranslateLanguage) => Promise<unknown>;
}
const real: TranslateDeps = {
  evalIn: (t, s) => evalIn<unknown>(t, s),
  translate: (r) => mini.condense.translate(r),
  languages: () => (typeof navigator === "undefined" ? [] : navigator.languages?.length ? navigator.languages : [navigator.language]),
  offline: () => typeof navigator !== "undefined" && navigator.onLine === false,
  load: () => mini.kv.get(KV.translate),
  save: async (v, was) => {
    const swapped = await mini.kv.compareExchange?.(KV.translate, was, v);
    if (swapped === undefined) await mini.kv.set(KV.translate, v);
    return swapped;
  },
  remember: (to) => mini.updateSettings({ translateTo: to }),
};
let deps = real;

// ---------------------------------------------------------------- what is kept on this device

let stored: Stored = { quiet: [], recent: [] };
let loading: Promise<void> | null = null;
export const recentLanguages = signal<TranslateLanguage[]>([]);
const codes = (v: unknown, max: number): TranslateLanguage[] => (Array.isArray(v) ? [...new Set(v.map(languageOf).filter((l): l is TranslateLanguage => !!l))].slice(0, max) : []);
function readStored(v: unknown): Stored {
  const r = (v && typeof v === "object" ? v : {}) as Partial<Stored>;
  return { quiet: codes(r.quiet, 80), recent: codes(r.recent, 4), ...(r.tip === true ? { tip: true } : {}) };
}
const hold = (s: Stored) => { stored = s; recentLanguages.value = s.recent; };
function loadStored(): Promise<void> {
  if (loading) return loading;
  loading = deps.load().then((v) => hold(readStored(v)), () => { loading = null; });
  return loading;
}
let writes: Promise<unknown> = Promise.resolve(), changes = 0;
/** Changes what is kept, over what another window may have kept since. Here it counts at once. */
function store(fn: (s: Stored) => Stored): void {
  if (!translateOn.peek()) return;
  const mine = ++changes;
  hold(fn(stored));
  writes = writes.then(async () => {
    for (let i = 0; i < 3; i++) {
      const was = await deps.load(), next = fn(readStored(was));
      if (await deps.save(next, was) === false) continue;
      // A later change is on its way too, and shows already.
      if (mine === changes) hold(next);
      return;
    }
  }).catch(() => {});
}

export const myLanguages = (): TranslateLanguage[] => personLanguages(deps.languages());
/** The language to translate into: the last one used, else the device's. */
const targetLanguage = (): TranslateLanguage => languageOf(settings.peek().translateTo) ?? myLanguages()[0] ?? "en";
function rememberTarget(to: TranslateLanguage): void {
  store((s) => ({ ...s, recent: [to, ...s.recent.filter((r) => r !== to)].slice(0, 4) }));
  if (settings.peek().translateTo === to) return;
  settings.value = { ...settings.peek(), translateTo: to };
  void deps.remember(to).catch(() => {});
}

// Translations by passage and language, so going back, toggling and words that repeat cost nothing. Oldest out first.
const CACHE_CHARS = 1_500_000;
const cache = new Map<string, string>();
let cached = 0;
const cacheKey = (text: string, from: TranslateLanguage | null, to: TranslateLanguage) => `${from ?? ""}>${to}:${text}`;
function remember(k: string, v: string): void {
  const old = cache.get(k);
  if (old !== undefined) { cached -= k.length + old.length; cache.delete(k); }
  cache.set(k, v);
  cached += k.length + v.length;
  for (const [key, value] of cache) { if (cached <= CACHE_CHARS) break; cache.delete(key); cached -= key.length + value.length; }
}

// ---------------------------------------------------------------- one tab

const patch = (tabId: string, p: Partial<Translation>) => {
  const cur = translations.peek()[tabId];
  if (!cur) return;
  const next = { ...cur, ...p };
  if ((Object.keys(p) as (keyof Translation)[]).every((k) => JSON.stringify(cur[k]) === JSON.stringify(p[k]))) return;
  translations.value = { ...translations.peek(), [tabId]: next };
};
function forget(tabId: string): void {
  clearTimeout(works.get(tabId)?.timer);
  works.delete(tabId);
  if (!(tabId in translations.peek())) return;
  const { [tabId]: _gone, ...rest } = translations.peek();
  translations.value = rest;
}
const tabOf = (tabId: string) => tabs.peek().tabs.find((t) => t.id === tabId);
/** Still the same start, on the same page view, and still allowed. */
const holds = (tabId: string, w: Work): boolean =>
  works.get(tabId) === w && translateOn.peek() && mayTranslate(tabOf(tabId)) && pages.peek()[tabId]?.wvId === w.wvId;
const inFront = (tabId: string): boolean => visible.peek() && !cover.peek() && activeTab.peek()?.id === tabId;
const ask = (tabId: string, w: Work, ...call: Parameters<typeof callScript> extends [string, ...infer R] ? R : never) => deps.evalIn(tabId, callScript(w.key, ...call));

const TRY_AGAIN = { do: "retry", label: "Try again" } as const;
const CANT_READ: Problem = { text: "Mini can't read this page's text.", step: TRY_AGAIN };

/** Why the model did not answer, as a sentence with one next step. */
export function problemOf(e: unknown, offline: boolean): Problem {
  const code = e instanceof MiniApiError ? e.code : "";
  if (code === "not_found") return { text: "Translating needs an AI model. Add one in Settings › Agent › Models.", step: { do: "models", label: "Open Models" } };
  if (offline || code === "network_error") return { text: "You are offline. What isn't translated yet stays as it was.", step: TRY_AGAIN };
  if (code === "timeout") return { text: "Your model took too long to answer.", step: TRY_AGAIN };
  const said = e instanceof MiniApiError ? e.message.trim() : "";
  // A rule or a policy said no: its own words name it, and trying again would not help.
  if (code === "denied_by_rule" || code === "forbidden" || code === "capability_not_granted" || code === "capability_not_declared") return { text: said || "Mini isn't allowed to use your model here." };
  return { text: said && said.length <= 160 ? `Your model couldn't translate this. ${said}` : "Your model couldn't translate this.", step: TRY_AGAIN };
}

/**
 * Translate the tab's page: a person's press, from the menu, the command bar or the offer. `anyway` goes on where the page says it
 * is in the language asked for already.
 */
export async function startTranslate(tabId: string, opts: { to?: TranslateLanguage; anyway?: boolean } = {}): Promise<void> {
  const tab = tabOf(tabId);
  if (!translateOn.peek() || !mayTranslate(tab)) return;
  startWatching();
  await loadStored();
  await leave(tabId);
  if (!translateOn.peek() || !mayTranslate(tabOf(tabId))) return;
  const to = opts.to ?? targetLanguage();
  const w: Work = { key: newKey(), wvId: pages.peek()[tabId]?.wvId, doc: docOf(tabId), epoch: 0, out: 0, sent: 0, limit: PAGE_CHARS, first: true, again: new Set(), looks: 0, still: 0, stumbles: 0, keptAt: 0, looking: false };
  works.set(tabId, w);
  if (translateOffer.peek()?.tabId === tabId) translateOffer.value = null;
  translations.value = { ...translations.peek(), [tabId]: { from: null, to, show: "translated", busy: true, begun: false, kept: NOTHING_KEPT, all: false, paused: false, tip: false } };
  try {
    const from = opts.anyway ? null : languageOf(await deps.evalIn(tabId, DECLARED_LANG));
    if (!holds(tabId, w)) return;
    patch(tabId, { from });
    if (from && sameLanguage(from, to)) {
      patch(tabId, { busy: false, problem: { text: `This page says it is in ${languageName(from)} already. Choose another language, or translate it anyway.`, step: { do: "anyway", label: "Translate anyway" } } });
      return;
    }
    if (opts.to) rememberTarget(to);
    const there = await deps.evalIn(tabId, installScript(w.key, { lang: to, dir: directionOf(to), maxChars: MAX_PASSAGE, holdMs: HOLD_MS }));
    // Left while the script went in: take it out again.
    if (!holds(tabId, w)) { if (there === true) void ask(tabId, w, "clear").catch(() => {}); return; }
    if (there !== true) { patch(tabId, { busy: false, problem: CANT_READ }); return; }
    void look(tabId);
  } catch (e) {
    if (!holds(tabId, w)) return;
    // The preview in a browser can't read another site's page, and says so itself.
    patch(tabId, { busy: false, problem: e instanceof MiniApiError && e.code === "unsupported_role" ? { text: e.message } : CANT_READ });
  }
}

/** "Translate page" pressed: begin, or bring back a translation this tab has already. */
export async function translateNow(tabId: string): Promise<void> {
  const t = translations.peek()[tabId];
  if (t && !t.problem && works.has(tabId)) await showTranslation(tabId, "translated"); else await startTranslate(tabId);
}

function again(tabId: string, ms: number): void {
  const w = works.get(tabId);
  if (!w) return;
  clearTimeout(w.timer);
  w.timer = setTimeout(() => { w.timer = undefined; void look(tabId); }, ms);
}

/** Ask the page what is near, and send what is new. Also how the Browser learns that the page is gone. */
async function look(tabId: string): Promise<void> {
  const w = works.get(tabId), t = translations.peek()[tabId];
  if (!w || !t || w.looking) return;
  if (!holds(tabId, w)) { void stopTranslate(tabId); return; }
  if (!inFront(tabId)) return;
  if (pages.peek()[tabId]?.loading) { again(tabId, BEAT); return; }
  const reading = t.show === "translated" && !t.paused && !t.problem && w.out < AT_ONCE;
  const size = w.first ? FIRST : NEXT, epoch = w.epoch;
  let raw: unknown;
  w.looking = true;
  try { raw = await ask(tabId, w, "take", reading ? size.passages : 0, reading ? size.chars : 0, AHEAD, reading && t.all); }
  catch { raw = undefined; }
  finally { w.looking = false; }
  if (!holds(tabId, w)) return;
  const r = raw === undefined ? null : readTaken(raw, MAX_PASSAGE);
  if (r === "gone") {
    // An engine can answer nothing for a moment. Only a page that keeps saying so, or a new document, has really gone.
    if (docOf(tabId) === w.doc && ++w.stumbles < 3) again(tabId, BEAT); else forget(tabId);
    return;
  }
  if (!r) {
    // A page showing a dialog, or busy: a few tries, then say so.
    if (++w.stumbles < 4) again(tabId, SLOW_BEAT); else patch(tabId, { busy: false, problem: CANT_READ });
    return;
  }
  w.stumbles = 0;
  w.looks++;
  if (epoch !== w.epoch && r.items.length) { void ask(tabId, w, "release", r.items.map((p) => p.id)).catch(() => {}); r.items = []; }
  if (r.items.length) { w.first = false; w.still = 0; void send(tabId, w, r.items); } else w.still++;
  const begun = r.state.done > 0;
  if (r.state.peeked) patch(tabId, { tip: false });
  patch(tabId, { kept: r.state.kept, begun: begun || (translations.peek()[tabId]?.begun ?? false) });
  if (begun && !stored.tip) { store((s) => ({ ...s, tip: true })); patch(tabId, { tip: true }); }
  // A page that draws itself late gets a few looks before Mini says it has no words.
  if (reading && !r.state.found && !w.out && w.looks > 3) { patch(tabId, { busy: false, problem: nothingHere(r.state.noTranslate, r.state.frame) }); return; }
  settle(tabId, w, reading && r.more);
  const after = translations.peek()[tabId];
  if (!after || after.show === "original" || after.paused || after.problem) return;
  if (reading && r.more && w.out < AT_ONCE) { again(tabId, 0); return; }
  again(tabId, w.still > QUIET_AFTER ? SLOW_BEAT : BEAT);
}
function settle(tabId: string, w: Work, more: boolean): void {
  const t = translations.peek()[tabId];
  if (!t) return;
  const going = t.show === "translated" && !t.paused && !t.problem;
  patch(tabId, { busy: going && (w.out > 0 || more || (w.looks <= 3 && !t.begun)) });
}

function nothingHere(no: boolean, frame: string | null): Problem {
  if (no) return { text: "This page asks not to be translated. Select the words you need and right-click them to translate those." };
  if (frame && isWebUrl(frame)) return { text: "The words on this page are in a frame Mini can't read.", step: { do: "frame", label: "Open it in a tab" } };
  return { text: "There are no words to translate on this page.", step: TRY_AGAIN };
}

/** Send passages to the model and put the answers in, unless the person has moved on by then. */
async function send(tabId: string, w: Work, items: Passage[]): Promise<void> {
  const t = translations.peek()[tabId];
  if (!t) return;
  const { from, to } = t, epoch = w.epoch;
  const had = new Map(items.map((p) => [p.text, cache.get(cacheKey(p.text, from, to)) ?? null]));
  const known = items.filter((p) => typeof had.get(p.text) === "string");
  if (known.length) void put(tabId, w, known, had, from, to);
  const fresh = items.filter((p) => !known.includes(p)), texts = [...new Set(fresh.map((p) => p.text))];
  if (!texts.length) return;
  const chars = texts.reduce((n, s) => n + s.length, 0);
  if (w.sent && w.sent + chars > w.limit) {
    patch(tabId, { paused: true });
    void ask(tabId, w, "release", fresh.map((p) => p.id)).catch(() => {});
    return;
  }
  w.sent += chars;
  w.out++;
  patch(tabId, { busy: true });
  const back = () => { if (holds(tabId, w)) void ask(tabId, w, "release", fresh.map((p) => p.id)).catch(() => {}); };
  try {
    const r = await deps.translate({ texts, to, ...(from ? { from } : {}) });
    const answers = new Map<string, string | null>(texts.map((s, i) => { const a: unknown = r?.texts?.[i]; return [s, typeof a === "string" ? a : null]; }));
    w.out--;
    if (!translateOn.peek()) return;
    // Paid for, so not wasted: if the person comes back to these words, they are here.
    for (const [s, a] of answers) if (a && checkPassage(s, a, from, to) === "ok") remember(cacheKey(s, from, to), a);
    if (!holds(tabId, w)) return;
    if (epoch !== w.epoch) { back(); return; }
    await put(tabId, w, fresh, answers, from, to);
    if (holds(tabId, w)) again(tabId, 0);
  } catch (e) {
    w.out--;
    back();
    if (!holds(tabId, w) || epoch !== w.epoch) return;
    w.epoch++;
    patch(tabId, { busy: false, problem: problemOf(e, deps.offline()) });
  }
}

/** Check each answer and put it in the page. What fails is asked for once more, then stays in its own language. */
async function put(tabId: string, w: Work, items: Passage[], answers: ReadonlyMap<string, string | null>, from: TranslateLanguage | null, to: TranslateLanguage): Promise<void> {
  const good: Passage[] = [], failed: Record<"number" | "lost", number[]> = { number: [], lost: [] };
  for (const p of items) {
    const a = answers.get(p.text) ?? null, verdict = checkPassage(p.text, a, from, to);
    if (verdict === "ok" && a !== null) good.push({ id: p.id, text: a }); else failed[verdict === "number" ? "number" : "lost"].push(p.id);
  }
  if (good.length) {
    const done = readApplied(await ask(tabId, w, "apply", good).catch(() => null));
    if (!holds(tabId, w)) return;
    for (const id of done.bad) {
      if (!good.some((g) => g.id === id)) continue;
      failed.lost.push(id);
      // The page says its links would be damaged: the answer is no use to any page.
      const text = items.find((p) => p.id === id)?.text;
      if (text !== undefined) { const k = cacheKey(text, from, to), v = cache.get(k); if (v !== undefined) { cache.delete(k); cached -= k.length + v.length; } }
    }
    if (done.done.length) patch(tabId, { begun: true });
  }
  const retry: number[] = [];
  for (const why of ["number", "lost"] as const) {
    const twice = failed[why].filter((id) => w.again.has(id));
    for (const id of failed[why]) if (!w.again.has(id)) { w.again.add(id); retry.push(id); }
    if (twice.length) await ask(tabId, w, "keep", twice, why).catch(() => null);
  }
  if (retry.length && holds(tabId, w)) await ask(tabId, w, "release", retry).catch(() => null);
}

/** Original or translated, for the whole page. The original stops the asking; what is on its way is kept for coming back. */
export async function showTranslation(tabId: string, show: Translation["show"]): Promise<void> {
  const w = works.get(tabId), t = translations.peek()[tabId];
  if (!w || !t || t.show === show) return;
  if (show === "original") w.epoch++;
  patch(tabId, { show, tip: false, ...(show === "original" ? { busy: false } : {}) });
  await ask(tabId, w, "show", show === "translated").catch(() => undefined);
  if (!holds(tabId, w)) return;
  if (show === "translated") w.still = 0;
  void look(tabId);
}

/** Take the script out of the page and forget the tab. The page shows its own words again. */
async function leave(tabId: string): Promise<void> {
  const w = works.get(tabId);
  forget(tabId);
  if (w && pages.peek()[tabId] && pages.peek()[tabId]?.wvId === w.wvId) await ask(tabId, w, "clear").catch(() => {});
}
/** Close: the original comes back and nothing of the translation stays. */
export const stopTranslate = (tabId: string): Promise<void> => leave(tabId);

export const changeLanguage = (tabId: string, to: TranslateLanguage): Promise<void> => startTranslate(tabId, { to });

export function translateAll(tabId: string): void {
  const w = works.get(tabId);
  if (!w) return;
  w.limit = Math.max(w.limit, w.sent + ALL_CHARS);
  w.still = 0;
  patch(tabId, { all: true, paused: false, problem: undefined, show: "translated" });
  void ask(tabId, w, "show", true).catch(() => {}).then(() => look(tabId));
}
/** After "Mini stopped to ask": go on as before, for as much again. */
export function keepGoing(tabId: string): void {
  const w = works.get(tabId);
  if (!w) return;
  w.limit = w.sent + (translations.peek()[tabId]?.all ? ALL_CHARS : PAGE_CHARS);
  patch(tabId, { paused: false });
  void look(tabId);
}
export async function takeStep(tabId: string, step: ProblemStep, openTab: (url: string) => void): Promise<void> {
  const w = works.get(tabId), t = translations.peek()[tabId];
  if (!t) return;
  if (step === "models") {
    void mini.ui.openView({ app: "core", view: "settings", params: { section: "models" } });
    patch(tabId, { problem: { text: "Add a model in Settings › Agent › Models, then try again.", step: TRY_AGAIN } });
    return;
  }
  if (step === "anyway") { await startTranslate(tabId, { to: t.to, anyway: true }); return; }
  if (step === "frame") {
    const r = w ? readTaken(await ask(tabId, w, "take", 0, 0, 0, false).catch(() => null), MAX_PASSAGE) : null;
    if (r && r !== "gone" && r.state.frame && isWebUrl(r.state.frame)) openTab(r.state.frame);
    return;
  }
  // The script is in the page and has done some of it: go on from there. Otherwise begin again.
  if (w && t.begun) { patch(tabId, { problem: undefined, busy: true }); void look(tabId); } else await startTranslate(tabId, { to: t.to, anyway: t.from === null });
}
/** Go to the next passage that stayed in its own language, and ring it. Answers which one of how many. */
export async function showKept(tabId: string): Promise<{ at: number; of: number }> {
  const w = works.get(tabId);
  if (!w) return { at: 0, of: 0 };
  return readKeptAt(await ask(tabId, w, "kept", w.keptAt++).catch(() => null));
}
export const hideTip = (tabId: string): void => patch(tabId, { tip: false });

// ---------------------------------------------------------------- the quiet offer

/** The document each tab was last looked at for an offer, so one page is read once. */
const offered = new Map<string, string>();
async function considerOffer(tabId: string, doc: string): Promise<void> {
  await loadStored();
  const still = () => translateOn.peek() && inFront(tabId) && mayTranslate(tabOf(tabId)) && offered.get(tabId) === doc && !translations.peek()[tabId] && docOf(tabId) === doc;
  if (!still()) return;
  const from = languageOf(await deps.evalIn(tabId, DECLARED_LANG).catch(() => null));
  if (!from || !still() || stored.quiet.includes(from)) return;
  if ([...myLanguages(), targetLanguage()].some((l) => sameLanguage(l, from))) return;
  translateOffer.value = { tabId, from };
}
/** Which document a tab shows, as far as the Browser can tell; null while it is loading, failed or not open. */
function docOf(tabId: string): string | null {
  const p = pages.peek()[tabId];
  return !p || p.loading || p.failed || p.askEngine || p.elsewhere ? null : `${p.wvId ?? ""}|${p.loadStart ?? 0}`;
}
/** Not for this language again. */
export function dismissOffer(): void {
  const o = translateOffer.peek();
  translateOffer.value = null;
  if (o) store((s) => ({ ...s, quiet: [...s.quiet.filter((q) => q !== o.from), o.from] }));
}

// ---------------------------------------------------------------- following the tabs

let unwatch: (() => void) | null = null;
/** Follow the switch, the tabs and their pages. Called when the bar first loads; again is nothing. */
export function startWatching(): void {
  if (unwatch) return;
  unwatch = effect(() => {
    const on = translateOn.value, front = activeTab.value, ps = pages.value, shown = visible.value && !cover.value;
    void tabs.value;
    if (!on) {
      for (const id of [...works.keys()]) void leave(id);
      for (const id of Object.keys(translations.peek())) forget(id);
      cache.clear(); cached = 0; offered.clear();
      if (translateOffer.peek()) translateOffer.value = null;
      return;
    }
    for (const [id, w] of [...works]) {
      if (!mayTranslate(tabOf(id))) void leave(id);
      // Its page was closed, put to sleep or opened anew: what was in it is gone with it.
      else if (ps[id]?.wvId !== w.wvId) forget(id);
      else if (shown && front?.id === id && !w.timer && !w.looking) again(id, 0);
    }
    for (const id of [...offered.keys()]) if (!tabOf(id)) offered.delete(id);
    const o = translateOffer.peek();
    // Looking at another tab is no answer: the line is there again when the person comes back to the page.
    if (o && front?.id !== o.tabId) offered.delete(o.tabId);
    if (o && (front?.id !== o.tabId || docOf(o.tabId) !== offered.get(o.tabId))) translateOffer.value = null;
    if (!front || !shown || !mayTranslate(front)) return;
    const doc = docOf(front.id);
    if (doc && offered.get(front.id) !== doc) { offered.set(front.id, doc); if (!translations.peek()[front.id]) void considerOffer(front.id, doc); }
  });
}

/** Tests: other hands, and a clean start. */
export function setTranslateForTests(d: Partial<TranslateDeps> | null): void {
  unwatch?.(); unwatch = null;
  for (const w of works.values()) clearTimeout(w.timer);
  works.clear(); offered.clear(); cache.clear(); cached = 0;
  translations.value = {}; translateOffer.value = null;
  stored = { quiet: [], recent: [] }; loading = null; writes = Promise.resolve(); recentLanguages.value = [];
  deps = d ? { ...real, ...d } : real;
}
