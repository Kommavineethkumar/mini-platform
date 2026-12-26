// A snooze that ends when the page changes: what makes a change worth coming back for, what the page says when it is back, and what
// the Browser's worker does next for each page that is away. Pure. The pages are read by the page watcher (src/watch), never here;
// src/snoozeWatch.ts carries the steps out. docs/design/snooze-until-change.md says why.
//
// One snooze, two ends. A tab that waits for a change has `snoozedUntil` like any other: the latest day the person chose, or a year on
// when they chose none. So everything that knows a snoozed tab goes on working, and no page is ever away for good.
//
// A change counts against the page as it was when it was put away, and only when two looks in a row say the same. A place that says
// something else at each look (a "related stories" block, a rotating quote) moves by itself: from then on it is left out.
import { latestAhead } from "@mini/types/snoozeRepeat";
import { diffParagraphs, looksSignedIn, meaningfulChanges, noiseKey, onNeverList, wordCount } from "./lookAgain";
import { snoozeLabel, WHEN_CHANGED } from "./snooze";
import type { Tab } from "./types";

export { WHEN_CHANGED };

/** On a tab while it waits for its page to change. */
export interface SnoozeChange {
  /** When it was put away. Together with the tab's id it names this wait and no other. */
  since: number;
  /** The person chose a latest day (`snoozedUntil`). Without it the tab waits, for a year at most. */
  latest: boolean;
}

/**
 * Why a page that waited is back. changed: it changed. date: the latest day came first. gone: there is no page there any more.
 * signin, unreadable, restless: Mini cannot tell whether it changes (a sign-in, a site that lets no one look, a page that is
 * different at every look).
 */
export type BackWhy = "changed" | "date" | "gone" | "moved" | "signin" | "unreadable" | "restless";
/** new: lines that came. gone: lines that went. now: a line that says something else (`was`). The page's own words: draw them as text. */
export interface BackChange { kind: "new" | "gone" | "now"; text: string; was?: string }
/** On a tab that is back, until the person has seen it (ui/SnoozeBack.tsx). */
export interface SnoozeBack { why: BackWhy; at: number; changes?: BackChange[]; /** Changes beyond those kept. */ more?: number }

export const DAY_MS = 86_400_000;
/** How long a page with no latest day may be away. The host keeps a snooze for up to 366 days. */
export const OPEN_ENDED_MS = 365 * DAY_MS;
/** The latest day of the one-press choice. */
export const defaultLatest = latestAhead;

const WHYS: readonly BackWhy[] = ["changed", "date", "gone", "moved", "signin", "unreadable", "restless"];
export const CHANGES_KEPT = 12, CHANGE_CHARS = 280;
const isTime = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;
export const isSnoozeChange = (v: unknown): v is SnoozeChange =>
  typeof v === "object" && v !== null && isTime((v as SnoozeChange).since) && typeof (v as SnoozeChange).latest === "boolean";
const isChange = (v: unknown): v is BackChange => {
  const c = v as BackChange | null;
  return !!c && typeof c === "object" && (c.kind === "new" || c.kind === "gone" || c.kind === "now") && typeof c.text === "string" && (c.was === undefined || typeof c.was === "string");
};
export const isSnoozeBack = (v: unknown): v is SnoozeBack => {
  const b = v as SnoozeBack | null;
  return !!b && typeof b === "object" && WHYS.includes(b.why) && isTime(b.at) && (b.changes === undefined || (Array.isArray(b.changes) && b.changes.length <= CHANGES_KEPT && b.changes.every(isChange)))
    && (b.more === undefined || (Number.isInteger(b.more) && b.more > 0));
};

// ------------------------------------------------------------------ what is different, and where

/** One place where the page differs: lines `from` (included) to `to` (not) of the page as it was, and what stands there now. */
export interface Place { from: number; to: number }
interface Hunk extends Place { gone: string[]; added: string[] }

