// A question with answers to pick, in an item's discussion, as pure functions (docs/design/collaboration-framework.md, "A question
// with answers"): the message it is sent as, what an entry in the core room `picks` may say and whose it is, the count, the words,
// and what is tidied away. `itemQuestions.ts` feeds these.
//
// The question is the message: who asks, the words and the answers are read from it and from nowhere else. A pick is what one person
// says of themselves, so it counts only when the Portal's stamp of who wrote the entry (`by`) is the person its id names. Closing
// counts only when that stamp is whoever sent the message. No name and no result is taken from what an entry says of others.
import type { Message } from "@mini/types";
import type { CoreEntry, CoreOp } from "@mini/types/coreRoom";
import { ID, time } from "@mini/types/discussionIndex";
import { SHARED_TITLE_MAX, parseSharedItem } from "@mini/types/sharedItem";
import { previewText } from "@mini/sdk/conversations";

export const QUESTION_SUBJECT = "question";
/** Characters in the question as it is typed, and in one answer. */
export const QUESTION_MAX = 200;
export const ANSWER_MAX = 60;
export const ANSWERS_MIN = 2;
export const ANSWERS_MAX = 5;
/** A question nobody closes closes by itself after this long. */
export const OPEN_MS = 30 * 86_400_000;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
/** One line without hidden characters. */
const line = (v: unknown, max: number): string => [...(parseSharedItem({ key: "q", title: v })?.title ?? "")].slice(0, max).join("").trim();
export const cleanAnswer = (v: string): string => line(v, ANSWER_MAX);
const sameWords = (list: readonly string[]): boolean => new Set(list.map((a) => a.toLocaleLowerCase())).size < list.length;

// ------------------------------------------------------------------ the message

export interface Question { text: string; answers: string[]; /** More than one answer may be picked. */ several: boolean }

/** Under the answers when several may be picked: read by people in an older Mini and in Portal, and by `parseQuestion`. */
const SEVERAL = "Pick one or several.";

/** What is typed, as it can be sent, or why it cannot be yet. `why` is empty while something is only missing. */
export function readyQuestion(text: string, answers: readonly string[], several: boolean): { question: Question } | { why: string } {
  const words = text.replace(/\s+/g, " ").trim(), given = answers.map(cleanAnswer).filter(Boolean).slice(0, ANSWERS_MAX);
  if ([...words].length > QUESTION_MAX) return { why: `A question can have ${QUESTION_MAX} characters at most.` };
  if (sameWords(given)) return { why: "Two answers are the same. Change one of them." };
  return words && given.length >= ANSWERS_MIN ? { question: { text: words, answers: given, several } } : { why: "" };
}

/** The message: a sentence and a numbered list, so it reads right wherever messages are read. `text` has its mentions encoded. */
export const questionBody = (q: Question): string => [q.text, ...q.answers.map((a, i) => `${i + 1}. ${a}`), ...(q.several ? [SEVERAL] : [])].join("\n");

/** The question in a message a person sent as one, or null: then the message is drawn as the text it is. */
export function parseQuestion(m: Pick<Message, "from" | "subject" | "body">): Question | null {
  if (m.subject !== QUESTION_SUBJECT || !m.from.startsWith("user:")) return null;
  const [text, ...rest] = m.body.split("\n");
  const several = rest.at(-1) === SEVERAL, rows = several ? rest.slice(0, -1) : rest;
  if (!text.trim() || rows.length < ANSWERS_MIN || rows.length > ANSWERS_MAX) return null;
  const answers = rows.map((r, i) => (r.startsWith(`${i + 1}. `) ? cleanAnswer(r.slice(3)) : ""));
  return answers.some((a) => !a) || sameWords(answers) ? null : { text: text.trim(), answers, several };
}

// ------------------------------------------------------------------ the room

/** One entry, by the question it is about. `unusable`: it says nothing, and is only here to be taken out. */
export type Slot = { id: string; seq: number; by: string; at: number } & (
  | { kind: "pick"; message: string; conversation: string; place: number; picks: number[] }
  /** Written by whoever asked: where the question is and, once they closed it, how many people had picked. That number only tells when picks are missing. */
  | { kind: "ask"; message: string; conversation: string; place: number; closed?: { people: number } }
  | { kind: "unusable" });

/** A pick that was taken back stays as an empty one until the question is closed. */
export const pickId = (message: string, user: string): string => `pick:${message}:${user}`;
export const askId = (message: string): string => `ask:${message}`;
type Where = Pick<Message, "id" | "conversation" | "seq">;
export const pickValue = (m: Where, picks: readonly number[]): Record<string, unknown> => ({ v: 1, conversation: m.conversation, place: m.seq, picks });
export const askValue = (m: Where, closed?: { people: number }): Record<string, unknown> => ({ v: 1, conversation: m.conversation, place: m.seq, ...(closed ? { closed: closed.people } : {}) });

const whole = (v: unknown, max: number): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0 && v <= max;

