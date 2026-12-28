import { monthFirst, MONTHS, sayDate } from "@mini/sdk/days";
/**
 * How a task passes between two people, kept as ordinary comments on the task. Board and Portal write and read the same few
 * lines, so a hand-over made in one is answered in the other, and anybody reading the comments sees plain sentences.
 * Pure: no host, no clock. Only who wrote a comment is trusted, never what it says about somebody else.
 */

/** The part of a task comment read here; Board's `Comment` and Portal's fit it as they are. */
export interface HandoverComment {
  id: string;
  author: { id: string; name: string };
  /** Set when a bot wrote it for the author: a bot does not hand over or take work in a person's name. */
  from?: string | null;
  body: string;
  createdAt: number;
  thread?: { parentId?: string | null } | null;
}

export interface Handover {
  id: string;
  /** Who gave it. */
  by: { id: string; name: string };
  to: string;
  /** Where it stands, in the giver's words. */
  stands: string;
  /** What comes next, in the giver's words. */
  next: string;
  /** What everyone who was handed something at the same time should know, in the giver's words. */
  know?: string;
  at: number;
}
export type HandoverAnswer = "waiting" | "taken" | "returned";
export interface HandoverState { handover?: Handover; answer: HandoverAnswer; answeredAt?: number; /** Why it came back. */ why?: string }

const GAVE = /^Handed over to @\{(?:user:)?([^{}:\s]+)\}\.?$/;
const STANDS = "Where it stands: ", NEXT = "What is next: ", KNOW = "Good to know: ";
const TOOK = /^I have this\.(?:\s|$)/;
const BACK = /^Giving this back\.(?:\s|$)/;
const RETOOK = /^Taking this back\.(?:\s|$)/;
const FINISHED = /^Finished\.(?:\s|$)/;
const READY = /^Ready for review\.(?:\s|$)/;
const ASKED = /^Asked for approval\.(?:\s|$)/;
const SENT_BACK = /^Sent back\.(?:\s|$)/;
/** Nothing else on its first line: "Looks good. @Ana, but the date is wrong" is a comment to be read. */
const LOOKED = /^Looks good\.(?: @\{[^{}\s]+\})?[ \t]*(?:\n|$)/;
const WANTED = /^Can I have this back\?(?:\s|$)/;

const mention = (id: string) => `@{${id}}`;
/** One line of what a person typed: a line break would read as the next field. */
const line = (text: string) => text.replace(/\s+/g, " ").trim();
const rest = (body: string) => body.split("\n").slice(1).join("\n").trim();
const noteOf = (kind: RegExp, c: HandoverComment) => !c.from && kind.test(c.body) ? rest(c.body) : undefined;

export function handoverBody(to: string, words: { stands?: string; next?: string; know?: string }): string {
  const stands = line(words.stands ?? ""), next = line(words.next ?? ""), know = line(words.know ?? "");
  return [`Handed over to ${mention(to)}.`, stands && STANDS + stands, next && NEXT + next, know && KNOW + know].filter(Boolean).join("\n");
}
export const takeBody = (giver?: string) => giver ? `I have this. ${mention(giver)}` : "I have this.";
export const giveBackBody = (giver: string, why = "") => [`Giving this back. ${mention(giver)}`, line(why)].filter(Boolean).join("\n");
const RETURNED = /^Giving this back\. @\{(?:user:)?([^{}:\s]+)\}$/;
/** Who must have the task for this note to be true when it is read; undefined when it does not depend on that. `by`: who writes it. */
export function trueWhileHeldBy(body: string, by: string): string | undefined {
  const first = (body.split("\n")[0] ?? "").trim();
  return GAVE.exec(first)?.[1] ?? RETURNED.exec(first)?.[1] ?? asksHow(body) ?? (TOOK.test(first) || RETOOK.test(first) ? by : undefined);
}
/** The giver asks whoever has the task to give it back. The task stays where it is until they do. */
export const askBackBody = (holder: string) => `Can I have this back? ${mention(holder)}`;
/** The giver took back a task that nobody had answered. */
export const takeBackBody = (holder: string) => `Taking this back. ${mention(holder)}`;
/** What was done, told to the people who wait on it. */
export const finishedBody = (tell: readonly string[], what = "") =>
  [["Finished.", ...new Set(tell)].map((id, i) => i ? mention(id) : id).join(" "), what.trim()].filter(Boolean).join("\n");