function hunksOf(base: readonly string[], now: readonly string[]): Hunk[] {
  const out: Hunk[] = [];
  let at = 0, open: Hunk | null = null;
  for (const s of diffParagraphs([...base], [...now])) {
    if (s.kind === "same") { at++; open = null; continue; }
    if (!open) { open = { from: at, to: at, gone: [], added: [] }; out.push(open); }
    if (s.kind === "added") open.added.push(s.text);
    else { open.gone.push(s.text); open.to = ++at; }
  }
  // A line that only moved is the same line.
  const count = (list: readonly string[]) => { const m = new Map<string, number>(); for (const l of list) m.set(l, (m.get(l) ?? 0) + 1); return m; };
  const took = (m: Map<string, number>, l: string) => { const n = m.get(l) ?? 0; if (n) m.set(l, n - 1); return n > 0; };
  const came = count(out.flatMap((h) => h.added)), went = count(out.flatMap((h) => h.gone));
  return out.map((h) => ({ ...h, gone: h.gone.filter((l) => !took(came, l)), added: h.added.filter((l) => !took(went, l)) }));
}

/** Short lines say little alone (a button, a counter), but one in place of another is news: "Sold out" is now "Buy tickets". */
function shortSwap(gone: readonly string[], added: readonly string[]): { was: string; text: string } | null {
  if (!gone.length || !added.length) return null;
  const words = (lines: readonly string[], others: readonly string[]) => { const had = new Set(others.map(noiseKey)); return lines.filter((l) => wordCount(noiseKey(l)) > 0 && !had.has(noiseKey(l))); };
  const was = words(gone, added), text = words(added, gone);
  return was.length && text.length ? { was: was.join(" · "), text: text.join(" · ") } : null;
}
const worth = (gone: readonly string[], added: readonly string[]): boolean =>
  meaningfulChanges(gone.join("\n\n"), added.join("\n\n")).entries.length > 0 || shortSwap(gone, added) !== null;

const cut = (s: string): string => (s.length <= CHANGE_CHARS ? s : `${s.slice(0, CHANGE_CHARS - 1).replace(/[\ud800-\udbff]$/, "").trimEnd()}…`);
function changesOf(hunks: readonly Hunk[]): Pick<SnoozeBack, "changes" | "more"> {
  const all = hunks.flatMap((h): BackChange[] => {
    const e = meaningfulChanges(h.gone.join("\n\n"), h.added.join("\n\n")).entries, swap = shortSwap(h.gone, h.added), [was] = h.gone, [text] = h.added;
    // One line in place of one other: what it says now, and what it said.
    if (h.gone.length === 1 && h.added.length === 1 && was && text) return [{ kind: "now", text: cut(text), was: cut(was) }];
    if (!e.length) return swap ? [{ kind: "now", text: cut(swap.text), was: cut(swap.was) }] : [];
    return e.map((x) => (x.kind === "changed" ? { kind: "now", text: cut(x.text), was: cut(x.before) } : { kind: x.kind === "added" ? "new" : "gone", text: cut(x.text) }));
  });
  return { ...(all.length ? { changes: all.slice(0, CHANGES_KEPT) } : {}), ...(all.length > CHANGES_KEPT ? { more: all.length - CHANGES_KEPT } : {}) };
}

const wordsOf = (s: string): string[] => s.toLowerCase().split(/[\s·]+/).map((w) => w.replace(/^[\p{P}\p{Z}]+|[\p{P}\p{Z}]+$/gu, "")).filter(Boolean);
/** A line that was cut may end in the middle of a word. */
const wholeWords = (s: string): string[] => { const all = wordsOf(s); return s.endsWith("…") ? all.slice(0, -1) : all; };
/** The lines of a change that are kept to be told of are few: with this many there may have been more. */
const LINES_FULL = 6;
/**
 * Whether what a watch of the same page found is what `changes` say: every word that came with them came there, and every line that went
 * went there. By words, since one part of a page is not cut into the same lines as the whole of it.
 */
