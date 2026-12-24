// A poll: one question for everybody in a workspace or project, about nothing that is open (docs/design/collaboration-framework.md,
// "A poll for everyone"). It is counted as a question in an item's discussion is (itemQuestion.ts), and lives in the core room `asked`:
// one entry for the question, written by whoever asks, one for each person who picked, written by that person, and one for each task
// somebody made of what came out.
//
// Nothing is taken from what an entry says of others: a poll counts only when the Portal's stamp of who wrote it is the person its id
// names, and so does a pick. A pick is also for the words it was given to: change them, and it is not counted any more.
import type { CoreEntry, CoreOp } from "./coreRoom";
import { ID, time, viaName } from "./discussionIndex";
import { goalLine } from "./teamGoals";
import { ANSWERS_MAX, OPEN_MS, QUESTION_MAX, parsePickSlot, pickId, readyQuestion, tallyOf, type AskedBy, type Question, type Slot, type Tally } from "./itemQuestion";

/** Open polls in one place. More than this and nobody answers any. */
export const POLLS_MAX = 5;
/** A closed poll can be read for this long, and is taken out when somebody asks the next one. */
export const KEEP_MS = 30 * 86_400_000;
/** Closed ones that can be read at one time: the room has a most it can hold, and every person here writes in every poll. */
export const POLLS_KEPT = 30;
/** One that was asked too long ago closes in the moment it is opened. */
export const canReopen = (p: Pick<Poll, "asked">, now: number): boolean => now - p.asked < OPEN_MS;

