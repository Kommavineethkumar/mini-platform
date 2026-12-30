// What people say under a shared check-in: replies, and which of its blockers became tasks. Both live in the project's shared
// room "replies" (this app's own, one for each project). Pure: useTalk.ts keeps the room and Talk.tsx draws it.
//
// Whose an entry is comes from the user id the Portal recorded with it (`by`), never from anything written inside it. The name
// inside is only what to call them when the project's people do not have that id any more.
import { bareLine, parseCheckin, sameWords, type Entry } from "./checkinBody";
import type { Update } from "./core";

export const ROOM = "replies";
/** The most characters in one reply. */
export const REPLY_MAX = 2000;
const NAME_MAX = 80, WORDS_MAX = 400, TITLE_MAX = 200, ID_MAX = 200;

/** `on` is the check-in's id. `at`: when a reply that was deleted and put back was first written (the Portal's time). */
export interface ReplyValue { kind: "reply"; on: string; text: string; name: string; at?: number }
/** `words`: the blocker, as sameWords() reads it. `making` holds the place while the task is made; `made` names it. */
export type TaskValue = { kind: "task"; on: string; words: string; name: string } & ({ state: "making" } | { state: "made"; task: string; title: string });
export type TalkValue = ReplyValue | TaskValue;
export interface TalkEntry { id: string; value: TalkValue; seq: number; by: string; at: number; pending?: true }

const text = (v: unknown, max: number, min = 1): v is string => typeof v === "string" && v.trim().length >= min && v.length <= max;

/** Why a value cannot be kept, or null. What does not fit is refused on the way out and left out on the way in. */
export function talkProblem(id: string, value: unknown): string | null {
  const v = value as Partial<Record<string, unknown>> | null;
  if (!v || typeof v !== "object" || !text(v.on, ID_MAX) || !text(v.name, NAME_MAX, 0)) return "not a reply";
  if (v.kind === "reply") {
    if (!id.startsWith("r:") || !text(v.text, REPLY_MAX)) return "a reply needs its words";
    return v.at === undefined || (typeof v.at === "number" && Number.isFinite(v.at)) ? null : "a reply needs a real time";
  }
  if (v.kind !== "task" || !text(v.words, WORDS_MAX) || id !== taskKey(v.on, v.words)) return "not a blocker’s task";
  return v.state === "making" || (v.state === "made" && text(v.task, ID_MAX) && text(v.title, TITLE_MAX)) ? null : "a task needs its title";
}

/** 53 bits of a string, enough to tell the blockers of one project apart. */
export function hash(s: string): string {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}
/** One id for one blocker of one check-in, the same for everyone, so two people who press at once meet in the same entry. */
export const taskKey = (on: string, words: string): string => `t:${on}:${hash(words)}`;
export const newReplyKey = (): string => `r:${crypto.randomUUID()}`;

/** Never ends in half a character. */
const cut = (s: string, max: number): string => s.slice(0, max).replace(/[\uD800-\uDBFF]$/, "");
export const nameToKeep = (name: string | undefined): string => cut((name ?? "").replace(/\s+/g, " ").trim(), NAME_MAX);

export interface Blocker { key: string; words: string; text: string; more: string[] }
/** The blockers a check-in lists, each once; none for a post in another form. */
export function blockersOf(u: Pick<Update, "id" | "body">): Blocker[] {
  return (parseCheckin(u.body)?.blockers ?? []).map((b: Entry) => {
    const words = cut(sameWords(b.text), WORDS_MAX);
    return { key: taskKey(u.id, words), words, text: bareLine(b.text), more: b.more };
  });
}

/** What the Board is given: the blocker as the title, and what did not fit, the lines under it and where it came from as notes. */
export function taskInput(blocker: Pick<Blocker, "text" | "more">, who: string, day: string): { title: string; notes: string } {
  const line = blocker.text.replace(/\s+/g, " ").trim(), long = line.length > TITLE_MAX;
  const said = [...(long ? [line] : []), ...blocker.more];
  return {
    title: long ? `${cut(line, TITLE_MAX - 1).trimEnd()}…` : line,
    notes: [...said, ...(said.length ? [""] : []), `A blocker from ${who ? `${who}’s` : "a"} check-in on ${day}.`].join("\n"),
  };
}

/** `at`: when it was written, to show. `sent`: when the room got it, to tell what is new. */
export interface Reply { id: string; text: string; by: string; name: string; at: number; sent: number; mine: boolean; waiting: boolean }
export type BlockerTask = { state: "made"; key: string; words: string; task: string; title: string; /** When it was linked here. */ at: number } | { state: "making"; key: string; words: string; name: string; mine: boolean };
export interface Thread { replies: Reply[]; tasks: BlockerTask[] }