export function saidIn(changes: readonly BackChange[] | undefined, found: { added?: readonly string[]; gone?: readonly string[]; quote?: string }): boolean {
  if (!changes?.length) return false;
  const came = new Set([...(found.added ?? []), found.quote ?? ""].flatMap(wordsOf)), went = new Set((found.gone ?? []).flatMap(wordsOf));
  if (!came.size && !went.size) return false;
  const is = changes.map((c) => {
    const text = wholeWords(c.text), was = wholeWords(c.was ?? "");
    if (c.kind === "gone") return text.every((w) => went.has(w));
    const fresh = text.filter((w) => !was.includes(w));
    return fresh.length ? fresh.every((w) => came.has(w)) : was.filter((w) => !text.includes(w)).every((w) => went.has(w));
  });
  return (found.added?.length ?? 0) >= LINES_FULL || (found.gone?.length ?? 0) >= LINES_FULL ? is.some(Boolean) : is.every(Boolean);
}

/** Two places meet: they share a line, or one of them is a gap between lines that the other touches. */
const meet = (a: Place, b: Place): boolean => (a.from < b.to && b.from < a.to) || ((a.from === a.to || b.from === b.to) && a.from <= b.to && b.from <= a.to);
function join(places: readonly Place[]): Place[] {
  const out: Place[] = [];
  for (const p of [...places].sort((a, b) => a.from - b.from || a.to - b.to)) {
    const last = out[out.length - 1];
    if (last && p.from <= last.to) last.to = Math.max(last.to, p.to); else out.push({ from: p.from, to: p.to });
  }
  return out;
}

// ------------------------------------------------------------------ one look after another

/** A page that is away, as it was then, and what was learned of it since. Kept on this device until the page is back. */
export interface Wait {
  v: 1;
  since: number;
  /** How it was read then: two ways of reading a page are not compared. */
  via: string;
  /** The page's lines when it was put away. */
  lines: string[];
  /** When the last look counted here was. */
  at: number;
  looks: number;
  /** Places that move by themselves. */
  moving: Place[];
  /** What the last look found new: news if the next look says the same. */
  pending?: (Place & { added: string[] })[];
  /** Looks asked for outside the watcher's own pace, in a row. */
  quick?: number;
}
export interface Look { lines: readonly string[]; at: number; via: string }

export const readWait = (v: unknown, since: number): Wait | undefined => {
  const w = v as Wait | null | undefined;
  return w && w.v === 1 && w.since === since && Array.isArray(w.lines) && Array.isArray(w.moving) && typeof w.at === "number" ? w : undefined;
};
export const firstLook = (since: number, l: Look): Wait => ({ v: 1, since, via: l.via, lines: [...l.lines], at: l.at, looks: 1, moving: [] });

/** From this share of the page's words on, it changes all over by itself, and there is nothing to wait for. */
const RESTLESS_SHARE = 0.5;
const wordsIn = (lines: readonly string[]): number => lines.reduce((n, l) => n + Math.max(1, wordCount(l)), 0);

/** What one more look says. `news`: it changed, and two looks agree. `restless`: it is different at every look. */
export function nextLook(w: Wait, l: Look): { wait: Wait; news?: Pick<SnoozeBack, "changes" | "more">; restless?: true } {
  if (l.via !== w.via) return { wait: firstLook(w.since, l) };
  const inMoving = (i: number, moving: readonly Place[]) => moving.some((m) => i >= m.from && i < m.to);
  const hunks = hunksOf(w.lines, l.lines).filter((h) => worth(h.gone, h.added));
  // In a place that moves by itself nothing is news, but a change that reaches beyond it is.
  const fresh = hunks.filter((h) => {
    if (!w.moving.some((m) => meet(m, h))) return true;
    const beyond = h.gone.filter((g) => { const i = w.lines.indexOf(g, h.from); return i >= h.from && i < h.to && !inMoving(i, w.moving); });
    return beyond.length > 0 && worth(beyond, h.added);
  });
  const before = w.pending ?? [];
  const settled = fresh.filter((h) => before.some((p) => meet(p, h) && !worth(p.added, h.added)));
  if (settled.length) return { wait: w, news: changesOf(settled) };
  // What was there a look ago and is not now, or says something else, comes and goes by itself.
  const moving = before.length ? join([...w.moving, ...before, ...fresh.filter((h) => before.some((p) => meet(p, h)))]) : w.moving;
  const pending = fresh.filter((h) => !before.some((p) => meet(p, h))).map(({ from, to, added }) => ({ from, to, added }));
  const { pending: _p, quick, ...rest } = w;
  const wait: Wait = { ...rest, at: l.at, looks: w.looks + 1, moving, ...(pending.length ? { pending, ...(quick ? { quick } : {}) } : {}) };
  const loose = moving.reduce((n, m) => n + wordsIn(w.lines.slice(m.from, m.to)), 0);
  return moving.length && loose >= wordsIn(w.lines) * RESTLESS_SHARE ? { wait, restless: true } : { wait };
}