/** The last line of "what was done" that names what is linked to the task, so that who reads it elsewhere knows there is something to open. */
export const linkedLine = (titles: readonly string[]): string => titles.length ? `Linked: ${titles.slice(0, 3).join(", ")}${titles.length > 3 ? ` and ${titles.length - 3} more` : ""}` : "";
export const linkedOff = (what: string): string => what.replace(/(?:^|\n)Linked: [^\n]*$/, "").trim();
/** Work that waits for somebody's look, with what to look at. */
export const readyBody = (reviewer: string, look = "") => [`Ready for review. ${mention(reviewer)}`, look.trim()].filter(Boolean).join("\n");
/** The answer to `readyBody`, or to a "Finished" note, when nothing has to change. A look between teammates, not an approval: it moves nothing. */
export const looksGoodBody = (asker: string) => `Looks good. ${mention(asker)}`;
/** What an approver should check. It names nobody: Portal itself tells the people who may approve. */
export const askedBody = (check: string) => `Asked for approval.\n${check.trim()}`;
/** Why a task was not approved, told to whoever asked. */
export const sentBackBody = (to: string | undefined, why: string) => `Sent back.${to ? ` ${mention(to)}` : ""}\n${why.trim()}`;

export function handoverOf(c: HandoverComment): Handover | undefined {
  if (c.from) return undefined;
  const [first, ...more] = c.body.split("\n");
  const to = GAVE.exec(first.trim())?.[1];
  if (!to || to === c.author.id) return undefined;
  const say = (label: string) => more.find(l => l.startsWith(label))?.slice(label.length).trim() ?? "";
  const know = say(KNOW);
  return { id: c.id, by: c.author, to, stands: say(STANDS), next: say(NEXT), ...(know ? { know } : {}), at: c.createdAt };
}
/** Is this comment's text a hand-over note? For a list that has the text but not who wrote it. */
export const isHandoverNote = (body: string): boolean => GAVE.test(body.split("\n")[0].trim());
/** Does this comment ask for a task back? */
export const wantsBack = (c: HandoverComment): boolean => !c.from && WANTED.test(c.body);
/** The words of a "Finished" note, or undefined when the comment is not one. */
export const finishedNote = (c: HandoverComment): string | undefined => noteOf(FINISHED, c);
/** What to look at in a "Ready for review" note, what to check in a request for approval, and why a task was sent back: the same way. */
export const readyNote = (c: HandoverComment): string | undefined => noteOf(READY, c);
/** "Looks good": what was written under it, "" for the plain word. */
export const looksGoodNote = (c: HandoverComment): string | undefined => noteOf(LOOKED, c);
/** Did `who` say that the work asked about in this "Ready for review" note looks good, after it was asked? */
export const saidLooksGood = (comments: readonly HandoverComment[], ask: HandoverComment, who: string): boolean =>
  comments.some(c => c.author.id === who && looksGoodTo(comments, ask, c));
/** Is this a "Looks good" to that request? One given to an earlier request says nothing of what was asked since. */
export const looksGoodTo = (comments: readonly HandoverComment[], ask: HandoverComment, c: HandoverComment): boolean => {
  if (c.createdAt < ask.createdAt || looksGoodNote(c) === undefined) return false;
  const to = c.thread?.parentId, asked = to && to !== ask.id ? comments.find(o => o.id === to) : undefined;
  return !asked || readyNote(asked) === undefined;
};
export const askedNote = (c: HandoverComment): string | undefined => noteOf(ASKED, c);
export const sentBackNote = (c: HandoverComment): string | undefined => noteOf(SENT_BACK, c);

/**
 * The words of the request that waits (`pending`), or of the decision that sent the task back (`rejected`). Only the newest of
 * both kinds counts: a line from an earlier round says nothing about this one.
 */
export function approvalSaid(comments: readonly HandoverComment[], status: string | null | undefined): { words: string; by: string } | undefined {
  const last = comments.filter(c => askedNote(c) !== undefined || sentBackNote(c) !== undefined).sort((a, b) => a.createdAt - b.createdAt).at(-1);
  const words = last && (status === "pending" ? askedNote(last) : status === "rejected" ? sentBackNote(last) : undefined);
  return last && words ? { words, by: last.author.name } : undefined;
}

/**
 * What came of what somebody asked of a teammate: the holder of a task they gave has it, gave it back (with why) or finished it
 * (with what was done), whoever was asked for a look says it looks good, or whoever gave `giver` a task took it back.
 * Read from the text alone, for a list that has no author to check; undefined unless it names `giver`.
 */
export function outcomeNote(body: string, giver: string): { came: "taken" | "returned" | "retaken" | "finished" | "looked"; note: string } | undefined {
  const came = TOOK.test(body) ? "taken" : BACK.test(body) ? "returned" : RETOOK.test(body) ? "retaken" : FINISHED.test(body) ? "finished" : LOOKED.test(body) ? "looked" : undefined;
  const first = body.split("\n")[0];
  return came && (first.includes(mention(giver)) || first.includes(mention(`user:${giver}`))) ? { came, note: rest(body) } : undefined;
}

/**
 * What a note asks of the person it names: to look at the work (with what to look at), to give the task back, or to change
 * what was not approved, or is not finished yet (with why). Read from the text alone; undefined unless it names `me`.
 */
