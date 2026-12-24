// Ask the team: one short question with two to six answers, at the top of the Dashboard of everyone in a team workspace until it
// closes. Pure: what is in the shared room, which of it counts now, the outcome and the words. questionsState.ts holds the room;
// ui/Questions.tsx and ui/QuestionDialog.tsx draw it.
//
// Two kinds of entry, each only its own writer's. Whose it is comes from `by`, which the Portal records: an entry whose id does
// not end in its `by` is nobody's and is left out, so nobody can change a question, or answer, for someone else.
//   ask.<key>.<asker>      the question, its answers, until when, and `rev`: one more each time the words change.
//   answer.<key>.<person>  what that person chose, for one asker and one `rev`. It counts when the Portal had it before the end.
// Words change only while nobody has answered. An answer that was on its way just then is for the old `rev`: it does not count,
// and the person is asked again, because they chose something else than what stands there now.
import { DAYS_MAX, dayValue, endOfDay, nameOf, untilChoices, untilOf, type Until } from "./notices";
import { dayWords, type RoomEntry } from "./teamLinks";
import { plain } from "./teamToday";

export const QUESTIONS_ROOM = "questions";
/** The questions as this computer last saw them, in `storage.kv` (per workspace). */
export const QUESTIONS_LAST_KEY = "dashboard.questions.last";
/** What this person hid, in `storage.kv` (per workspace). Never in the room. */
export const QUESTIONS_HIDDEN_KEY = "dashboard.questions.hidden";
export const ASK_MAX = 140, ANSWER_MAX = 60;
export const ANSWERS_MIN = 2, ANSWERS_MAX = 6;
/** Open in a workspace at once, and from one person: each stands on everyone's page, so a few are all that anybody reads. */
export const OPEN_MAX = 3, MINE_MAX = 2;
/** Entries the room may hold before a new question waits for the old ones to be cleared. */
export const ROOM_MAX = 1200;
/** Shown at most: a few more open ones than may be asked, for questions asked at the same moment, and the last outcomes. */
const OPEN_SHOWN = 6, OVER_SHOWN = 3;
/** Whole days an outcome stays after the day it closed: a question that closes on a Friday can still be read on Monday. */
const STAYS_DAYS = 3;
const NAME_MAX = 64, DAY_MS = 24 * 3_600_000;
/** The days, today's rest, the hour a clock change adds, and a little for clocks that disagree. */
const LONGEST_MS = (DAYS_MAX + 1) * DAY_MS + 2 * 3_600_000;
/** When a question that closed is cleared from the room: by whoever wrote the entry, then by anyone who may write. Both later than any reader still shows it. */
const CLEAR_MINE_MS = 4.5 * DAY_MS, CLEAR_ANY_MS = 5.5 * DAY_MS;
/** An answer stays this long after its question was taken down, in case that is put back; then its writer clears it, then anyone. */
const LEFT_MINE_MS = DAY_MS, LEFT_ANY_MS = 2 * DAY_MS;

/** `name`: how the writer is called, as they were when they wrote it. Who they are is only ever `by`. */
export interface AskValue { ask: string; answers: string[]; /** People may choose several. */ many: boolean; name: string; until: number; rev: number; /** The asker closed it early: the entry's `at` is when. */ closed?: true }
export interface AnswerValue { to: string; rev: number; picks: number[]; name: string }
export type QuestionsValue = AskValue | AnswerValue;
export interface AskFields { ask: string; answers: string[]; many: boolean; until: number }

