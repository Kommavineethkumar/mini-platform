// "Your team's own questions": up to three short questions a shared project agrees on, asked in its check-in form under Completed,
// Up next and Blockers. Pure: useQuestions.ts keeps the room, QuestionsLine.tsx changes them, QuestionFields.tsx asks them, and
// checkinBody.ts reads the answers back out of a check-in.
//
// The project's shared room "questions" (this app's own) holds one entry, the whole list, so it cannot grow, and a change is
// written only over the list the person saw. Whoever wrote it last is the user id the Portal recorded (`by`).
//
// An answer belongs to the words it was given to. While it is being written it remembers them (`asked`), and a posted check-in
// carries them, so a teammate who rewords, moves or takes out a question changes nothing that somebody wrote.
import { answersIn, isAutomatic, isCapped, newestFirst, sameWords } from "./checkinBody";
import type { Answered, Update } from "./core";
import { dateWords } from "./days";
import { weekStart } from "./weeks";

export const ROOM = "questions", KEY = "questions";
export const MOST = 3, WORDS_MAX = 100;
const NAME_MAX = 80, WAS_MAX = 5;

/** `was`: how it read before, the newest first, so the answers given then are still found. */
export interface Question { id: string; words: string; was?: string[] }
/** `name`: what to call whoever wrote it, when the project no longer knows them. */
export interface QuestionsValue { kind: "questions"; list: Question[]; name: string }
export interface QuestionsEntry { id: string; value: QuestionsValue; seq: number; by: string; at: number; pending?: true }

/** One line of plain text: no line breaks or control marks, nor marks that turn the direction of the text after them. */
export const tidyWords = (s: string): string => s.normalize("NFC").replace(/[\p{Cc}\u2028\u2029]+/gu, " ").replace(/[\u202A-\u202E\u2066-\u2069\uFEFF]/g, "").replace(/\s+/g, " ").trim();
const isWords = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= WORDS_MAX && tidyWords(v) === v;
const isId = (v: unknown): v is string => typeof v === "string" && /^[\w-]{1,64}$/.test(v);

/** Why a value cannot be kept, or null. What does not fit is refused on the way out and left out on the way in. */
export function questionsProblem(id: string, value: unknown): string | null {
  const v = value as Partial<Record<keyof QuestionsValue, unknown>> | null;
  if (id !== KEY || !v || typeof v !== "object" || v.kind !== "questions" || typeof v.name !== "string" || v.name.length > NAME_MAX) return "not the project’s questions";
  const list = v.list;
  if (!Array.isArray(list) || !list.length || list.length > MOST) return "one to three questions";
  const fits = (q: Partial<Record<keyof Question, unknown>> | null) => !!q && typeof q === "object" && isId(q.id) && isWords(q.words) && (q.was === undefined || (Array.isArray(q.was) && q.was.length <= WAS_MAX && q.was.every(isWords)));
  return list.every(fits) && new Set(list.map(q => q.id)).size === list.length ? null : "each question needs its words, once";
}

// ------------------------------------------------------------------ changing them

/** A question while the list is being changed. */
export interface Row { id: string; words: string }
const USUAL = ["Completed", "Up next", "Blockers"];
export const rowsOf = (list: readonly Question[]): Row[] => list.map(({ id, words }) => ({ id, words }));
export const sameList = (a: readonly Row[], b: readonly Row[]): boolean => a.length === b.length && a.every((q, i) => q.id === b[i]?.id && q.words === b[i]?.words);