export function requestNote(body: string, me: string): { asks: "review" | "return" | "change"; note: string } | undefined {
  const first = body.split("\n")[0];
  const asks = READY.test(body) ? "review" : WANTED.test(body) ? "return" : SENT_BACK.test(body) || NOT_YET.test(first.trim()) ? "change" : undefined;
  return asks && (first.includes(mention(me)) || first.includes(mention(`user:${me}`))) ? { asks, note: rest(body) } : undefined;
}

/**
 * Where the newest hand-over stands, for the person who holds the task now. Without a written hand-over (the task was only
 * assigned), `taken` still says that its holder answered "I have this". Saying how the work goes says that too: nobody who
 * answered "On track" is still waited for.
 */
export function handoverState(comments: readonly HandoverComment[], holder: string | undefined): HandoverState {
  const byTime = [...comments].sort((a, b) => a.createdAt - b.createdAt);
  let handover: Handover | undefined, start = 0;
  byTime.forEach((c, i) => { const h = handoverOf(c); if (h) { handover = h; start = i + 1; } });
  const after = byTime.slice(start).filter(c => !c.from);
  if (handover) {
    const to = handover.to;
    const back = after.filter(c => c.author.id === to && BACK.test(c.body)).at(-1);
    if (back && holder !== to) return { handover, answer: "returned", answeredAt: back.createdAt, ...(rest(back.body) ? { why: rest(back.body) } : {}) };
    // Somebody passed it on without a note: the old hand-over says nothing about the person who holds it now.
    if (holder !== to) { handover = undefined; }
  }
  const took = holder ? after.filter(c => c.author.id === holder && (TOOK.test(c.body) || BACK.test(c.body) || progressNote(c))).at(-1) : undefined;
  const taken = took && !BACK.test(took.body);
  return { ...(handover ? { handover } : {}), answer: taken ? "taken" : "waiting", ...(taken ? { answeredAt: took.createdAt } : {}) };
}

// ---- closing the loop: whoever gave the task answers a "Finished" note

/** The whole first line, as it is written here: "Looks good. Thanks!" is an ordinary comment. */
const LOOKS_GOOD = /^Looks good\. @\{(?:user:)?([^{}:\s]+)\}$/;
const NOT_YET = /^Not finished yet\. @\{(?:user:)?([^{}:\s]+)\}$/;
/** What is missing, told to whoever finished it. The task goes back to them in the same press. */
export const notYetBody = (holder: string, missing: string): string => `Not finished yet. ${mention(holder)}\n${missing.trim()}`;

/** What a comment answers to finished work, and whom. `missing` is empty when it looks good. */
export function lookedOver(c: HandoverComment): { word: "good" | "missing"; holder: string; missing: string } | undefined {
  if (c.from) return undefined;
  const first = c.body.split("\n")[0]?.trim() ?? "", good = LOOKS_GOOD.exec(first)?.[1], not = NOT_YET.exec(first)?.[1];
  return good ? { word: "good", holder: good, missing: "" } : not ? { word: "missing", holder: not, missing: rest(c.body) } : undefined;
}

export interface FinishedRound {
  /** The holder's newest "Finished" note since the task last changed hands with a note. */
  note: { id: string; by: { id: string; name: string }; what: string; at: number };
  /** The giver's newest answer to that note. */
  answer?: { id: string; by: { id: string; name: string }; word: "good" | "missing"; missing: string; at: number };
}
/** The last round of work that `holder` finished for `giver`. Only what the two of them wrote counts. */
export function finishedRound(comments: readonly HandoverComment[], holder: string, giver: string): FinishedRound | undefined {
  let round: FinishedRound | undefined;
  for (const c of [...comments].sort((a, b) => a.createdAt - b.createdAt)) {
    if (c.from) continue;
    const what = c.author.id === holder ? finishedNote(c) : undefined, said = c.author.id === giver ? lookedOver(c) : undefined;
    if (handoverOf(c) || BACK.test(c.body)) round = undefined;
    else if (what !== undefined) round = { note: { id: c.id, by: c.author, what, at: c.createdAt } };
    else if (round && said?.holder === holder) round = { note: round.note, answer: { id: c.id, by: c.author, word: said.word, missing: said.missing, at: c.createdAt } };
  }
  return round;
}

// ---- the same for whoever asked for the work with a request form

/** The line a form's answers end with (`answersText` in apps/teamboard/src/forms.ts). */
const WITH_FORM = /^Asked with the form “.+”\.$/m;
/** Who asked for this task with a request form, for an app that cannot read the board's own list of requests: it was made by them. */
export const askerIn = (task: { notes?: unknown; createdBy?: { id: string } | null }): string | undefined =>
  typeof task.notes === "string" && WITH_FORM.test(task.notes) ? task.createdBy?.id.replace(/^user:/, "") || undefined : undefined;

