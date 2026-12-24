// The home page's model: what the first empty pane (frame/Home.tsx) shows besides the apps. Pure: no signals, no DOM, no
// storage. Everything on the page is something Mini already lists elsewhere, so nothing here is made up or fetched for it:
//   Right now     requests waiting for an answer, rows that wait on the person, rows whose time is now or about to be (a live
//                 session), runs that stopped early, chats and sessions that finished and were not looked at since, then
//                 runs, sessions and items at work
//   Pick up …     the tabs, chats, notes and sessions the sidebar lists, most recent first, then views closed lately
// Private and redacted rows are never read. A section with nothing in it is not drawn.
import type { ApprovalRequest } from "@mini/types";
import { attentionOf, EMPTY_LEDGER, requestRowKeys } from "./attention";
import type { EmptyRecent } from "./resumeModel";
import { leftOffAt, rowSubtitle, rowWhen, timesOf } from "./rowTime";
import { dayPart, domainOf, isSnoozed, keyOf, timeOf, type SbEntry } from "./sidebarModel";

/** "Good morning". Night counts as evening: nobody is greeted with "Good night" on the way in. */
export function greeting(t: number): string {
  const part = dayPart(t);
  return part === "morning" ? "Good morning" : part === "afternoon" ? "Good afternoon" : "Good evening";
}

/** A name longer than this would crowd the heading, so the greeting stands alone. */
export const NAME_MAX = 32;
/** The greeting with the account's name. No name, an address in place of one, or a very long one: the greeting alone. */
export function greetingLine(t: number, name?: string | null): string {
  const n = name?.trim();
  return n && n.length <= NAME_MAX && !n.includes("@") ? `${greeting(t)}, ${n}` : greeting(t);
}

/** `stopped`: a run that ended before it was done, which its app keeps to be resumed or dropped. */
export type EntryRowKind = "needs" | "stopped" | "done" | "working";
/** What such a row is doing, in words. */
export const STATE_WORDS: Record<EntryRowKind, string> = { needs: "Waiting on you", stopped: "Stopped early", done: "Finished", working: "Working" };
/** `live`: its time is now. `soon`: it is about to start (`SOON_MS`). */
export type TimedRowKind = "live" | "soon";
/** `at`: when it ends if it is on, when it starts if it is not. `words`: "12 min left", "In 5 min". */
export interface TimedRow { kind: TimedRowKind; key: string; entry: SbEntry; at: number; words: string }
export type NowRow =
  | { kind: "request"; key: string; request: ApprovalRequest; at: number }
  | { kind: EntryRowKind; key: string; entry: SbEntry; at: number }
  | TimedRow;

/** Rows of "Right now" in sight before "Show more". */
export const NOW_SHOWN = 4;

export interface NowList {
  rows: NowRow[];
  /** Keys of every sidebar row this list stands for, with the chats its runs belong to, so nothing is on the page twice. */
  covers: ReadonlySet<string>;
}

/**
 * Which part of "Right now" a row belongs to, or null. `attentionOf` says what waits and what works; the rest is read from the
 * marks the apps publish: `unread` on a run means it stopped early (the Agent's "Interrupted"), and on a chat or a session that
 * it finished while nobody looked. On a tab or an item `unread` can be anything, so it says nothing here. An item that loads is
 * its app at work on it (an app being built).
 */
function rowKind(e: SbEntry, asked: ReadonlySet<string>): EntryRowKind | null {
  const cls = attentionOf(e, EMPTY_LEDGER, asked).cls;
  if (cls === "needs" || cls === "working") return cls;
  if (e.kind === "item" && e.state?.loading) return "working";
  if (!e.state?.unread) return null;
  return e.kind === "run" ? "stopped" : e.kind === "chat" || e.kind === "session" ? "done" : null;
}

