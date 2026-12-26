// Since you last looked: what the others' check-ins say that this person has not seen yet, in one line and as places to go to. Pure:
// useCatchUp.ts keeps when they last looked and CatchUpLine.tsx draws the line and the walk.
//
// What is kept is how far the check-ins and the list of what is in the way had got, by the Portal's own times and not by this
// computer's clock. That is this device's own business, for each person and project, and nobody else is told. The person's own
// check-ins and what they cleared themselves are never news, and neither are posts that Mini makes by itself (`written`).
import type { Update } from "./core";
import { dayWords, localDay } from "./days";
import { clearedId, shortText, wayKey, type OpenBlocker, type RoomEntry } from "./openBlockers";
import { timeAgo } from "./recent";
import { blockersOf } from "./replies";
import { listNames, written } from "./round";

/** `at`: when they looked, on this device's clock, for the words. `to`, `cleared`: the newest check-in and the newest cleared blocker that were there. */
export interface Look { v: 1; at: number; to: number; cleared: number }

/** The page out of sight, or in sight and untouched, for this long: the next look is a new visit. */
export const HIDDEN_MS = 60_000, AWAY_MS = 15 * 60_000;

const time = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;
/** What was kept, or null when it is not what this file writes: then it is a first visit. */
export function readLook(saved: unknown): Look | null {
  const s = saved as Partial<Look> | null | undefined;
  return s && typeof s === "object" && s.v === 1 && time(s.at) && time(s.to) && time(s.cleared) ? { v: 1, at: s.at, to: s.to, cleared: s.cleared } : null;
}
/** Two windows can both have shown something: the later of each counts. */
export const further = (a: Look, b: Look | null): Look => b ? { v: 1, at: Math.max(a.at, b.at), to: Math.max(a.to, b.to), cleared: Math.max(a.cleared, b.cleared) } : a;

const newest = (all: readonly number[]): number => all.reduce((m, t) => Math.max(m, t), 0);
export const lookNow = (feed: readonly Update[], entries: readonly RoomEntry[], now: number): Look =>
  ({ v: 1, at: now, to: newest(feed.map(u => u.createdAt)), cleared: newest(entries.filter(e => e.value.kind === "cleared" && !e.pending).map(e => e.at)) });

/** One check-in to go to. `fresh`: it came since. Else something that it lists was cleared since. */
export interface Stop { id: string; name: string; at: number; fresh: boolean; inTheWay: number; cleared: string[] }
export interface News { names: string[]; inTheWay: number; cleared: number; /** As they stand in the list, the newest first. */ stops: Stop[] }
export interface CatchUpInput {
  feed: readonly Update[]; me: string;
  /** What is in the way, and the entries it goes by. Null while they cannot be read: then neither is spoken of. */
  way: { open: readonly OpenBlocker[]; entries: readonly RoomEntry[] } | null;
  /** What came after `since` and was there by `until`. */
  since: Look; until: Look;
}

/** What is new, as it is now: a check-in that was deleted meanwhile, or a blocker that was cleared, is counted no more. Null when nothing is. */
export function catchUp({ feed, me, way, since, until }: CatchUpInput): News | null {
  const others = written(feed, -Infinity).filter(u => u.who !== me).reverse(), stops = new Map<string, Stop>(), names: string[] = [], seen = new Set<string>();
  const stop = (u: Update, fresh: boolean): Stop => {
    const s = stops.get(u.id) ?? { id: u.id, name: u.author?.name.trim() || "Someone", at: u.createdAt, fresh, inTheWay: 0, cleared: [] };
    stops.set(u.id, s);
    return s;
  };
  for (const u of others) {
    if (u.createdAt <= since.to || u.createdAt > until.to) continue;
    const s = stop(u, true);
    // Only a person's latest check-in says what is in their way now.
    s.inTheWay = way?.open.filter(b => b.updates[0] === u.id).length ?? 0;
    if (!seen.has(u.who)) { seen.add(u.who); names.push(s.name); }
  }
  const open = new Set(way?.open.map(b => b.key));
  for (const e of way?.entries ?? []) {
    const { kind, who, words } = e.value, key = wayKey(who, words);
    if (kind !== "cleared" || e.pending || e.id !== clearedId(key) || e.by !== who || who === me || open.has(key) || e.at <= since.cleared || e.at > until.cleared) continue;
    for (const u of others) {
      const b = u.who === who && u.createdAt <= e.at && blockersOf(u).find(x => x.words === words);
      if (b) { stop(u, false).cleared.push(shortText(b.text)); break; }
    }
  }
  if (!stops.size) return null;
  const all = [...stops.values()].sort((a, b) => b.at - a.at);
  return { names, inTheWay: all.reduce((n, s) => n + s.inTheWay, 0), cleared: all.reduce((n, s) => n + s.cleared.length, 0), stops: all };
}

const things = (n: number): string => `${n} ${n === 1 ? "thing" : "things"}`;
/** "3:40 PM" today, else "yesterday", "Tuesday" or "3 Nov". */
export const sinceWhen = (at: number, now: number): string => localDay(at) >= localDay(now) ? new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) : dayWords(at, now);
/** "Since Tuesday: Ben and Cy checked in, 2 things are in the way, 1 was cleared." */
export function newsLine(n: News, at: number, now: number): string {
  const parts = [
    n.names.length ? `${listNames(n.names)} checked in` : "",
    n.inTheWay ? `${things(n.inTheWay)} ${n.inTheWay === 1 ? "is" : "are"} in the way` : "",
    n.cleared ? `${n.inTheWay ? n.cleared : things(n.cleared)} ${n.cleared === 1 ? "was" : "were"} cleared` : "",
  ];
  return `Since ${sinceWhen(at, now)}: ${parts.filter(Boolean).join(", ")}.`;
}
/** What one stop has: "2 hours ago, 1 thing in the way, cleared “API keys”". */
export function stopWords(s: Stop, now: number): string {
  const words = [timeAgo(s.at, now), s.inTheWay ? `${things(s.inTheWay)} in the way` : "", s.cleared.length ? `cleared ${s.cleared.map(c => `“${c}”`).join(", ")}` : ""];
  return words.filter(Boolean).join(", ");
}
