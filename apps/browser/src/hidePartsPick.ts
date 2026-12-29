// Hide parts of a site (Labs, `labsHideParts`; docs/design/hide-parts.md): pointing at parts. The person outlines a part and presses,
// it goes away, and they go on until Done. A bar above the page (ui/HidePartsBar.tsx) says what was hidden, for which pages, and
// takes the last one back. The pointing itself is the picker of live cards (partsPicker.ts), one part after another.
//
// Loaded on first use (ui/Main.tsx).
import { signal } from "@preact/signals";
import { type HiddenPart, newPartId, NO_WORDS, pageMark, partName, readTaken, stepScript, takeScript, type TakeNo } from "./core/hideParts";
import { hostOf } from "./core/url";
import { changeParts, isPaused, lookNow, setPaused } from "./hideParts";
import { hidePartsOn, mayHideParts } from "./hidePartsLab";
import { evalIn } from "./pages";
import { pickParts, type PartsPick } from "./partsPicker";
import { siteKey } from "./siteLayout";
import { tabs } from "./state";

export const HIDE_TIP = "Press a part to hide it · ↑ wider · ↓ narrower · Esc when done";

export interface Hiding {
  tabId: string; private: boolean; site: string; /** The site as Mini writes it. */ host: string; url: string;
  /** Hidden in this round, oldest first. */
  done: HiddenPart[];
  /** How many times the last one was made wider. */
  wide: number;
  /** Everything in this round is hidden on this page alone. */
  only: boolean;
  /** Why the last press hid nothing, or what else went wrong. `n` makes the same line count twice. */
  note?: { text: string; n: number };
  /** The part the arrow keys are on, to be read out. */
  over?: string;
}
export const hiding = signal<Hiding | null>(null);
let pick: PartsPick | null = null;
let turn = 0, notes = 0, seenHand = 0;
let work: Promise<unknown> = Promise.resolve();

const patch = (p: Partial<Hiding>) => { const now = hiding.peek(); if (now) hiding.value = { ...now, ...p }; };
const say = (text: string) => patch({ note: { text, n: ++notes } });
const no = (why: TakeNo) => say(NO_WORDS[why]);
/** One at a time: a press while the last one is still going away waits for it. */
const next = <T>(fn: () => Promise<T>): Promise<T> => { const run = work.then(fn, fn); work = run.catch(() => {}); return run; };

export function stopHiding(): void { turn++; pick?.stop(); pick = null; hiding.value = null; }
export const pressKey = (k: string): void => pick?.key(k);

/** Start on the tab's page. False when nothing can be hidden there, or another pick is on. */
export async function startHiding(tabId: string): Promise<boolean> {
  const tab = tabs.peek().tabs.find((t) => t.id === tabId), site = siteKey(tab?.url);
  if (!site || !hidePartsOn.peek() || !mayHideParts(tab)) return false;
  if (hiding.peek()) stopHiding();
  const mine = ++turn;
  seenHand = 0;
  hiding.value = { tabId, private: tab.private, site, host: hostOf(tab.url), url: tab.url, done: [], wide: 0, only: false };
  const got = await pickParts(tabId, {
    max: 1, tip: HIDE_TIP, each: true, privateToo: true,
    onChange: (s) => {
      if (turn !== mine) return;
      if (s.over !== hiding.peek()?.over) patch({ over: s.over });
      if (s.hand && s.hand.n !== seenHand) { seenHand = s.hand.n; const path = s.hand.path; void next(() => hide(path, mine)); }
    },
    onEnd: () => { if (turn === mine) { pick = null; stopHiding(); } },
  });
  if (turn !== mine) { got?.stop(); return true; }
  if (!got) { hiding.value = null; return false; }
  pick = got;
  // Hiding something is no use while the site shows everything.
  if (isPaused(tab)) setPaused(tab, false);
  return true;
}

/** The tab is still on the page where this round began. */
const here = (h: Hiding, mine: number) => { const t = tabs.peek().tabs.find((x) => x.id === h.tabId); return turn === mine && !!t && !t.agent && t.private === h.private && t.url === h.url; };

async function hide(path: string, mine: number): Promise<void> {
  const h = hiding.peek();
  if (!h || !here(h, mine)) return;
  const id = newPartId(), got = readTaken(await evalIn<unknown>(h.tabId, takeScript(h.site, id, path)).catch(() => null));
  if (!here(h, mine)) return;
  if (!got || "no" in got) { no(got ? got.no : "gone"); return; }
  await add(h, { id, ...got.part, at: Date.now(), ...only(h) });
}
const only = (h: Hiding): { page?: string } => { const page = hiding.peek()?.only ? pageMark(h.url) : null; return page ? { page } : {}; };
async function add(h: Hiding, p: HiddenPart): Promise<void> {
  patch({ done: [...(hiding.peek()?.done ?? []), p], wide: 0, note: undefined });
  const ok = await changeParts({ id: h.tabId, private: h.private }, h.site, (l) => [...l.filter((x) => x.id !== p.id), p]);
  if (!ok) say("Hidden for now. Mini couldn't keep it for next time.");
  void lookNow(h.tabId);
}

/** Take the last one back (or one of this round by its id). */
export const undoHide = (id?: string): Promise<void> => next(async () => {
  const h = hiding.peek(), p = id ? h?.done.find((x) => x.id === id) : h?.done.at(-1);
  if (!h || !p) return;
  patch({ done: h.done.filter((x) => x !== p), wide: 0, note: undefined });
  await changeParts({ id: h.tabId, private: h.private }, h.site, (l) => l.filter((x) => x.id !== p.id));
});

/** Wider: the part around the last one goes too. Narrower: back to the smaller one it was widened from. */
export const stepHide = (way: 1 | -1): Promise<void> => next(async () => {
  const h = hiding.peek(), p = h?.done.at(-1), mine = turn;
  if (!h || !p) return;
  const got = readTaken(await evalIn<unknown>(h.tabId, stepScript(p.id, way)).catch(() => null));
  if (!here(h, mine)) return;
  if (!got || "no" in got) { no(got ? got.no : "gone"); return; }
  const now: HiddenPart = { id: p.id, ...got.part, at: Date.now(), ...(p.page ? { page: p.page } : {}) };
  patch({ done: h.done.map((x) => (x === p ? now : x)), wide: Math.max(0, h.wide + way), note: undefined });
  await changeParts({ id: h.tabId, private: h.private }, h.site, (l) => l.map((x) => (x.id === p.id ? now : x)));
});

/** "Only on this page", or on every page of the site, for everything in this round. */
export const setOnly = (on: boolean): Promise<void> => {
  const mine = turn;
  return next(async () => {
    const h = hiding.peek(), page = h && pageMark(h.url);
    // The option belongs to the round in which it was pressed, even while earlier work is queued.
    if (!h || !hidePartsOn.peek() || !here(h, mine) || h.only === on) return;
    if (on && !page) { say("This page's address is too long to remember, so it stays for the whole site."); return; }
    const change = (x: HiddenPart): HiddenPart => { const { page: _was, ...rest } = x; return on && page ? { ...rest, page } : rest; };
    const ids = new Set(h.done.map((x) => x.id));
    patch({ only: on, done: h.done.map(change) });
    if (ids.size) await changeParts({ id: h.tabId, private: h.private }, h.site, (l) => l.map((x) => (ids.has(x.id) ? change(x) : x)));
  });
};

export const lastName = (h: Hiding): string => { const p = h.done.at(-1); return p ? partName(p) : ""; };