/** An entry as it may be used. One written under somebody else's name says nothing. */
export function parsePickSlot(e: CoreEntry): Slot {
  const base = { id: e.id, seq: e.seq, by: e.by, at: time(e.at) ?? 0 }, v = e.value, none: Slot = { ...base, kind: "unusable" };
  const [kind, message, user, more] = e.id.split(":");
  if (!isObj(v) || v.v !== 1 || !message || !ID.test(message) || !ID.test(e.by) || typeof v.conversation !== "string" || !ID.test(v.conversation) || !whole(v.place, 1e9) || !v.place || more !== undefined) return none;
  const at = { message, conversation: v.conversation, place: v.place };
  if (kind === "ask" && user === undefined) return { ...base, ...at, kind, ...(whole(v.closed, 1e6) ? { closed: { people: v.closed } } : {}) };
  if (kind !== "pick" || user !== e.by || !Array.isArray(v.picks) || v.picks.length > ANSWERS_MAX) return none;
  const picks = [...new Set(v.picks.filter((n): n is number => whole(n, ANSWERS_MAX - 1)))].sort((a, b) => a - b);
  return picks.length === v.picks.length ? { ...base, ...at, kind, picks } : none;
}

// ------------------------------------------------------------------ the count

export interface Tally {
  open: boolean;
  /** Who picked each answer, by user id, whoever was first in front. */
  picked: string[][];
  /** How many people picked anything. */
  people: number;
  /** Some of the picks of a closed question were tidied away, so nothing can be said of it any more. */
  lost: boolean;
}

/** Is this nothing but answers of this question? */
const fits = (q: Question, picks: readonly number[]): boolean => picks.every((n) => n < q.answers.length) && (q.several || picks.length === 1);

export function tallyOf(m: Message, q: Question, slots: Iterable<Slot>, now: number): Tally {
  const of = [...slots].filter((s) => s.kind !== "unusable" && s.message === m.id && s.conversation === m.conversation);
  const ask = of.find((s) => s.kind === "ask" && m.from === `user:${s.by}`), closed = ask?.kind === "ask" ? ask.closed : undefined;
  const end = m.at + OPEN_MS, open = !closed && now < end;
  // What came after the end does not count, whatever a changed Mini wrote.
  const picks = of.flatMap((s) => (s.kind === "pick" && s.picks.length && fits(q, s.picks) && s.at < end && !(closed && ask && s.seq > ask.seq) ? [s] : [])).sort((a, b) => a.seq - b.seq);
  return {
    open, people: picks.length, lost: !open && (closed ? of.filter((s) => s.kind === "pick").length < closed.people : !ask),
    picked: q.answers.map((_, i) => picks.filter((p) => p.picks.includes(i)).map((p) => p.by)),
  };
}
export const myPicks = (t: Tally, me: string | undefined): number[] => (me ? t.picked.flatMap((who, i) => (who.includes(me) ? [i] : [])) : []);

/** The count with this person's picks as they have just pressed them, before the Portal has answered. */
export function withMine(t: Tally, me: string, mine: readonly number[]): Tally {
  const had = myPicks(t, me).length > 0;
  return { ...t, people: t.people - (had ? 1 : 0) + (mine.length ? 1 : 0), picked: t.picked.map((who, i) => (mine.includes(i) ? (who.includes(me) ? who : [...who, me]) : who.filter((id) => id !== me))) };
}

/** What a press on an answer makes of what was picked: again takes it back, another one goes in its place, or beside it. */
export const pressed = (q: Question, was: readonly number[], answer: number): number[] =>
  was.includes(answer) ? was.filter((n) => n !== answer) : q.several ? [...was, answer].sort((a, b) => a - b) : [answer];

/** The answer most people picked, or null: nobody did, or two are level. */
export function winnerOf(t: Tally): number | null {
  const most = Math.max(...t.picked.map((p) => p.length)), at = t.picked.flatMap((p, i) => (p.length === most ? [i] : []));
  return most > 0 && at.length === 1 && !t.lost ? at[0] : null;
}

// ------------------------------------------------------------------ words

type NameOf = (address: string) => string;
const list = new Intl.ListFormat("en");
/** This many names are said; the rest are a number. */
const NAMES = 12;
/** "you, Priya and Leo"; "" for nobody. */
export function namesOf(who: readonly string[], me: string | undefined, nameOf: NameOf): string {
  const all = [...who.filter((id) => id === me), ...who.filter((id) => id !== me)].map((id) => (id === me ? "you" : nameOf(`user:${id}`)));
  const rest = all.length - NAMES;
  return list.format(rest > 0 ? [...all.slice(0, NAMES), `${rest} ${rest === 1 ? "other" : "others"}`] : all);
}
/** "Blue, 2: Priya and Leo", or "Blue, no one yet". */
export const answerWords = (answer: string, who: readonly string[], names: string): string => (who.length ? `${answer}, ${who.length}: ${names}` : `${answer}, no one yet`);

/** What came of a closed question, as a sentence. */
export function resultWords(q: Question, t: Tally): string {
  if (t.lost) return "This question is closed. What people picked is no longer kept.";
  if (!t.people) return "This question is closed. No one picked an answer.";
  const win = winnerOf(t), people = `${t.people} ${t.people === 1 ? "person" : "people"}`;
  if (win !== null) return `This question is closed. ${q.answers[win]} has the most: ${t.picked[win].length} of ${people}.`;
  const most = Math.max(...t.picked.map((p) => p.length));
  return `This question is closed. ${list.format(q.answers.filter((_, i) => t.picked[i].length === most))} are level, with ${most} each.`;
}