/** The row of something with a set time that is on or about to start. Null for any other, and while it is snoozed: put off is put off. */
function timedRow(e: SbEntry, now: number): TimedRow | null {
  const when = rowWhen(e, now), t = timesOf(e);
  if (!when || !t || isSnoozed(e, now)) return null;
  if (when.phase === "now") return { kind: "live", key: keyOf(e), entry: e, at: t.end, words: when.left ?? when.words };
  return when.phase === "soon" ? { kind: "soon", key: keyOf(e), entry: e, at: t.start, words: when.words } : null;
}

/**
 * What is going on: every request still waiting (longest first), then the rows that wait on the person without a request of
 * their own, what is on now (the first to end on top) and what is about to start (the first to start on top), then what
 * stopped early, what finished unseen and what is at work, each newest first. A run stands for the chat it belongs to, so one
 * piece of work is one row. `onScreen`: the apps with a view on screen.
 */
export function nowRows(entries: readonly SbEntry[], requests: readonly ApprovalRequest[], now: number, onScreen: ReadonlySet<string> = new Set()): NowList {
  const open = requests.filter((r) => r.status === "pending" && !(r.expiresAt && r.expiresAt <= now));
  const asked = requestRowKeys(open, entries, now);
  const part: Record<EntryRowKind, NowRow[]> = { needs: [], stopped: [], done: [], working: [] };
  const timed: Record<TimedRowKind, TimedRow[]> = { live: [], soon: [] };
  const parents = new Set<string>(), covers = new Set<string>();
  for (const e of entries) {
    if (e.private || e.redacted) continue;
    const kind = rowKind(e, asked);
    const when = kind === "needs" ? null : timedRow(e, now);
    if (when) {
      covers.add(when.key);
      // Open in the pane beside this page, the person is in it already: "Join" would be no news, and a second way to what they
      // see. It is covered all the same, so it does not turn up lower on the page instead. An app that closed may have left its
      // `active` mark behind, so the app has to be on screen too.
      if (!(e.state?.active && onScreen.has(e.appId))) timed[when.kind].push(when);
      continue;
    }
    if (!kind) continue;
    if (e.parentId) parents.add(keyOf({ appId: e.appId, id: e.parentId }));
    const key = keyOf(e);
    covers.add(key);
    if (asked.has(key)) continue; // its request is already a row, and says what is asked
    part[kind].push({ kind, key, entry: e, at: timeOf(e) ?? 0 });
  }
  const own = (r: NowRow) => !parents.has(r.key);
  const newest = (a: NowRow, b: NowRow) => b.at - a.at;
  const rows = [
    ...open.map((r): NowRow => ({ kind: "request", key: `request/${r.id}`, request: r, at: r.createdAt })).sort((a, b) => a.at - b.at),
    ...part.needs.filter(own).sort(newest),
    ...[timed.live, timed.soon].flatMap((rows) => rows.sort((a, b) => a.at - b.at)),
    ...[part.stopped, part.done, part.working].flatMap((rows) => rows.filter(own).sort(newest)),
  ];
  for (const p of parents) covers.add(p);
  return { rows, covers };
}

/** What a row says it is doing, when it says more than its state already does: a run's step ("Reading 3 pages"), "Building". */
export function entryDoing(e: SbEntry, clock: { readonly value: number } = { value: Date.now() }): string {
  const words = (e.kind === "run" ? e.title : rowSubtitle(e, clock)).trim();
  return e.kind === "run" && !e.subtitle?.trim() ? "" : words.replace(/(…|\.\.\.)$/, "") === "Working" ? "" : words;
}

/** What a row is about. A run's title says its state ("Working…"); what it was asked is its second line. */
export const entryTitle = (e: SbEntry): string => (e.kind === "run" && e.subtitle?.trim()) || e.title.trim();

export type RecentRow =
  | { kind: "entry"; key: string; title: string; where: string; /** What it came to, in its app's words (`about.line`): "3 decided, 5 actions". */ came?: string; at?: number; entry: SbEntry }
  | { kind: "view"; key: string; title: string; view: EmptyRecent };

/** Rows of "Pick up where you left off": three pairs. */
export const RECENT_MAX = 6;
/** One app takes at most this many of them while another has something to show. */
export const RECENT_PER_APP = 3;

