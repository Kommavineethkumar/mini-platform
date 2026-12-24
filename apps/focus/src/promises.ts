// "Finishing in this block": people who focus together may each say in a few words what they want to finish, and at the end how it
// went. The rules, without a page or a room.
//
// Which block people share is one key everyone in it can work out alone: the minute it is to end, and for an agreed time also the
// plan's tag. So each date of a plan that repeats is a block of its own, and so is a plan that was moved. A person who joins somebody
// "in focus" takes the key those people have already, else the minute they end. The key stays when somebody gives their own block
// more time, pauses it or leaves early.
//
// The team room is "focus-promises": one entry for each person and block, "<key>:<user id>", written by that person when they press
// Share, and again when they say how it went. Nothing about a block is there before that. Everyone in the place could read the room,
// and the page says so. Whose an entry is comes from the `by` the Portal recorded. A person's own Focus takes their entries away a
// day after the block was to end.
//
// Nothing here is counted, for a person or between people: who has shared nothing, or not answered, is simply not named.
import { cleanName, type FocusRow } from "./inFocus";
import { cleanWords, type PlanRow } from "./focusTogether";
import { BLOCK_MAX } from "./moreTime";

export const PROMISES_ROOM = "focus-promises";
const MINUTE = 60_000;
/** How long what came of a block stays. */
export const DAY_MS = 24 * 60 * MINUTE;
export const PROMISE_MAX = 80;
/** The most entries of one person's own that are kept. */
export const OWN_MAX = 12;
const BLOCKS_MAX = 12, NAME_MAX = 200;
/** An hour over the longest block, for a computer whose clock is off. */
const FARTHEST = (BLOCK_MAX + 60) * MINUTE;
const KEY = /^[1-9]\d{0,9}(\.[a-z0-9]{1,24})?$/;

export type How = "done" | "partly" | "not";
export const HOWS: readonly How[] = ["done", "partly", "not"];
export const HOW_WORDS: Record<How, string> = { done: "Finished", partly: "Partly", not: "Not this time" };
export interface PromiseValue { name: string; words: string; how?: How }
export interface PromiseEntry { id: string; by: string; at: number; value: PromiseValue; pending?: boolean }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const minuteOf = (ms: number) => Math.floor(ms / MINUTE);

/** What is sent and shown: one line, without the characters that turn the text round it. "" when nothing is left. */
export const promiseWords = (text: string): string => cleanWords(text, PROMISE_MAX);

/** For the room: why a value is not what somebody wants to finish, or null. */
export function promiseProblem(id: string, value: unknown): string | null {
  if (!KEY.test(id.split(":", 1)[0] ?? "")) return "id";
  if (!isObj(value)) return "not a promise";
  if (typeof value.name !== "string" || value.name.length > NAME_MAX) return "name";
  if (typeof value.words !== "string" || !value.words || promiseWords(value.words) !== value.words) return "words";
  return value.how === undefined || HOWS.includes(value.how as How) ? null : "how";
}

export const promiseId = (key: string, me: string): string => `${key}:${me}`;
export const promiseValue = (words: string, name: string, how?: How): PromiseValue =>
  ({ name: name.slice(0, NAME_MAX).replace(/[\uD800-\uDBFF]$/, ""), words: promiseWords(words), ...(how ? { how } : {}) });
const keyIn = (e: PromiseEntry) => e.id.split(":", 1)[0] ?? "";
/** When the block of this key was to end, in ms. */
export const endOfKey = (key: string): number => Number.parseInt(key, 10) * MINUTE;
export const planBlock = (row: Pick<PlanRow, "end" | "tag">): string => `${minuteOf(row.end)}.${row.tag}`;

/** Entries that are whole, and of no block that is over for a day or further off than one can be. */
const good = (entries: readonly PromiseEntry[], now: number) => entries.filter((e) => {
  const key = keyIn(e), left = endOfKey(key) - now;
  return e.id === promiseId(key, e.by) && left > -DAY_MS && left <= FARTHEST;
});

// ---------------------------------------------------------------- which block it is

type Plan = Pick<PlanRow, "tag" | "start" | "end" | "me" | "others">;
interface Around { entries: readonly PromiseEntry[]; plans: readonly Plan[]; now: number }

/** The block of the people on a line of "In focus now": the one they have already, else the minute they end. */
export function blockOf(row: Pick<FocusRow, "until" | "others">, { entries, plans, now }: Around): string {
  const them = new Set(row.others.map((o) => o.id));
  const theirs = good(entries, now).filter((e) => them.has(e.by) && !e.value.how && endOfKey(keyIn(e)) > now).map(keyIn).sort((a, b) => endOfKey(b) - endOfKey(a) || a.localeCompare(b))[0];
  if (theirs) return theirs;
  const plan = plans.find((p) => p.start <= now && minuteOf(p.end) === minuteOf(row.until) && p.others.some((o) => them.has(o.id)));
  return plan ? planBlock(plan) : String(minuteOf(row.until));
}

/**
 * The block that the person's own running one is part of though they did not press Join: that of a plan they are in, however it was
 * started, or the one of whoever joined them, which takes that they show when they focus. Null when they focus alone.
 */