/** What the rows say, ready to keep, or the sentence that says what to put right first. A new row nobody wrote in is left out. */
export function readRows(rows: readonly Row[], seen: readonly Question[]): { list: Question[] } | { problem: string } {
  const before = new Map(seen.map(q => [q.id, q])), list: Question[] = [], said = new Set<string>();
  for (const { id, words: raw } of rows) {
    const words = tidyWords(raw), old = before.get(id);
    if (!words && !old) continue;
    if (!words) return { problem: `“${old?.words}” has no words now. Write it again, or take it out.` };
    if (!/[\p{L}\p{N}]/u.test(words)) return { problem: `“${words}” has no words in it. Write what you want to ask.` };
    if (words.length > WORDS_MAX) return { problem: `Keep a question to ${WORDS_MAX} characters. “${words.slice(0, 40).trimEnd()}…” has ${words.length}.` };
    const key = sameWords(words), usual = USUAL.find(u => sameWords(u) === key);
    if (usual) return { problem: `Every check-in has ${usual} already. Ask something else.` };
    if (said.has(key)) return { problem: `“${words}” is there twice. Change one of them, or take it out.` };
    said.add(key);
    const was = old && old.words !== words ? [old.words, ...(old.was ?? [])].filter((w, i, all) => w !== words && all.indexOf(w) === i).slice(0, WAS_MAX) : old?.was;
    list.push({ id, words, ...(was?.length ? { was } : {}) });
  }
  return list.length > MOST ? { problem: `${MOST} questions at most. Take out ${list.length - MOST === 1 ? "one" : list.length - MOST}.` } : { list };
}

/**
 * Somebody else's change (`theirs`) and mine (`rows`, begun from `seen`) as one list: theirs, with what I added, reworded or took
 * out. It is only shown, to look over before it is saved, so it may hold one too many.
 */
export function bringTogether(rows: readonly Row[], seen: readonly Question[], theirs: readonly Question[]): Row[] {
  const before = new Map(seen.map(q => [q.id, q.words])), mine = new Map(rows.map(r => [r.id, r.words])), there = new Map(theirs.map(q => [q.id, q.words]));
  const mineChanged = (id: string) => mine.has(id) && mine.get(id) !== before.get(id);
  const kept = theirs.filter(q => mine.has(q.id) || !before.has(q.id) || q.words !== before.get(q.id)).map(q => ({ id: q.id, words: mineChanged(q.id) ? mine.get(q.id) ?? q.words : q.words }));
  const said = new Set(kept.map(r => sameWords(r.words)));
  const added = rows.filter(r => !there.has(r.id) && mineChanged(r.id) && !said.has(sameWords(r.words)));
  // The order is mine only where I changed it.
  const common = (ids: string[]) => ids.filter(id => before.has(id) && mine.has(id)), place = new Map(rows.map((r, i) => [r.id, i]));
  if (common(seen.map(q => q.id)).join() !== common(rows.map(r => r.id)).join()) kept.sort((a, b) => (place.get(a.id) ?? MOST) - (place.get(b.id) ?? MOST));
  return [...kept, ...added];
}

// ------------------------------------------------------------------ answering them

/** An answer being written, and the question as it read when it was begun. */
export interface Answer extends Answered { id: string }
export const saysSomething = (a: Answered): boolean => !!a.text.trim();
export const answersText = (list: readonly Answer[] | undefined): string => JSON.stringify((list ?? []).filter(saysSomething).map(a => [a.id, a.asked, a.text]));

/** What was typed under a question. The words it answers are those that stood there when the box was empty. */
export function withAnswer(list: readonly Answer[], id: string, asked: string, text: string): Answer[] {
  const had = list.find(a => a.id === id);
  if (!text) return list.filter(a => a.id !== id);
  const next = { id, asked: had && saysSomething(had) ? had.asked : asked, text };
  return had ? list.map(a => (a === had ? next : a)) : [...list, next];
}

/** A stored value as the answers of a kept draft. What is not one is left out. */
export const readAnswers = (v: unknown): Answer[] => !Array.isArray(v) ? [] : v.flatMap((a: Partial<Record<keyof Answer, unknown>> | null): Answer[] => {
  const asked = typeof a?.asked === "string" ? tidyWords(a.asked) : "";
  return a && isId(a.id) && asked && typeof a.text === "string" && a.text.trim() ? [{ id: a.id, asked, text: a.text }] : [];
});