/** The Browser's empty new tab: nothing was left off there. */
const blankTab = (e: SbEntry): boolean => e.kind === "tab" && /^mini:\/\/newtab\b/.test(e.url ?? "");

/**
 * What to go back to: the sidebar's rows, most recent first (`leftOffAt`: what had a set time counts from its end, and is not here
 * before it starts), leaving out what "Right now" stands for (`skip`), snoozed rows, new tabs and
 * runs (a run is work, not a place). A busy app keeps `RECENT_PER_APP` places until the others have had theirs. Views closed
 * lately, of apps not in the list already, come after the rows that have a time.
 */
export function recentRows(
  entries: readonly SbEntry[], closed: readonly EmptyRecent[], skip: ReadonlySet<string>, now: number,
  appName: (appId: string) => string, max = RECENT_MAX,
): RecentRow[] {
  const newest = (a: SbEntry, b: SbEntry) => (leftOffAt(b, now) ?? 0) - (leftOffAt(a, now) ?? 0);
  const rows = entries
    .filter((e) => e.kind !== "run" && !e.private && !e.redacted && !blankTab(e) && !!e.title.trim() && leftOffAt(e, now) !== undefined && !isSnoozed(e, now) && !skip.has(keyOf(e)))
    .sort(newest);
  const count = new Map<string, number>();
  const first: SbEntry[] = [], rest: SbEntry[] = [];
  for (const e of rows) {
    const n = count.get(e.appId) ?? 0;
    count.set(e.appId, n + 1);
    (n < RECENT_PER_APP ? first : rest).push(e);
  }
  const views = closed.filter((v) => !count.has(v.appId)).slice(0, Math.max(0, max - first.length));
  const picked = [...first.slice(0, max), ...rest.slice(0, Math.max(0, max - first.length - views.length))];
  return [
    ...picked.sort(newest).map((e): RecentRow => ({
      kind: "entry", key: keyOf(e), title: e.title.trim(), where: (e.kind === "tab" && domainOf(e.url)) || appName(e.appId), ...(e.about?.line?.trim() ? { came: e.about.line.trim() } : {}), at: leftOffAt(e, now), entry: e,
    })),
    ...views.map((v): RecentRow => ({ kind: "view", key: `${v.appId}/${v.viewId}`, title: v.name, view: v })),
  ];
}

/** Where something the arrow keys can reach sits on the page. */
export interface Spot { left: number; right: number; top: number; bottom: number }

/**
 * The stop an arrow key goes to, by where things are on the screen: Up and Down take the nearest line and the stop closest
 * to this one's middle, Left and Right stay on the line. Null at an edge, or for any other key.
 */
export function nextStop(spots: readonly Spot[], at: number, key: string): number | null {
  const from = spots[at];
  if (!from) return null;
  const mid = (s: Spot) => (s.left + s.right) / 2;
  const down = key === "ArrowDown", right = key === "ArrowRight";
  let best: number | null = null;
  if (down || key === "ArrowUp") {
    const gap = (s: Spot) => (down ? s.top - from.bottom : from.top - s.bottom);
    let near = Number.POSITIVE_INFINITY;
    for (const s of spots) if (gap(s) > -1) near = Math.min(near, gap(s));
    spots.forEach((s, i) => {
      if (gap(s) > -1 && gap(s) - near < 4 && (best === null || Math.abs(mid(s) - mid(from)) < Math.abs(mid(spots[best] as Spot) - mid(from)))) best = i;
    });
  } else if (right || key === "ArrowLeft") {
    spots.forEach((s, i) => {
      if (i === at || s.top >= from.bottom || s.bottom <= from.top) return;
      const ahead = right ? mid(s) > mid(from) : mid(s) < mid(from);
      if (ahead && (best === null || Math.abs(mid(s) - mid(from)) < Math.abs(mid(spots[best] as Spot) - mid(from)))) best = i;
    });
  }
  return best;
}