export interface Person { by: string; name: string; at: number; pending: boolean }
export interface Question {
  key: string; /** Its entry's id. */ id: string; by: string; name: string; at: number;
  ask: string; answers: { text: string; /** Who chose it, the first one first. */ who: Person[] }[]; many: boolean;
  until: number; rev: number; seq: number; pending: boolean;
  closed: boolean; /** Closed by the asker, before its time. */ early: boolean; /** When it closed, or will. */ ended: number; /** Until when its outcome shows. */ goneAt: number;
  /** How many people answered. */
  people: number;
  /** People whose answer does not count: it came after the end, or was for words that have changed since. */
  lost: { by: string; why: "late" | "changed" }[];
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const ID = /^(ask|answer)\.([A-Za-z0-9][A-Za-z0-9_-]{0,99})\.(.+)$/s;
const split = (id: string) => { const m = ID.exec(id); return m ? { kind: m[1], key: m[2] as string, whose: m[3] as string } : null; };
export const askId = (key: string, asker: string) => `ask.${key}.${asker}`;
export const answerId = (key: string, person: string) => `answer.${key}.${person}`;

export const newAsk = (v: AskFields & { rev: number }, name: string): AskValue =>
  ({ ask: plain(v.ask, ASK_MAX), answers: v.answers.map((a) => plain(a, ANSWER_MAX)), many: v.many, name: plain(name, NAME_MAX), until: v.until, rev: v.rev });
export const newAnswer = (q: Pick<Question, "by" | "rev">, picks: readonly number[], name: string): AnswerValue =>
  ({ to: q.by, rev: q.rev, picks: [...picks].sort((a, b) => a - b), name: plain(name, NAME_MAX) });

/** Why the room must not keep a value (the room's `validate`), or null when it may. */
export function questionsProblem(id: string, v: unknown): string | null {
  const kind = split(id)?.kind;
  if (!kind || !isObj(v)) return "not a question";
  if (typeof v.rev !== "number" || !Number.isSafeInteger(v.rev) || v.rev < 1) return "no version";
  if (kind === "answer") {
    if (typeof v.to !== "string" || !v.to) return "for nobody";
    const p = v.picks;
    return Array.isArray(p) && p.length > 0 && p.length <= ANSWERS_MAX && new Set(p).size === p.length && p.every((i) => Number.isInteger(i) && i >= 0 && i < ANSWERS_MAX) ? null : "nothing chosen";
  }
  if (typeof v.until !== "number" || !Number.isFinite(v.until)) return "no end";
  if (typeof v.many !== "boolean") return "one or several";
  if (!Array.isArray(v.answers) || v.answers.length < ANSWERS_MIN || v.answers.length > ANSWERS_MAX || !v.answers.every((a) => plain(a, ANSWER_MAX))) return "no answers";
  return plain(v.ask, ASK_MAX) ? null : "no words";
}

const own = (e: RoomEntry) => { const p = questionsProblem(e.id, e.value) === null ? split(e.id) : null; return p && p.whose === e.by ? p : null; };
/** `at` is the Portal's clock; a write still on its way has only this computer's. */
const when = (e: RoomEntry, now: number) => (Number.isFinite(e.at) && e.at > 0 ? e.at : now);
const endOf = (e: RoomEntry, now: number): number => { const v = e.value as AskValue; return v.closed === true ? Math.min(when(e, now), v.until) : v.until; };

/** The questions that show at `now`: the open ones, the first to close first, then the last outcomes. */
export function questionsNow(entries: readonly RoomEntry[], now: number): Question[] {
  const all = new Map<string, Question>();
  for (const e of entries) {
    const p = own(e);
    if (p?.kind !== "ask") continue;
    const v = e.value as AskValue, at = when(e, now), ended = endOf(e, now), goneAt = endOfDay(ended - 1, STAYS_DAYS);
    if (goneAt <= now || v.until - at > LONGEST_MS) continue;
    all.set(`${p.key}.${e.by}`, {
      key: p.key, id: e.id, by: e.by, name: plain(v.name, NAME_MAX), at, ask: plain(v.ask, ASK_MAX), many: v.many,
      answers: v.answers.map((a) => ({ text: plain(a, ANSWER_MAX), who: [] })), until: v.until, rev: v.rev, seq: e.seq, pending: e.pending === true,
      closed: v.closed === true || v.until <= now, early: v.closed === true, ended, goneAt, people: 0, lost: [],
    });
  }
  for (const e of entries) {
    const p = own(e);
    if (p?.kind !== "answer") continue;
    const v = e.value as AnswerValue, q = all.get(`${p.key}.${v.to}`), at = when(e, now);
    if (!q) continue;
    // One that is still on its way when the question has closed gets there too late.
    if (q.closed && (e.pending || at > q.ended)) { q.lost.push({ by: e.by, why: "late" }); continue; }
    if (v.rev !== q.rev || v.picks.some((i) => i >= q.answers.length) || (!q.many && v.picks.length > 1)) { q.lost.push({ by: e.by, why: "changed" }); continue; }
    q.people++;
    for (const i of v.picks) q.answers[i]?.who.push({ by: e.by, name: plain(v.name, NAME_MAX), at, pending: e.pending === true });
  }
  const list = [...all.values()];
  for (const q of list) for (const a of q.answers) a.who.sort((x, y) => x.at - y.at || (x.by < y.by ? -1 : 1));
  const byId = (a: Question, b: Question) => (a.id < b.id ? -1 : 1);
  return [
    ...list.filter((q) => !q.closed).sort((a, b) => a.until - b.until || byId(a, b)).slice(0, OPEN_SHOWN),
    ...list.filter((q) => q.closed).sort((a, b) => b.ended - a.ended || byId(a, b)).slice(0, OVER_SHOWN),
  ];
}

/** What a person chose, as places in the list of answers. */
export const picksOf = (q: Question, person: string | undefined): number[] => q.answers.flatMap((a, i) => (a.who.some((w) => w.by === person) ? [i] : []));

/** Entries nothing needs any more: a question some days after it closed with its answers, and answers whose question is gone. This person's own first, others' a day later. */
export function overOf(entries: readonly RoomEntry[], me: string, now: number): RoomEntry[] {
  const asks = new Map(entries.flatMap((e) => (own(e)?.kind === "ask" ? [[`${split(e.id)?.key}.${e.by}`, e] as const] : [])));
  const past = (at: number, mine: boolean, sooner: number, later: number) => at > 0 && now - at > (mine ? sooner : later);
  return entries.filter((e) => {
    const p = split(e.id), mine = e.by === me, kept = own(e);
    if (!p || e.pending) return false;
    const about = kept?.kind === "ask" ? e : kept ? asks.get(`${p.key}.${(e.value as AnswerValue).to}`) : undefined;
    return about ? !about.pending && past(endOf(about, now), mine, CLEAR_MINE_MS, CLEAR_ANY_MS) : past(e.at, mine, LEFT_MINE_MS, LEFT_ANY_MS);
  }).slice(0, 40);
}

/** Why this person can't ask one more now, or null. */
export function noRoomFor(list: readonly Question[], me: string | undefined, entries = 0): string | null {
  const open = list.filter((q) => !q.closed);
  if (open.filter((q) => q.by === me).length >= MINE_MAX) return `You have ${MINE_MAX} questions open. Close one, or take it down, to ask another.`;
  if (open.length >= OPEN_MAX) return `${open.length} questions are open already, and more than that would crowd everyone's Dashboard. You can ask yours once one of them closes.`;
  return entries >= ROOM_MAX ? "Your team has asked a lot in the last few days. You can ask again once the older questions are cleared, which happens by itself." : null;
}

// ---------------------------------------------------------------- until when

export type OpenUntil = "hour" | Until;
const HOUR_MS = 3_600_000;
const two = (n: number) => String(n).padStart(2, "0");
const clock = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
/** A moment as a day box and a time box write it. The end of a day is that day with no time. */
export function boxesOf(at: number): { day: string; time: string } {
  const d = new Date(at);
  return d.getHours() === 0 && d.getMinutes() === 0 ? { day: dayValue(at - 1), time: "" } : { day: dayValue(at), time: `${two(d.getHours())}:${two(d.getMinutes())}` };
}
/** The moment a choice means, or null for one that is no moment, is over or is too far. */
export function closesAt(choice: OpenUntil, day: string, time: string, now: number): number | null {
  if (choice === "hour") return now + HOUR_MS;
  const end = untilOf(choice, day, now), t = /^(\d{2}):(\d{2})/.exec(time);
  if (choice !== "day" || end === null || !time) return end;
  if (!t) return null;
  const d = new Date(end - 1), at = new Date(d.getFullYear(), d.getMonth(), d.getDate(), Number(t[1]), Number(t[2])).getTime();
  return at > now ? at : null;
}
export const closeChoices = (now: number): { value: OpenUntil; label: string }[] => [
  { value: "hour", label: `In an hour, at ${clock(now + HOUR_MS)}` },
  ...untilChoices(now).map((c) => (c.value === "day" ? { ...c, label: "Another day or time" } : c)),
];
/** What is wrong with the answers as typed, and with which one, or null. Answers left empty are not asked. */
export function answersProblem(typed: readonly string[]): { at: number; why: string } | null {
  const long = typed.findIndex((a) => [...a.trim()].length > ANSWER_MAX);
  if (long >= 0) return { at: long, why: `Keep an answer to ${ANSWER_MAX} characters.` };
  const words = typed.map((a) => plain(a, ANSWER_MAX).toLocaleLowerCase());
  if (words.filter(Boolean).length < ANSWERS_MIN) return { at: Math.max(0, words.indexOf("")), why: "Give at least two answers to choose from." };
  const twice = words.findIndex((a, i) => a && words.indexOf(a) < i);
  return twice >= 0 ? { at: twice, why: "This answer is there already." } : null;
}

// ---------------------------------------------------------------- words

export const asker = (q: Question, me: string | undefined) => (q.by === me ? "You" : nameOf(q));
/** When it closed: one that ran to the end of a day closed on that day, not at midnight of the next. */
export const closedWords = (q: Question, now: number): string => dayWords(boxesOf(q.ended).time ? q.ended : q.ended - 1, now);
/** The answers most people chose, and how many did. */
export function topOf(q: Question): { texts: string[]; n: number } {
  const n = Math.max(0, ...q.answers.map((a) => a.who.length));
  return { texts: n ? q.answers.filter((a) => a.who.length === n).map((a) => a.text) : [], n };
}
const listed = (w: readonly string[]) => (w.length < 2 ? w.join("") : `${w.slice(0, -1).join(", ")} and ${w.at(-1)}`);
/** "Thai, 4 of 6" */
export function outcomeWords(q: Question): string {
  const { texts, n } = topOf(q);
  if (!texts.length) return "Nobody answered";
  return texts.length === 1 ? `${texts[0]}, ${n} of ${q.people}` : `A tie between ${listed(texts)}, ${n} of ${q.people} each`;
}
/** Whether the words of a question are the same as what somebody typed. */
export const sameWords = (q: Question, v: Pick<AskFields, "ask" | "answers" | "many">): boolean =>
  q.ask === plain(v.ask, ASK_MAX) && q.many === v.many && q.answers.length === v.answers.length && q.answers.every((a, i) => a.text === plain(v.answers[i], ANSWER_MAX));