/** How long a blocker stays taken by someone whose task never came (they closed Mini in the middle of it). */
export const MAKING_MS = 2 * 60_000;
/** Whether the place is free again. The Board is asked for the task first, so one that was made after all is linked, not made twice. */
export const abandoned = (e: Pick<TalkEntry, "value" | "at">, now: number): boolean => e.value.kind === "task" && e.value.state === "making" && now - e.at >= MAKING_MS;

/** The room's entries by check-in, replies oldest first. `nameOf`: what the project calls a user id, when it knows them. */
export function threads(entries: readonly TalkEntry[], me: string, nameOf: (id: string) => string | undefined, now: number): Map<string, Thread> {
  const out = new Map<string, Thread>();
  for (const e of entries) {
    const v = e.value, thread = out.get(v.on) ?? { replies: [], tasks: [] };
    const mine = e.by === me, name = nameOf(e.by) || v.name || "Someone";
    if (v.kind === "reply") thread.replies.push({ id: e.id, text: v.text, by: e.by, name, mine, sent: e.at, at: v.at !== undefined && v.at < e.at ? v.at : e.at, waiting: e.pending === true });
    else if (v.state === "made") thread.tasks.push({ state: "made", key: e.id, words: v.words, task: v.task, title: v.title, at: e.at });
    else if (!abandoned(e, now)) thread.tasks.push({ state: "making", key: e.id, words: v.words, name, mine });
    out.set(v.on, thread);
  }
  for (const t of out.values()) t.replies.sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
  return out;
}

// ------------------------------------------------------------------ what is new to this person

/** Up to when each check-in's replies were read here, in the Portal's time. `from` stands for a check-in that was never opened. */
export interface Seen { from: number; at: Record<string, number> }
/** Someone who opens replies here for the first time is shown the last week's as new, and not every one there ever was. */
const FIRST_LOOK_MS = 7 * 86_400_000;
const SEEN_MAX = 200;

export function readSeen(saved: unknown, now: number): Seen {
  const s = saved as { from?: unknown; at?: unknown } | null | undefined;
  const at = s?.at && typeof s.at === "object" && !Array.isArray(s.at) ? Object.entries(s.at).filter((x): x is [string, number] => typeof x[1] === "number" && Number.isFinite(x[1])) : [];
  return { from: typeof s?.from === "number" && Number.isFinite(s.from) ? s.from : now - FIRST_LOOK_MS, at: Object.fromEntries(at) };
}
export const seenTo = (seen: Seen, on: string): number => seen.at[on] ?? seen.from;
export const isNew = (r: Reply, to: number): boolean => !r.mine && r.sent > to;

/** With one more check-in read. Two windows can both have read something, so the later time wins; the oldest are let go past a limit. */
export function withSeen(seen: Seen, other: Seen, on: string, to: number): Seen {
  const at = new Map(Object.entries(seen.at));
  for (const [id, t] of [...Object.entries(other.at), [on, to] as const]) at.set(id, Math.max(t, at.get(id) ?? 0));
  const kept = [...at].sort((a, b) => b[1] - a[1]), dropped = kept.slice(SEEN_MAX);
  return { from: Math.max(Math.min(seen.from, other.from), ...dropped.map(([, t]) => t)), at: Object.fromEntries(kept.slice(0, SEEN_MAX)) };
}

// ------------------------------------------------------------------ keeping the room from filling up

/**
 * How long something under a check-in that has left the list is kept. The calendar still goes back to that check-in with all that was
 * said of it, so nothing goes while the room is less than half full. Then it goes after a month, and near the limit after a day.
 */
const KEEP_MS = 30 * 86_400_000, KEEP_FULL_MS = 86_400_000;
export const keepFor = (entries: number, limit: number): number => entries >= limit * 0.9 ? KEEP_FULL_MS : entries >= limit / 2 ? KEEP_MS : Infinity;

/**
 * My own entries that make room by going: their check-in has left the list. Never anyone else's. The day's grace is for a check-in
 * that was posted since the list was last read.
 */
export function outdated(entries: readonly TalkEntry[], me: string, feed: readonly Pick<Update, "id">[], now: number, limit: number): string[] {
  const listed = new Set(feed.map(u => u.id)), keep = keepFor(entries.length, limit);
  return entries.filter(e => e.by === me && !e.pending && !listed.has(e.value.on) && now - e.at > keep).map(e => e.id);
}