type Asked = Pick<Message, "mentions">;
/** The question in one line, with names for the people it mentions. */
export const questionLine = (m: Asked, q: Question, nameOf: NameOf): string =>
  line(previewText(q.text, Object.fromEntries(m.mentions.map((a) => [a, nameOf(a)])), 4 * SHARED_TITLE_MAX), SHARED_TITLE_MAX) || "A question";
/** A decision's line: the question, cut before the answer would be, and the answer. */
export function decidedLine(m: Asked, q: Question, answer: number, nameOf: NameOf): string {
  const end = ` ${q.answers[answer]}`, all = [...questionLine(m, q, nameOf)], room = SHARED_TITLE_MAX - [...end].length - 1;
  const text = all.length > room ? `${all.slice(0, room - 1).join("").trimEnd()}…` : all.join("");
  return `${text}${/[\p{L}\p{N})]$/u.test(text) ? ":" : ""}${end}`;
}
/** Which of the question's own answers a decision's line ends with, or null. The longest, as "blue" also ends "Dark blue". */
export function answerIn(q: Question, text: string): number | null {
  const found = q.answers.map((a, i) => ({ a, i })).filter(({ a }) => text.endsWith(` ${a}`)).sort((x, y) => y.a.length - x.a.length)[0];
  return found ? found.i : null;
}

// ------------------------------------------------------------------ which are open

/** The open questions of a discussion this person has not answered, the newest first. Their own are not among them. */
export function waiting(messages: Iterable<Message>, slots: Iterable<Slot>, me: string | undefined, now: number): { m: Message; q: Question }[] {
  const all = [...slots], out = new Map<string, { m: Message; q: Question }>();
  for (const m of messages) {
    const q = me && m.from !== `user:${me}` ? parseQuestion(m) : null, t = q && tallyOf(m, q, all, now);
    if (q && t?.open && !myPicks(t, me).length) out.set(m.id, { m, q });
  }
  return [...out.values()].sort((a, b) => b.m.seq - a.m.seq);
}

/** The most questions looked for past the messages on screen. */
const LOOK = 10;
/** Open questions of this discussion whose message is not at hand, newest first: only whoever asked can say there is one. */
export const askedElsewhere = (conversation: string, slots: Iterable<Slot>, have: (id: string) => boolean, now: number): { id: string; seq: number }[] =>
  [...slots].flatMap((s) => (s.kind === "ask" && !s.closed && s.conversation === conversation && now - s.at < OPEN_MS && !have(s.message) ? [{ id: s.message, seq: s.place }] : []))
    .sort((a, b) => b.seq - a.seq).slice(0, LOOK);

// ------------------------------------------------------------------ tidying

/** A room with more entries than this loses its oldest closed questions, until it is at `ROOM_KEEP`. The Portal takes 2 000. */
export const ROOM_MAX = 400;
export const ROOM_KEEP = 320;
const del = (s: Slot): CoreOp => ({ op: "del", id: s.id, ifSeq: s.seq });

/** The entries of a question whose message is not in the discussion: only those that lead to the place that was looked at. */
export const goneOps = (at: { id: string; seq: number }, slots: Iterable<Slot>): CoreOp[] =>
  [...slots].filter((s) => s.kind !== "unusable" && s.message === at.id && s.place === at.seq).map(del);

/**
 * What goes when somebody asks or closes: entries that say nothing, picks of the question about to be closed that were taken back
 * or are none of its answers, and in a full room whole closed questions, the longest untouched first. An open question is never taken.
 */
export function tidyOps(slots: Iterable<Slot>, now: number, closed?: { m: Message; q: Question }): CoreOp[] {
  const all = [...slots], bad = (s: Slot) => s.kind === "unusable" || (s.kind === "pick" && s.message === closed?.m.id && (!s.picks.length || s.conversation !== closed.m.conversation || !fits(closed.q, s.picks)));
  const out = all.filter(bad).map(del);
  if (all.length <= ROOM_MAX) return out;
  const groups = new Map<string, Slot[]>();
  for (const s of all) if (s.kind !== "unusable" && !bad(s)) groups.set(s.message, [...(groups.get(s.message) ?? []), s]);
  const last = (g: Slot[]) => Math.max(...g.map((s) => s.seq));
  const over = [...groups].filter(([id, g]) => id !== closed?.m.id && g.some((s) => (s.kind === "ask" && !!s.closed) || now - s.at >= OPEN_MS)).sort((a, b) => last(a[1]) - last(b[1]));
  for (const [, g] of over) {
    if (all.length - out.length <= ROOM_KEEP) break;
    // The picks go first: as long as the closing is there, it says how many there should be.
    out.push(...g.filter((s) => s.kind === "pick").map(del), ...g.filter((s) => s.kind === "ask").map(del));
  }
  return out;
}