export function foundBlock(o: Around & { began: number; end: number; rows: readonly FocusRow[]; showing: boolean; me: string }): string | null {
  // A block started from outside the page may end a minute to either side.
  const plan = o.plans.find((p) => p.me && o.began >= p.start - MINUTE && p.end > o.now && Math.abs(minuteOf(p.end) - minuteOf(o.end)) <= 1);
  if (plan) return planBlock(plan);
  if (!o.showing) return null;
  const at = minuteOf(o.end), row = o.rows.find((r) => r.me && r.others.length > 0 && minuteOf(r.until) === at);
  if (row) return blockOf(row, o);
  return good(o.entries, o.now).some((e) => e.by !== o.me && keyIn(e) === String(at)) ? String(at) : null;
}

// ---------------------------------------------------------------- the person's own blocks, kept on this computer

/**
 * One block that was shared. `began` is the block's own start, which nobody else is told; `place` the scope it was shared in; `words`
 * what they shared last; `skipped`: they were asked how it went and did not want to say; `off`: they cancelled it.
 */
export interface OwnBlock { began: string; place: string; key: string; words?: string; skipped?: true; off?: true }

export function parseBlocks(stored: unknown): readonly OwnBlock[] {
  return (Array.isArray(stored) ? stored : []).flatMap((b): OwnBlock[] => {
    if (!isObj(b) || typeof b.began !== "string" || typeof b.place !== "string" || typeof b.key !== "string" || !KEY.test(b.key)) return [];
    const words = typeof b.words === "string" ? promiseWords(b.words) : "";
    return [{ began: b.began, place: b.place, key: b.key, ...(words ? { words } : {}), ...(b.skipped === true ? { skipped: true as const } : {}), ...(b.off === true ? { off: true as const } : {}) }];
  }).slice(-BLOCKS_MAX);
}
export const BLOCKS = { key: "focus.promises.blocks", parse: parseBlocks, pack: (b: readonly OwnBlock[]): unknown => b };

/** One more. A block that is known stays in its place: two windows that show two projects would else take it from each other. */
export function withBlock(blocks: readonly OwnBlock[], b: OwnBlock, now: number): readonly OwnBlock[] {
  if (blocks.some((x) => x.began === b.began)) return blocks;
  return [...blocks.filter((x) => now - endOfKey(x.key) < DAY_MS), b].slice(-BLOCKS_MAX);
}
/** The same list back when nothing changes. */
export function changeBlock(blocks: readonly OwnBlock[], b: Pick<OwnBlock, "began" | "place">, to: { words?: string; skipped?: boolean; off?: boolean }): readonly OwnBlock[] {
  const was = blocks.find((x) => x.began === b.began && x.place === b.place);
  if (!was) return blocks;
  const words = to.words ?? was.words, skipped = to.skipped ?? was.skipped ?? false, off = to.off ?? was.off ?? false;
  if (words === was.words && skipped === !!was.skipped && off === !!was.off) return blocks;
  return blocks.map((x) => (x === was ? { began: x.began, place: x.place, key: x.key, ...(words ? { words } : {}), ...(skipped ? { skipped } : {}), ...(off ? { off } : {}) } : x));
}

// ---------------------------------------------------------------- what is shown

export interface PromiseLine { id: string; name: string; words: string; me: boolean; how?: How; /** Not at the Portal yet. */ waiting: boolean }

/** What the people of one block want to finish: the person first, then by name, so that no line moves when somebody answers. */
export function promiseLines(entries: readonly PromiseEntry[], key: string, me: string, now: number): PromiseLine[] {
  return good(entries, now).filter((e) => keyIn(e) === key)
    .map((e) => ({ id: e.by, name: cleanName(e.value.name), words: e.value.words, me: e.by === me, ...(e.value.how ? { how: e.value.how } : {}), waiting: e.pending === true }))
    .sort((a, b) => Number(b.me) - Number(a.me) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

/** Who said the same of how it went. Only answers that somebody gave. */
export interface CamePart { how: How; me: boolean; names: string[] }
export const cameOf = (lines: readonly PromiseLine[]): CamePart[] => HOWS.flatMap((how) => {
  const said = lines.filter((l) => l.how === how);
  return said.length ? [{ how, me: said.some((l) => l.me), names: said.filter((l) => !l.me).map((l) => l.name) }] : [];
});

/** The latest of the person's blocks here that somebody has said something of. */
export function lastCame(blocks: readonly OwnBlock[], entries: readonly PromiseEntry[], o: { place: string; me: string; now: number }): { end: number; parts: CamePart[] } | undefined {
  for (const b of [...blocks].sort((x, y) => endOfKey(y.key) - endOfKey(x.key))) {
    if (b.place !== o.place || b.off || o.now - endOfKey(b.key) >= DAY_MS) continue;
    const parts = cameOf(promiseLines(entries, b.key, o.me, o.now));
    if (parts.length) return { end: endOfKey(b.key), parts };
  }
  return undefined;
}

/** Entries of this person's own that their Focus takes away: a day over, or more than anybody needs. */
export function overPromises(entries: readonly PromiseEntry[], me: string, now: number): string[] {
  const own = entries.filter((e) => e.by === me && e.id === promiseId(keyIn(e), me) && !e.pending).sort((a, b) => endOfKey(keyIn(b)) - endOfKey(keyIn(a)));
  return own.filter((e, i) => i >= OWN_MAX || now - endOfKey(keyIn(e)) >= DAY_MS).map((e) => e.id);
}

/** What the block is called, when that says something of what the person wants to finish: a name Focus gave it does not. */
export function titleToShare(title: string, given: readonly string[]): string {
  const words = promiseWords(title);
  return !words || /^Focus (with .+|together|block)$/.test(words) || given.some((g) => promiseWords(g) === words) ? "" : words;
}