/** A task's notes for a copy of it, without the lines that say it was asked for: whoever makes the copy asked for nothing. */
export const withoutAsked = (notes: string): string => (WITH_FORM.test(notes) ? notes.replace(/(?:^|\n)\n?Asked with the form “[^\n]+”\.(?=\n|$)/g, "").replace(/^\n+/, "") : notes);

/** The asker's answer is written as the giver's is, and names nobody when nobody has the task. */
export const askerGoodBody = (holder: string): string => (holder ? looksGoodBody(holder) : "Looks good.");
export const askerNotYetBody = (holder: string, missing: string): string => (holder ? notYetBody(holder, missing) : `Not finished yet.\n${missing.trim()}`);
/** What whoever asked for a task is asked once it is done: on its page, in their list of requests and at the end of the message that tells them. */
export const ASKED_WORDS = "Is this what you needed?";
const ASKER_SAID = /^(Looks good|Not finished yet)\.(?: @\{(?:user:)?[^{}:\s]+\})?$/;

export interface AskedRound {
  /** The newest "Finished" note of this round: a task may be done without one. */
  note?: FinishedRound["note"];
  answer?: FinishedRound["answer"];
  /** When this round began, as far as the comments say. */
  since: number;
}
/**
 * Where the work stands for `asker`. "Looks good" holds until somebody says what is missing or the task changes hands with a note,
 * so a "Finished" note that comes after it asks nobody again. One given to a "Ready for review" note is about that look alone.
 */
export function askedRound(comments: readonly HandoverComment[], asker: string, o: { holder?: string | undefined; giver?: string | undefined }): AskedRound {
  let round: AskedRound = { since: 0 };
  for (const c of [...comments].sort((a, b) => a.createdAt - b.createdAt)) {
    if (c.from) continue;
    const at = c.createdAt, theirs = c.author.id === asker, [first = "", ...more] = c.body.split("\n");
    const word = theirs || c.author.id === o.giver ? ASKER_SAID.exec(first.trim())?.[1] : undefined;
    const what = !theirs && (!o.holder || c.author.id === o.holder) ? finishedNote(c) : undefined;
    if (handoverOf(c) || BACK.test(c.body)) round = { since: at };
    else if (what !== undefined) round = { note: { id: c.id, by: c.author, what, at }, since: at, ...(round.answer?.word === "good" ? { answer: round.answer } : {}) };
    else if (word === "Not finished yet") round = { since: at, ...(theirs ? { answer: { id: c.id, by: c.author, word: "missing", missing: more.join("\n").trim(), at } } : {}) };
    else if (word && theirs && !comments.some((x) => x.id === c.thread?.parentId && readyNote(x) !== undefined)) round = { ...round, answer: { id: c.id, by: c.author, word: "good", missing: "", at } };
  }
  return round;
}

// ---------------------------------------------------------------- how is it going?
//
// The giver asks with one press, and whoever has the task answers in one: on track, stuck, or a new date. The lines are the ones
// Board writes and reads (apps/teamboard/src/howGoing.ts), so a question asked in one app is answered in the other. An answer
// ends with the task's status, which is how Board knows that it still holds.