/** One box of the form. `now`: how the team asks it by now. `gone`: the team does not ask it any more. */
export interface AskField { id: string; words: string; text: string; now?: string; gone?: true }
/**
 * The boxes under the usual three: the team's questions in their order, then what was answered and is not asked any more. `list` is
 * null while the questions are not known: then only what was typed shows. `held` is the box the person is in: it does not go or move.
 */
export function fieldsOf(list: readonly Question[] | null, answers: readonly Answer[], held: { id: string; asked: string; order: readonly string[] } | null): AskField[] {
  const asked = new Set(list?.map(q => q.id));
  const fields = (list ?? []).map((q): AskField => {
    const a = answers.find(x => x.id === q.id), own = a && saysSomething(a) && a.asked !== q.words;
    return { id: q.id, words: own ? a.asked : q.words, text: a?.text ?? "", ...(own ? { now: q.words } : {}) };
  });
  const left: Answer[] = answers.filter(a => !asked.has(a.id) && (saysSomething(a) || a.id === held?.id));
  if (held && !asked.has(held.id) && !left.some(a => a.id === held.id)) left.push({ id: held.id, asked: held.asked, text: "" });
  const all = [...fields, ...left.map((a): AskField => ({ id: a.id, words: a.asked, text: a.text, ...(list ? { gone: true as const } : {}) }))];
  if (!held) return all;
  const place = (id: string) => { const i = held.order.indexOf(id); return i < 0 ? held.order.length : i; };
  return all.map((f, i) => ({ f, i })).sort((a, b) => place(a.f.id) - place(b.f.id) || a.i - b.i).map(x => x.f);
}

/** The answers as a check-in lists them: in the order of the team's questions, then the rest. */
export const inOrder = (list: readonly Question[] | null, answers: readonly Answer[]): Answered[] =>
  fieldsOf(list, answers, null).filter(saysText).map(f => ({ asked: f.words, text: f.text }));
const saysText = (f: AskField): boolean => !!f.text.trim();

// ------------------------------------------------------------------ reading the answers to one of them

export const WEEKS = 8;
/** `asked`: the words it was given to, when the question reads differently now. */
export interface Given { id: string; who: string | null; name: string; at: number; text: string; asked?: string }
export interface GivenWeek { start: number; title: string; answers: Given[] }

/** Everyone's answers to one question, the newest first, by week. `since`: older ones than this may exist and are not loaded. */
export function answersTo(q: Question, feed: readonly Update[], now: number, idOf: (u: Update) => string | null): { count: number; weeks: GivenWeek[]; since: number | null } {
  const from = weekStart(now, 1 - WEEKS), words = new Set([q.words, ...(q.was ?? [])].map(sameWords)), weeks: GivenWeek[] = [];
  for (const u of newestFirst(feed)) {
    if (u.createdAt < from || isAutomatic(u)) continue;
    for (const { asked, lines } of answersIn(u.body)) {
      if (!words.has(sameWords(asked))) continue;
      const start = weekStart(u.createdAt);
      let week = weeks.at(-1);
      if (week?.start !== start) { week = { start, title: start === weekStart(now) ? "This week" : start === weekStart(now, -1) ? "Last week" : `Week of ${dateWords(start, now)}`, answers: [] }; weeks.push(week); }
      week.answers.push({ id: u.id, who: idOf(u), name: u.author?.name.trim() || "Someone", at: u.createdAt, text: lines.join("\n"), ...(sameWords(asked) === sameWords(q.words) ? {} : { asked }) });
    }
  }
  const oldest = Math.min(...feed.map(u => u.createdAt));
  return { count: weeks.reduce((n, w) => n + w.answers.length, 0), weeks, since: isCapped(feed, true) && oldest > from ? oldest : null };
}
