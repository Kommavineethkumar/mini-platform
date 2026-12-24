// A question with answers to pick, in the words of the shell (docs/design/collaboration-framework.md, "A question with answers"):
// who picked what, what came of it, a decision's line, and which open questions to look for. What a question, a pick and a count are
// is sdk/types/itemQuestion.ts, which agents' tools read too. `itemQuestions.ts` feeds these.
import type { Message } from "@mini/types";
import { OPEN_MS, isOpenAsk, parseQuestion, questionText, tallyOf, winnerOf, type Question, type Slot, type Tally } from "@mini/types/itemQuestion";
import { SHARED_TITLE_MAX } from "@mini/types/sharedItem";
import { previewText } from "@mini/sdk/conversations";
import { untilChoices } from "./inboxSnoozeLogic";
import { clock, snoozeLabel } from "./sidebarModel";

export * from "@mini/types/itemQuestion";

// ------------------------------------------------------------------ words

type NameOf = (address: string) => string;
const list = new Intl.ListFormat("en");
/** This many names are said; the rest are a number. */
const NAMES = 12;
/** "you, Priya and Leo via Claude"; "" for nobody. */
export function namesOf(who: readonly string[], me: string | undefined, nameOf: NameOf, via: Tally["via"] = {}): string {
  const all = [...who.filter((id) => id === me), ...who.filter((id) => id !== me)].map((id) => `${id === me ? "you" : nameOf(`user:${id}`)}${via[id] ? ` via ${via[id]}` : ""}`);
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

/** When a question can close by itself: the times the inbox puts a row off to, each once. */
export const closeChoices = (now: number): { id: string; label: string; until: number }[] =>
  untilChoices(now).filter((c, i, all) => all.findIndex((x) => x.until === c.until) === i).map((c) => ({ id: c.id, label: c.at ? `${c.words}, ${c.at}` : c.words, until: c.until }));
/** The same for a question already asked, as what a press does: "Close tomorrow, 9:00 AM". Only what is within the 30 days of a question; none when those are over. */
export const endChoices = (m: Pick<Message, "at">, now: number): { id: string; label: string; until?: number }[] => {
  const last = m.at + OPEN_MS;
  if (now >= last) return [];
  return [...closeChoices(now).filter((c) => c.until < last).map((c) => ({ ...c, label: `Close ${c.label.charAt(0).toLowerCase()}${c.label.slice(1)}`.replace(/^Close weekend/, "Close at the weekend") })), { id: "self", label: "Close it myself" }];
};
/** "Closes tomorrow at 9:00 AM.", with the time written as beside a comment. */
export function closesWords(until: number, now: number): string {
  const day = snoozeLabel(until, now).replace(clock(until), "").trim().replace(/^To/, "to");
  return `Closes ${day} at ${new Date(until).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}.`;
}

type Asked = Pick<Message, "mentions">;
/** The question in one line, with names for the people it mentions. */
export const questionLine = (m: Asked, q: Question, nameOf: NameOf): string =>
  questionText(previewText(q.text, Object.fromEntries(m.mentions.map((a) => [a, nameOf(a)])), 4 * SHARED_TITLE_MAX), SHARED_TITLE_MAX) || "A question";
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

// ------------------------------------------------------------------ what came of one's own

/** This long after a question closed by itself, whoever asked it is told what came of it. */
const ENDED_MS = 7 * 86_400_000;
/** Does this entry say that a question of theirs closed by itself, and that they have not been to see it? Going there closes it by hand. */
export const isEndedAsk = (s: Slot, me: string | undefined, now: number): boolean => s.kind === "ask" && s.by === me && !s.closed && !!s.until && s.until <= now && now - s.until < ENDED_MS;
/** Those among these messages, the newest first, with how they stand. */
export function endedOf(messages: Iterable<Message>, slots: Iterable<Slot>, me: string | undefined, now: number): { m: Message; q: Question; t: Tally }[] {
  const all = [...slots], mine = new Set(all.flatMap((s) => (s.kind === "ask" && isEndedAsk(s, me, now) ? [s.message] : []))), out = new Map<string, { m: Message; q: Question; t: Tally }>();
  for (const m of messages) {
    const q = mine.has(m.id) && m.from === `user:${me}` ? parseQuestion(m) : null, t = q && tallyOf(m, q, all, now);
    if (q && t && !t.open) out.set(m.id, { m, q, t });
  }
  return [...out.values()].sort((a, b) => b.m.seq - a.m.seq);
}
/** "Friday has the most: 2 of 3 people." */
export const outcomeWords = (q: Question, t: Tally): string => resultWords(q, t).replace("This question is closed. ", "");

/** The most questions looked for past the messages on screen. */
const LOOK = 10;
/** Open questions of this discussion whose message is not at hand, and this person's own that closed by themselves, newest first: only whoever asked can say there is one. */
export const askedElsewhere = (conversation: string, slots: Iterable<Slot>, have: (id: string) => boolean, now: number, me?: string): { id: string; seq: number }[] =>
  [...slots].flatMap((s) => (s.kind === "ask" && (isOpenAsk(s, now) || isEndedAsk(s, me, now)) && s.conversation === conversation && !have(s.message) ? [{ id: s.message, seq: s.place }] : []))
    .sort((a, b) => b.seq - a.seq).slice(0, LOOK);

/** What the list "Discussions" says of the open questions of each discussion, by conversation, from the entries alone: no message is read for a list. How many people answered is told when there is one question. One of this person's own that closed by itself comes first. */
export function openQuestionWords(slots: Iterable<Slot>, now: number, me?: string): Map<string, string> {
  const all = [...slots], asks = new Map<string, string[]>(), out = new Map<string, string>();
  for (const s of all) if (isOpenAsk(s, now)) asks.set(s.conversation, [...(asks.get(s.conversation) ?? []), s.message]);
  const answersTo = (message: string, conversation: string, until = Number.POSITIVE_INFINITY) => all.filter((s) => s.kind === "pick" && s.message === message && s.conversation === conversation && s.picks.length > 0 && s.at < until).length;
  for (const [conversation, open] of asks) {
    const n = answersTo(open[0], conversation);
    out.set(conversation, open.length > 1 ? `${open.length} open questions` : `1 open question, ${n ? `${n} ${n === 1 ? "answer" : "answers"}` : "no answer yet"}`);
  }
  for (const s of all) if (s.kind === "ask" && isEndedAsk(s, me, now)) {
    const n = answersTo(s.message, s.conversation, s.until);
    out.set(s.conversation, `Your question closed, ${n ? `${n} ${n === 1 ? "answer" : "answers"}` : "no answers"}`);
  }
  return out;
}