// ------------------------------------------------------------------ what to do next

/** What the watcher knows of the page (watch/core/types.ts `Watch`), as far as it matters here. */
export interface WatchFacts { lastOkAt?: number; fails: number; problem?: { code: string; since: number; at: number } }
/**
 * begin: have the page watched. look: ask for a look now. judge: a look came in. rest: nothing to do. back: bring it back, since
 * Mini cannot wait for a change here; with a latest day it stays away until then and the person is told (`stuckKeepsDate`).
 */
export type NextStep = { do: "begin" | "look" | "judge" | "rest" } | { do: "stuck"; why: BackWhy };

/** The second and third look come this soon. Two pages a minute apart are the same page, unless it moves by itself. */
export const QUICK_MS = 55_000;
const QUICK_MAX = 5;
/** One answer that says "sign in" or "gone" is asked again after this long, then believed. */
const CONFIRM_MS = 10 * 60_000;
/** Without a latest day, a page that cannot be read for this long comes back. */
export const GIVE_UP_MS = 3 * DAY_MS;
/** These pass by themselves more often than not. Everything else a second try will not get past. */
const PASSING = new Set(["offline", "slow", "site_error", "slow_down", "looks_wrong", "mini_error"]);
const whyOf = (code: string, seen: boolean): BackWhy => (code === "sign_in" ? "signin" : seen && (code === "gone" || code === "moved") ? code : "unreadable");

export function nextStep(c: SnoozeChange, wait: Wait | undefined, watch: WatchFacts | undefined, now: number): NextStep {
  if (!watch) return { do: "begin" };
  const p = watch.problem;
  if (p) {
    // This computer is offline: that says nothing about the page, however long it lasts.
    if (p.code === "no_connection") return { do: "rest" };
    // A page Mini never could read is said at once, while the person is still there; later one bad answer is not enough.
    if (!PASSING.has(p.code)) {
      if (!wait || watch.fails >= 2) return { do: "stuck", why: whyOf(p.code, !!wait) };
      // The watcher itself lets a day pass before it asks such a page again. The person is waiting for this one.
      if (now - p.at >= CONFIRM_MS) return { do: "look" };
    }
    return !c.latest && now - p.since >= GIVE_UP_MS ? { do: "stuck", why: "unreadable" } : { do: "rest" };
  }
  if (watch.lastOkAt === undefined) return { do: "look" };
  if (!wait || watch.lastOkAt > wait.at) return { do: "judge" };
  const early = wait.looks < 2 || !!wait.pending;
  return { do: early && (wait.quick ?? 0) < QUICK_MAX && now - wait.at >= QUICK_MS ? "look" : "rest" };
}
/** With a latest day Mini keeps to it and says so; a page that is gone, or whose address leads elsewhere, is news either way. */
export const stuckKeepsDate = (c: SnoozeChange, why: BackWhy): boolean => c.latest && why !== "gone" && why !== "moved";

// ------------------------------------------------------------------ the words

const seenUrls = new Map<string, boolean>();
/** A page Mini may look at by itself: on the web, not an account's, and not from a site whose pages Mini never keeps (mail, a bank). */
function mayLook(url: string): boolean {
  const had = seenUrls.get(url);
  if (had !== undefined) return had;
  if (seenUrls.size >= 2000) seenUrls.clear(); // asked for every open tab at each publish
  const may = /^https?:\/\//i.test(url) && !looksSignedIn(url) && !onNeverList(url);
  seenUrls.set(url, may);
  return may;
}
/** Whether the choice is offered for a tab. The person's own "Never keep this site" and pages behind a sign-in show at the first look. */
export const mayWait = (t: Pick<Tab, "url" | "private" | "agent" | "peek">): boolean => !t.private && !t.agent && !t.peek && mayLook(t.url);