export interface Poll {
  /** The entry it is kept in. */
  key: string;
  id: string;
  /** Who asks: the Portal's word. Their name is theirs. */
  by: string; byName: string;
  asked: number;
  question: Question;
  until?: number;
  closed?: { people: number };
  /** The agent that asked it for them, when one did. */
  via?: string;
  seq: number; at: number;
  value: unknown;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const whole = (v: unknown, max: number): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0 && v <= max;

export const pollKey = (id: string, user: string): string => `poll:${id}:${user}`;
export interface PollWords { question: Question; byName: string; asked: number; until?: number; closed?: { people: number }; via?: string }
export const pollValue = (p: PollWords): Record<string, unknown> => ({
  v: 1, text: p.question.text, answers: p.question.answers, ...(p.question.several ? { several: true } : {}), name: p.byName, asked: p.asked,
  ...(p.until ? { until: p.until } : {}), ...(p.closed ? { closed: p.closed.people } : {}), ...(p.via ? { via: p.via } : {}),
});

export function parsePoll(e: CoreEntry): Poll | null {
  const v = e.value, [kind, id, user, more] = e.id.split(":");
  if (kind !== "poll" || more !== undefined || !id || !ID.test(id) || user !== e.by || !ID.test(e.by) || !isObj(v) || v.v !== 1 || typeof v.text !== "string" || !Array.isArray(v.answers) || v.answers.length > ANSWERS_MAX || v.answers.some((a) => typeof a !== "string")) return null;
  const ready = readyQuestion(goalLine(v.text, QUESTION_MAX), v.answers as string[], v.several === true), at = time(e.at) ?? 0;
  if (!("question" in ready) || ready.question.answers.length !== v.answers.length) return null;
  const via = viaName(v.via);
  return {
    key: e.id, id, by: e.by, byName: viaName(v.name) ?? "A teammate", asked: Math.min(time(v.asked) ?? at, at), question: ready.question, seq: e.seq, at, value: v,
    ...(whole(v.until, 8.64e15) ? { until: v.until } : {}), ...(v.closed === 0 || whole(v.closed, 1e6) ? { closed: { people: v.closed } } : {}), ...(via ? { via } : {}),
  };
}

/** A short word for the question as it stands (FNV-1a, twice). It only has to change when the words do. */
function wordsOf(q: Question): string {
  let a = 0x811c9dc5, b = 0x01000193;
  for (const c of JSON.stringify([q.text, q.answers, q.several])) { const n = c.codePointAt(0) ?? 0; a = Math.imul(a ^ n, 0x01000193); b = Math.imul(b ^ (n + 7), 0x5bd1e995); }
  return `${(a >>> 0).toString(36)}-${(b >>> 0).toString(36)}`;
}
/** A poll as the count reads a question: what a pick has to be for is its words. */
export const askedBy = (p: Pick<Poll, "id" | "by" | "asked" | "question">): AskedBy => ({ id: p.id, conversation: `poll.${p.by}.${wordsOf(p.question)}`.slice(-128), from: `user:${p.by}`, at: p.asked });

export const pollPickId = (p: Pick<Poll, "id">, user: string): string => pickId(p.id, user);
export const pollPickValue = (p: Pick<Poll, "id" | "by" | "asked" | "question">, picks: readonly number[], via?: string): Record<string, unknown> =>
  ({ v: 1, conversation: askedBy(p).conversation, place: 1, picks, ...(via ? { via } : {}) });

/** A task made of what came out. How it stands is the Board's to say. */
export interface Made { key: string; by: string; at: number; task: string; title: string }
export const madeKey = (poll: string, user: string, id: string): string => `made:${poll}:${user}:${id}`;
export const madeValue = (m: { task: string; title: string }): Record<string, unknown> => ({ v: 1, task: m.task, title: goalLine(m.title, 200) });
function parseMade(e: CoreEntry): (Made & { poll: string }) | null {
  const [kind, poll, user, id, more] = e.id.split(":"), v = e.value;
  if (kind !== "made" || more !== undefined || !poll || !id || !ID.test(poll) || !ID.test(id) || user !== e.by || !isObj(v) || v.v !== 1 || typeof v.task !== "string" || !ID.test(v.task)) return null;
  const title = goalLine(v.title, 200);
  return title ? { key: e.id, poll, by: e.by, at: time(e.at) ?? 0, task: v.task, title } : null;
}

export interface Counted { poll: Poll; tally: Tally; /** When it closed, for one that has. */ ended?: number; /** Tasks made of it, the first one first. */ made?: Made[] }
const askSlot = (p: Poll): Slot => ({ id: p.key, seq: p.seq, by: p.by, at: p.at, kind: "ask", message: p.id, conversation: askedBy(p).conversation, place: 1, ...(p.closed ? { closed: p.closed } : {}), ...(p.until ? { until: p.until } : {}) });
export function countPoll(p: Poll, picks: readonly Slot[], now: number): Counted {
  const tally = tallyOf(askedBy(p), p.question, [askSlot(p), ...picks], now);
  return { poll: p, tally, ...(tally.open ? {} : { ended: p.closed ? p.at : tally.until ?? p.asked + OPEN_MS }) };
}

/** Is this one of the entries of a poll? The room holds other things that were asked, too. */
const isPick = (e: CoreEntry): boolean => e.id.startsWith("pick:");
export const isPollEntry = (id: string): boolean => /^(?:poll|pick|made):/.test(id);
const MADE_MAX = 5;

export interface Polls { open: Counted[]; /** Closed, and not too long ago to read. The last one first. */ over: Counted[] }
const latest = (a: Counted, b: Counted): number => (b.ended ?? 0) - (a.ended ?? 0);
const readable = (c: Counted, now: number): boolean => c.ended !== undefined && now - c.ended < KEEP_MS;
function countAll(all: readonly CoreEntry[], now: number): Counted[] {
  const picks = all.filter(isPick).map(parsePickSlot);
  return all.flatMap((e) => parsePoll(e) ?? []).map((p) => countPoll(p, picks, now));
}
export function pollsOf(entries: Iterable<CoreEntry>, now: number): Polls {
  const all = [...entries], polls = countAll(all, now);
  const made = all.flatMap((e) => parseMade(e) ?? []).sort((a, b) => a.at - b.at || (a.key < b.key ? -1 : 1));
  if (made.length) for (const c of polls) { const of = made.filter((m) => m.poll === c.poll.id).slice(0, MADE_MAX); if (of.length) c.made = of; }
  return {
    open: polls.filter((c) => c.tally.open).sort((a, b) => b.poll.asked - a.poll.asked || (a.poll.key < b.poll.key ? -1 : 1)),
    over: polls.filter((c) => readable(c, now)).sort(latest).slice(0, POLLS_KEPT),
  };
}

const del = (e: { id: string; seq: number }): CoreOp => ({ op: "del", id: e.id, ifSeq: e.seq });
/**
 * What goes when somebody asks: polls nobody reads any more with their picks and tasks, and what is none of those. The picks and tasks
 * of a poll that is not there wait until none can be of an open one: whoever took it out may be about to undo that. One that a full
 * list left out goes at once when `me` asked it, and else once it is old: the Portal keeps to the same.
 */
export function tidyPolls(entries: Iterable<CoreEntry>, now: number, me: string): CoreOp[] {
  const all = [...entries].filter((e) => isPollEntry(e.id)), polls = countAll(all, now), over = polls.filter((c) => readable(c, now)).sort(latest);
  const kept = [...polls.filter((c) => c.tally.open), ...over.filter((c, i) => i < POLLS_KEPT || c.poll.by !== me)], keys = new Set(kept.map((c) => c.poll.key)), ids = new Set(kept.map((c) => c.poll.id));
  const there = new Set(all.flatMap((e) => (e.id.startsWith("poll:") ? [e.id.split(":")[1]] : [])));
  const goes = (e: CoreEntry, id: string) => !ids.has(id) && (there.has(id) || (isPick(e) && parsePickSlot(e).kind === "unusable") || now - e.at >= OPEN_MS);
  return all.filter((e) => (e.id.startsWith("poll:") ? !keys.has(e.id) : goes(e, e.id.split(":")[1]))).map(del);
}
/** What came after a poll closed and never counted: it goes before the poll is opened again, or it would count then. What would not count then either stays. */
export function lateWith(p: Poll, entries: Iterable<CoreEntry>, now: number): CoreOp[] {
  const picks = [...entries].filter((e) => isPick(e) && e.id.split(":")[1] === p.id), slots = picks.map(parsePickSlot);
  const who = (t: Tally) => new Set(t.picked.flat()), counted = who(countPoll(p, slots, now).tally);
  const could = who(tallyOf({ ...askedBy(p), at: now }, p.question, slots, now));
  return picks.filter((e) => could.has(e.by) && !counted.has(e.by)).map(del);
}