const HOW = /^@\{(?:user:)?([^{}:\s]+)\} How is this going\?$/;
/** Without a name in front, the holder said it by themselves and nobody in particular is told. */
const TELL = /^(?:@\{(?:user:)?([^{}:\s]+)\} (?:@\{[^{}\s]+\} )*)?(On track|Slower than planned|I'm stuck)(?:\.|: (.+))$/;
const STATUS = "Status: ", DUE = "New due date: ";
const KINDS = { "On track": "track", "Slower than planned": "slow", "I'm stuck": "stuck" } as const;
export type ProgressKind = (typeof KINDS)[keyof typeof KINDS];
/** `words` as they stand after a name: "On track", "Stuck: waiting for the printer", "Moved to Friday 8 January, was Monday 4". */
export interface Progress { kind: ProgressKind; /** Who is told, "" when it names nobody. */ to: string; words: string }

/** One line in which an @ tells nobody: a word joiner, which nobody sees, keeps it from being a mention. */
const placeWords = (place: string | null | undefined) => line(place ?? "").replace(/@/g, "@\u2060") || "not known";
const statusLine = (place: string | null | undefined) => STATUS + placeWords(place);
const tellBody = (asker: string, say: keyof typeof KINDS, words: string, more: string[], place: string | null | undefined) =>
  [`${mention(asker)} ${say}${line(words) ? `: ${line(words)}` : "."}`, ...more, statusLine(place)].join("\n");
export const askHowBody = (holder: string) => `${mention(holder)} How is this going?`;
/** `place`: the name of the column the task is in. */
export const trackBody = (asker: string, place?: string | null) => tellBody(asker, "On track", "", [], place);
export const stuckBody = (asker: string, why = "", place?: string | null) => tellBody(asker, "I'm stuck", why, [], place);
/** The due date was changed: the old and the new one, so that nobody has to look up what it was. */
export const movedBody = (asker: string, from: string | null | undefined, to: string, place?: string | null) =>
  tellBody(asker, "Slower than planned", movedWords(from, to).replace(/^M/, "m"), [DUE + fullDate(to)], place);

/** Whom this text asks how a task is going. For a list that has the text but not who wrote it. */
export const asksHow = (body: string): string | undefined => HOW.exec(body.trim())?.[1];
/** The same text as a person reads it in a list: without the last line, which is for Board, and with a new date said once. */
export function progressRead(body: string): string {
  const [first = "", ...more] = body.trim().split("\n");
  if (!TELL.test(first) || !more.at(-1)?.startsWith(STATUS) || more.slice(0, -1).some(l => !l.startsWith(DUE))) return body;
  return [first, ...(/ moved to /.test(first) ? [] : more.slice(0, -1))].join("\n");
}
export function progressNote(c: HandoverComment): Progress | undefined {
  if (c.from) return undefined;
  const [first = "", ...more] = c.body.trim().split("\n"), m = TELL.exec(first), status = more.pop();
  if (!m || !status?.startsWith(STATUS) || more.some(l => !l.startsWith(DUE))) return undefined;
  const say = m[2] as keyof typeof KINDS, said = m[3] ?? "", name = say === "I'm stuck" ? "Stuck" : say;
  const moved = /^moved to /.test(said), due = more[0]?.slice(DUE.length);
  return { kind: KINDS[say], to: m[1] ?? "", words: moved ? said.replace(/^m/, "M") : [said ? `${name}: ${said}` : name, due && `due ${due} now`].filter(Boolean).join(", ") };
}

// Days, in words. A task's date is a calendar day (`2027-01-08`); a comment's time is read on this person's own clock.
const DAY = 86_400_000;
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
/** A calendar day as a number that counts days; undefined for text that is no day. */
const dayOf = (iso: string | null | undefined): number | undefined => {
  const at = iso && /^\d{4}-\d{2}-\d{2}$/.test(iso) ? Date.parse(`${iso}T00:00:00Z`) : Number.NaN;
  return Number.isNaN(at) ? undefined : at / DAY;
};
const localDay = (ms: number) => { const d = new Date(ms); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY; };
const parts = (day: number) => { const d = new Date(day * DAY); return { weekday: DAYS[d.getUTCDay()] ?? "", date: d.getUTCDate(), month: MONTHS[d.getUTCMonth()] ?? "", year: d.getUTCFullYear() }; };
/** "Friday 8 January", "Friday, January 8". */
export const dateWords = (iso: string, withYear = false): string => { const day = dayOf(iso); if (day === undefined) return iso; const p = parts(day); return sayDate(p.date, p.month, withYear ? p.year : undefined, p.weekday); };
/** "8 January 2027", "January 8, 2027". */
const fullDate = (iso: string): string => { const day = dayOf(iso); if (day === undefined) return iso; const p = parts(day); return sayDate(p.date, p.month, p.year); };
/** "Moved to Friday 8 January, was Monday 4", "Moved to Friday, January 8, was Monday, January 4"; the month and the year only where they are needed to tell the two apart. */
export function movedWords(from: string | null | undefined, to: string): string {
  const a = dayOf(from), b = dayOf(to);
  if (b === undefined) return `Moved to ${to}`;
  if (a === undefined) return `Moved to ${dateWords(to)}, had no date before`;
  const was = parts(a), now = parts(b), far = Math.abs(b - a) > 300;
  const old = !far && was.month === now.month && !monthFirst() ? `${was.weekday} ${was.date}` : sayDate(was.date, was.month, far ? was.year : undefined, was.weekday);
  return `Moved to ${dateWords(to, far)}, was ${old}`;
}
/** "today", "yesterday", "Monday", "5 January": when something was said. */
export function saidDay(ms: number, now: number): string {
  const day = localDay(ms), ago = localDay(now) - day, p = parts(day);
  return ago <= 0 ? "today" : ago === 1 ? "yesterday" : ago < 7 ? p.weekday : sayDate(p.date, p.month);
}

/** The same inside a sentence: "today", "on Monday". */
const onDay = (ms: number, now: number): string => { const day = saidDay(ms, now); return day === "today" || day === "yesterday" ? day : `on ${day}`; };

/** Working days without news before a task counts as quiet, and how close its date is when one day is enough. */
export const QUIET_WORKDAYS = 3;
export const NEAR_DAYS = 2;
/** The working days after the day of `from`, up to and with the day of `now`. */
function workdaysSince(from: number, now: number): number {
  const first = localDay(from), last = localDay(now);
  if (last - first > 14) return 10; // long enough, whatever days they were
  let n = 0;
  for (let day = first + 1; day <= last; day++) if (![0, 6].includes(new Date(day * DAY).getUTCDay())) n++;
  return n;
}
/** Nothing new since `at` for long enough to ask: a few working days, or one day when it is due within two days or late. */
export function isQuietSince(at: number, due: string | null | undefined, now: number): boolean {
  const day = dayOf(due), today = localDay(now);
  if (!(at > 0) || localDay(at) >= today) return false;
  return (day !== undefined && day - today <= NEAR_DAYS) || workdaysSince(at, now) >= QUIET_WORKDAYS;
}

export interface Going {
  /** When the giver last asked the holder something about it. */
  askedAt?: number;
  /** The newest thing the holder said about how it goes: one of the answers above, or any comment after the question. */
  said?: { at: number; words: string };
  /** The last sign of life: a change to the task, or anything the holder wrote. */
  newsAt: number;
}
/** One of Mini's own notes ("Ready for review. @{…}") names somebody without asking them anything. */
const OWN_NOTE = /^[^@\n]*\.\s+@\{[^{}]+\}/;
const names = (body: string, id: string) => body.includes(mention(id)) || body.includes(mention(`user:${id}`));

/** What the comments say of a task that `giver` gave to `holder`, since it was last handed over. `changedAt`: its last change. */
export function goingOf(comments: readonly HandoverComment[], o: { giver: string; holder: string; changedAt: number }): Going {
  const own = comments.filter(c => !c.from).sort((a, b) => a.createdAt - b.createdAt);
  const since = own.slice(own.map(c => handoverOf(c)?.to === o.holder).lastIndexOf(true) + 1);
  const reminded = (c: HandoverComment) => { const r = remindNote(c.body); return r?.about === "answer" && r.to === o.holder; };
  const asked = since.filter(c => c.author.id === o.giver && ((names(c.body, o.holder) && !handoverOf(c) && !OWN_NOTE.test(c.body)) || reminded(c))).at(-1);
  const theirs = since.filter(c => c.author.id === o.holder);
  const said = theirs.filter(c => progressNote(c) || (asked && c.createdAt >= asked.createdAt && !TOOK.test(c.body))).at(-1);
  // Told to the giver, so their own name in front of the words or behind Mini's says nothing.
  const plain = (c: HandoverComment) => progressNote(c)?.words ?? line([mention(o.giver), mention(`user:${o.giver}`)].reduce((text, m) => text.split(m).join(""), c.body));
  return {
    ...(asked ? { askedAt: asked.createdAt } : {}), ...(said ? { said: { at: said.createdAt, words: plain(said) } } : {}),
    newsAt: Math.max(o.changedAt, theirs.at(-1)?.createdAt ?? 0),
  };
}

/** What the giver reads about it, "" when there is nothing to add, and whether asking is worth a press now. */
export function goingWords(g: Going, o: { name: string; due: string | null | undefined; now: number; /** Names a person mentioned in what was said. */ nameOf?: (id: string) => string | undefined }): { words: string; ask: boolean } {
  const quiet = isQuietSince(g.newsAt, o.due, o.now), open = g.askedAt !== undefined && g.askedAt > g.newsAt;
  const ask = quiet && (g.askedAt === undefined || isQuietSince(g.askedAt, o.due, o.now));
  const text = g.said?.words.replace(/@\{(?:user:)?([^{}\s]+)\}/g, (_, id: string) => o.nameOf?.(id) ?? "someone") ?? "";
  const words = Array.from(text), said = words.length > 160 ? `${words.slice(0, 159).join("").trimEnd()}…` : text;
  if (open) return { words: `You asked ${onDay(g.askedAt ?? 0, o.now)}. No answer yet`, ask };
  if (quiet) return { words: `No news since ${saidDay(g.newsAt, o.now)}${said && g.said && g.said.at >= g.newsAt ? `, when ${o.name} said: ${said}` : ""}`, ask };
  return { words: said && g.said ? `${o.name}, ${saidDay(g.said.at, o.now)}: ${said}` : "", ask: false };
}

/** The question that waits for this holder: the newest one, until they say something. "I have this" is no answer to it. */
export function askedOf(comments: readonly HandoverComment[], me: string): { id: string; by: { id: string; name: string }; at: number } | undefined {
  const own = comments.filter(c => !c.from).sort((a, b) => a.createdAt - b.createdAt);
  const ask = own.filter(c => c.author.id !== me && asksHow(c.body) === me).at(-1);
  return ask && !own.some(c => c.author.id === me && c.createdAt >= ask.createdAt && !TOOK.test(c.body)) ? { id: ask.id, by: ask.author, at: ask.createdAt } : undefined;
}
/** What this holder last said about how it goes, and to whom. */
export function toldBy(comments: readonly HandoverComment[], me: string): (Progress & { at: number }) | undefined {
  const last = comments.filter(c => c.author.id === me && progressNote(c)).sort((a, b) => a.createdAt - b.createdAt).at(-1), note = last && progressNote(last);
  return note && { ...note, at: last.createdAt };
}

// ---------------------------------------------------------------- stuck, and who can help
//
// Whoever has a task says that they are stuck, and everybody who sees the task reads it. "I can help" is one comment under that
// answer which names the holder, so they are told. Board and Portal's Project Home show both from here.

const HELP = /^I can help\. @\{(?:user:)?([^{}:\s]+)\}$/;
export const canHelpBody = (holder: string): string => `I can help. ${mention(holder)}`;
/** Whom this text offers help. For a list that has the text but not who wrote it. */
export const helpOffer = (body: string): string | undefined => HELP.exec(body.trim())?.[1];

/** How long "I'm stuck" is shown: the day it was said always stands beside it. */
export const STUCK_MS = 30 * DAY;
export interface Helper { id: string; name: string; at: number; /** The comment that says so, for a reply. */ comment: string; /** The holder has answered it. */ answered?: true }
export interface Stuck { /** The comment that says it. */ id: string; by: { id: string; name: string }; at: number; /** What is in the way, "" when they did not say. */ words: string; /** The status the task had then, as the comment has it. */ place: string; /** Each once, in the order they offered. */ helpers: Helper[] }

/**
 * What stands in the holder's way, when that is the newest thing they said about how it goes. Another answer, "Finished", "Ready
 * for review" and any change of hands end it. An offer counts for the answer it was made to: a new "I'm stuck" may be about
 * something else.
 */
export function stuckOf(comments: readonly HandoverComment[], holder: string): Stuck | undefined {
  let stuck: Stuck | undefined;
  for (const c of [...comments].sort((a, b) => a.createdAt - b.createdAt)) {
    if (c.from) continue;
    const mine = c.author.id === holder, said = mine ? progressNote(c) : undefined;
    if (said) stuck = said.kind === "stuck"
      ? { id: c.id, by: c.author, at: c.createdAt, words: said.words.replace(/^Stuck(?:: )?/, ""), place: c.body.trim().split("\n").at(-1)?.slice(STATUS.length).trim() ?? "", helpers: [] } : undefined;
    else if (handoverOf(c) || BACK.test(c.body) || (mine && (finishedNote(c) !== undefined || readyNote(c) !== undefined))) stuck = undefined;
    else if (mine) { const to = stuck?.helpers.find(h => h.comment === c.thread?.parentId); if (to) to.answered = true; }
    else if (stuck && helpOffer(c.body) === holder && !stuck.helpers.some(h => h.id === c.author.id)) stuck.helpers.push({ id: c.author.id, name: c.author.name, at: c.createdAt, comment: c.id });
  }
  return stuck;
}
/**
 * Does it still hold of an open task that its holder has now? Moving the card does not say that the way is free, it may have gone
 * to "Blocked"; work that has gone on to a review since then does.
 */
export const stillStuck = (s: Pick<Stuck, "at" | "place">, task: { place: string | null | undefined; inReview: boolean }, now: number): boolean =>
  now - s.at < STUCK_MS && (!task.inReview || s.place === placeWords(task.place));

const several = (names: readonly string[]) => names.length < 2 ? names[0] ?? "" : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
/** "Cy is helping", "You and Cy are helping", and to the holder "Cy can help". "" when nobody offered. The words are the ones Check-ins has. */
export function helpingWords(helpers: readonly { id: string; name: string }[], me: string, holder: string): string {
  const others = helpers.filter(h => h.id !== me).map(h => h.name), all = [...(others.length < helpers.length ? ["You"] : []), ...others];
  const names = several(all.length > 3 ? [...all.slice(0, 2), `${all.length - 2} others`] : all);
  return !names ? "" : me === holder ? `${names} can help` : `${names} ${all.length === 1 && others.length ? "is" : "are"} helping`;
}

// ---------------------------------------------------------------- a reminder
//
// Somebody asked for a look, handed a task over or asked for approval, and nothing came back. The reminder is one short comment
// under what was asked. It is no new ask: whatever answers the ask answers the reminder too.

/** What is waited for: a look at the work, an answer to a hand-over, or a decision on an approval. */
export type WaitsFor = "look" | "answer" | "decision";
const REMINDS = /^Still waiting for your (look|answer|decision)\. @\{(?:user:)?([^{}:\s]+)\}$/;
const READY_FOR = /^Ready for review\. @\{(?:user:)?([^{}:\s]+)\}/;
export const remindBody = (to: string, about: WaitsFor): string => `Still waiting for your ${about}. ${mention(to)}`;
/** Whom this text reminds, and of what. For a list that has the text but not who wrote it. */
export function remindNote(body: string): { about: WaitsFor; to: string } | undefined {
  const m = REMINDS.exec(body.trim());
  return m?.[2] ? { about: m[1] as WaitsFor, to: m[2] } : undefined;
}

/** Something that was asked and has no answer yet. */
export interface OpenAsk {
  about: WaitsFor;
  /** The comment that asks, by whom and when. */
  id: string; by: { id: string; name: string }; at: number;
  /** Who was asked; nobody by name for an approval, which any approver may give. */
  to?: string;
  /** The newest reminder, or question how it goes, since then. */
  remindedAt?: number;
}
/**
 * The newest ask of this kind, while nothing came back: undefined once whoever was asked wrote anything on the task, or, for a
 * look, once a teammate said that it looks good. Whether the task itself still waits (its column, who has it, its approval) is
 * for the caller to say.
 */
export function openAsk(comments: readonly HandoverComment[], about: WaitsFor): OpenAsk | undefined {
  const own = comments.filter(c => !c.from).sort((a, b) => a.createdAt - b.createdAt);
  const asks = (c: HandoverComment) => about === "look" ? readyNote(c) !== undefined : about === "answer" ? handoverOf(c) !== undefined : askedNote(c) !== undefined || sentBackNote(c) !== undefined;
  const at = own.map(asks).lastIndexOf(true), ask = own[at];
  if (!ask || (about === "decision" && askedNote(ask) === undefined)) return undefined;
  const to = about === "look" ? READY_FOR.exec(ask.body)?.[1] : about === "answer" ? handoverOf(ask)?.to : undefined, by = ask.author.id;
  if (about !== "decision" && (!to || to === by)) return undefined;
  const after = own.slice(at + 1);
  if (to && after.some(c => c.author.id === to || (about === "look" && c.author.id !== by && looksGoodTo(own, ask, c)))) return undefined;
  const reminds = (c: HandoverComment) => { const r = remindNote(c.body); return r ? r.about === about && (!to || r.to === to) : about === "answer" && asksHow(c.body) === to; };
  const last = after.filter(reminds).at(-1);
  return { about, id: ask.id, by: ask.author, at: ask.createdAt, ...(to ? { to } : {}), ...(last ? { remindedAt: last.createdAt } : {}) };
}

/** "Reminded today", for the one who waits and for the one who is reminded; "" when nobody was. */
export const remindedWords = (at: number | undefined, now: number): string => (at ? `Reminded ${onDay(at, now)}` : "");
/** What whoever asked reads, whether that is worth saying yet (`late`), and whether a reminder is worth a press now: once a day at most. */
export function waitWords(ask: OpenAsk, o: { /** Who was asked. */ name: string; due: string | null | undefined; now: number }): { words: string; late: boolean; remind: boolean } {
  const quiet = isQuietSince(ask.at, o.due, o.now), on = onDay(ask.at, o.now), reminded = remindedWords(ask.remindedAt, o.now);
  const said = ask.about === "look" ? `${o.name} has not looked yet. Asked ${on}` : ask.about === "answer" ? `${o.name} has not answered yet. Handed over ${on}` : `Nobody has decided yet. Asked ${on}`;
  return { words: reminded ? `${said}. ${reminded}` : said, late: quiet || !!reminded, remind: quiet && !(ask.remindedAt && localDay(ask.remindedAt) >= localDay(o.now)) };
}

/** A comment as the Portal answers it, or null for one that is not whole. An account's id stands before a person's own inside Mini; it is cut off. */
export function readComment(v: unknown): HandoverComment | null {
  const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x), str = (x: unknown) => (typeof x === "string" ? x : "");
  if (!isObj(v) || !str(v.id)) return null;
  const a = isObj(v.author) ? v.author : {}, t = isObj(v.thread) ? v.thread : null, id = str(a.id);
  return { id: str(v.id), author: { id: id.slice(id.lastIndexOf("/") + 1), name: str(a.name) || "Someone" }, from: str(v.from) || null, body: str(v.body), createdAt: Number(v.createdAt) || 0, thread: t && { parentId: str(t.parentId) || null } };
}

/** The newest thing one of the two said to the other. */
export interface LastWord { mine: boolean; at: number; body: string; /** They say it is done, or ready for a look: there is nothing to ask. */ says?: "finished" | "ready" }
/** What `holder` and `me`, who gave them the task, last said to each other on it. The hand-over's own words and "I have this" are not a word about how it goes, and what a bot says is not theirs. */
export function lastWord(said: readonly HandoverComment[], holder: string, me: string): LastWord | null {
  let last: LastWord | null = null;
  for (const c of said) {
    if (c.from || c.createdAt < (last?.at ?? 0)) continue;
    const word = { at: c.createdAt, body: c.body };
    if (c.author.id === holder && !TOOK.test(c.body)) last = { mine: false, ...word, ...(finishedNote(c) !== undefined ? { says: "finished" } : readyNote(c) !== undefined ? { says: "ready" } : {}) };
    else if (c.author.id === me && !isHandoverNote(c.body) && (c.body.includes(`{${holder}}`) || c.body.includes(`{user:${holder}}`))) last = { mine: true, ...word };
  }
  return last;
}