/** Short, where a time would stand: "When it changes", or the time of a tab that waits for one. */
export const snoozeSaid = (s: Pick<Tab, "snoozedUntil" | "snoozeChange">, now = Date.now()): string =>
  s.snoozeChange ? WHEN_CHANGED : s.snoozedUntil ? snoozeLabel(s.snoozedUntil, now) : "";
/** After "snoozed until": "it changes, or Jan 23 9:00 AM at the latest". */
export const untilWords = (s: Pick<Tab, "snoozedUntil" | "snoozeChange">, now = Date.now()): string =>
  !s.snoozedUntil ? "" : !s.snoozeChange ? snoozeLabel(s.snoozedUntil, now) : `it changes${s.snoozeChange.latest ? `, or ${snoozeLabel(s.snoozedUntil, now)} at the latest` : ""}`;

const CANNOT: Partial<Record<BackWhy, string>> = {
  signin: "it needs a sign-in, so Mini can’t see whether it changes",
  unreadable: "its site doesn’t let Mini look at it by itself",
  restless: "it’s different every time it’s opened",
};
/** The notice for a page that keeps to its latest day after all. */
export const keepsDateWords = (name: string, why: BackWhy, until: number, now = Date.now()): string =>
  `${name} comes back ${snoozeLabel(until, now)}: ${CANNOT[why] ?? "Mini can’t tell whether it changes"}.`;

const quoted = (s: string, max: number): string => `“${(s.length <= max ? s : `${s.slice(0, max - 1).trimEnd()}…`).replace(/[“”]/g, '"')}”`;
/** The change to say in one line: the first that is still on the page. */
const leading = (b: SnoozeBack): BackChange | undefined => b.changes?.find((c) => c.kind !== "gone") ?? b.changes?.[0];
/** The notice for one page that is back because it changed: "Tickets changed: “Buy tickets”". */
export function changedWords(name: string, b: SnoozeBack): string {
  const c = leading(b);
  if (b.why === "gone") return `${name} is back: the page isn’t there any more.`;
  if (b.why === "moved") return `${name} is back: its address leads to another page now.`;
  if (b.why !== "changed" || !c) return `${name} is back`;
  return c.kind === "gone" ? `${name} no longer says ${quoted(c.text, 90)}` : `${name} changed: ${quoted(c.text, 90)}`;
}
/** The line over a page that is back (ui/SnoozeBack.tsx), when no single change is being shown. */
export function backLine(b: SnoozeBack): string {
  if (b.why === "changed") {
    const n = (b.changes?.length ?? 0) + (b.more ?? 0), c = leading(b);
    if (n > 1) return `${n} things changed while this page was away.`;
    return !c ? "This page changed while it was away." : c.kind === "gone" ? `This page no longer says ${quoted(c.text, 140)}` : `This page now says ${quoted(c.text, 140)}`;
  }
  if (b.why === "date") return "Mini saw no change, so this page is back on the day you chose.";
  if (b.why === "moved") return "This page’s address leads to another page now, so Mini brought it back.";
  if (b.why === "gone") return "There’s no page at this address any more, so Mini brought it back.";
  return b.why === "signin" ? "This page needs a sign-in now, so Mini can’t see whether it changed." : b.why === "restless" ? "This page is different every time it’s opened, so Mini can’t wait for a change." : "Mini can’t look at this page by itself, so it’s back.";
}
/** One change by itself, as the person steps through them. */
export const changeLine = (c: BackChange): string =>
  c.kind === "gone" ? `Gone: ${quoted(c.text, 140)}` : c.kind === "new" ? `New: ${quoted(c.text, 140)}` : `Now ${quoted(c.text, 100)}, was ${quoted(c.was ?? "", 60)}`;
/** What to look for in the page: the text of a change that is still there, without the mark of a cut. */
export const markText = (c: BackChange): string | null => (c.kind === "gone" ? null : c.text.replace(/…$/, ""));
