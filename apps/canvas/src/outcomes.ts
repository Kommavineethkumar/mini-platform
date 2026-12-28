// What came of this board: the tasks made from it (boardTasks.ts, and a workshop's follow-ups), and the questions one person asked
// another in its comments (asks.ts), as one list with a count in plain words, and as text to copy or share. Nothing is kept for it:
// the tasks live on the Board, the questions in the comments, and this only reads them together. Pure; useOutcomes.tsx wires it to the
// board and OutcomesPanel.tsx draws it.
import { askState, type AskState } from "./asks";
import type { ShapeTask, Standing } from "./boardTasks";
import type { Author, ThreadId, ThreadView } from "./feedback";
import { shownWords, type ShownState } from "./frameStands";
import { ideaSession, workshopName, type Lead } from "./voteLeads";
import type { ShapeId } from "./model";
import { ownSession, type Stored } from "./workshop";

const oneLine = (s: string): string => s.replace(/\s+/g, " ").trim();
const cut = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, "").trimEnd()}…` : s);
const named = (a: Author): string => oneLine(a.name) || "Someone";
/** The most of a comment one row shows. */
const WORDS_MAX = 200;

// ------------------------------------------------------------------ the tasks

/** A task this board made. `shape`: where it was made, null when that is no longer on the board. */
export interface MadeTask { task: string; title: string; from: { is: "shape"; shape: ShapeId | null } | { is: "workshop"; name: string; /** Who had it when it was published. */ was: string } }

export function madeTasks(links: ReadonlyMap<ShapeId, ShapeTask>, has: (id: ShapeId) => boolean, workshop: readonly Stored<unknown>[], /** The frame or shape a comment is about, for a task made from one. */ about: (id: ShapeId) => ShapeId | null = () => null): MadeTask[] {
  const out = new Map<string, MadeTask>();
  for (const l of links.values()) {
    if (l.state !== "made") continue;
    const idea = ideaSession(l.shape);
    out.set(l.task, { task: l.task, title: l.title, from: idea ? { is: "workshop", name: workshopName(workshop, idea), was: "" } : { is: "shape", shape: has(l.shape) ? l.shape : about(l.shape) } });
  }
  for (const e of workshop) {
    const s = ownSession(e);
    if (s?.stage !== "published" || s.publication?.state !== "published") continue;
    for (const t of s.publication.tasks ?? []) if (!out.has(t.id)) out.set(t.id, { task: t.id, title: t.title, from: { is: "workshop", name: oneLine(s.title), was: t.assignee?.name ?? "" } });
  }
  return [...out.values()];
}

export interface TaskRow extends MadeTask { standing: Standing }
const order = (s: Standing): number => (s.is === "gone" ? 3 : s.is === "unknown" ? 1 : s.state.done ? 2 : 0);
/** Each with where it stands and the title it has now: what is still open first, then the done, then what was deleted. */
export function taskRows(made: readonly MadeTask[], stand: (task: string) => Standing): TaskRow[] {
  return made.map((m) => { const standing = stand(m.task); return { ...m, title: (standing.is === "known" && standing.state.title) || m.title, standing }; })
    .sort((a, b) => order(a.standing) - order(b.standing));
}

// ------------------------------------------------------------------ the questions

/** `closed`: the thread was resolved, and the one who was asked had not answered in it. */
export type QuestionState = AskState | "closed";
export interface Question {
  thread: ThreadId; text: string; to: Author; by: Author; state: QuestionState;
  /** When it was asked last, and when the one asked said they are on it. */
  at: number; on?: number;
  /** What they answered, or who closed it. */
  answer?: string; closedBy?: Author;
  /** The frame it was asked about is gone; the comment is still there. */
  orphan: boolean;
}

/** The question without the name it begins with, as the sentence it then is: the row says who is asked. */
function asked(text: string, to: Author): string {
  const words = oneLine(text), at = `@${oneLine(to.name)}`;
  const rest = words.toLowerCase().startsWith(at.toLowerCase()) && !/^[\p{L}\p{N}_]/u.test(words.slice(at.length)) ? words.slice(at.length).replace(/^[\s,.:;]+/, "") : words;
  const said = rest || words, first = String.fromCodePoint(said.codePointAt(0) ?? 32);
  return cut(rest ? first.toLocaleUpperCase() + said.slice(first.length) : said, WORDS_MAX);
}

export function questionsOf(views: readonly ThreadView[]): Question[] {
  const out: Question[] = [];
  for (const v of views) {
    const ask = v.value.ask, done = v.value.resolved;
    if (!ask || v.pending) continue;
    const at = ask.after === undefined ? -1 : v.replies.findIndex((r) => r.id === ask.after);
    // Whether it was answered is told as if the thread were open; closing it without an answer is another thing.
    const state = askState(done ? { value: { ...v.value, resolved: null }, replies: v.replies } : v) ?? "waiting";
    const since = v.replies.filter((r, i) => r.value.author.id === ask.to.id && (at >= 0 ? i > at : ask.after === undefined || r.value.created >= ask.at));
    const answer = state === "answered" ? since.at(-1)?.value.text : undefined;
    out.push({
      thread: v.id, text: asked((at >= 0 ? v.replies[at]?.value.text : undefined) ?? v.value.text, ask.to), to: ask.to, by: ask.by, orphan: v.orphan, at: ask.at, ...(ask.on === undefined ? {} : { on: ask.on }),
      state: done && state !== "answered" ? "closed" : state, ...(answer ? { answer: cut(oneLine(answer), WORDS_MAX) } : {}), ...(done && state !== "answered" ? { closedBy: done.by } : {}),
    });
  }
  return out;
}
export const isWaiting = (q: Pick<Question, "state">): boolean => q.state === "waiting" || q.state === "on";

/** "Waiting for Ben", "Ben is on it", "Ben: yes, go ahead", "Closed by Asha". `me`: the reader, who is "you"; null in words for others. */
export function questionWords(q: Question, me: string | null): string {
  const mine = q.to.id === me, who = named(q.to);
  if (q.state === "closed") return `Closed by ${q.closedBy?.id === me ? "you" : named(q.closedBy ?? { id: "", name: "" })}`;
  if (q.state === "answered") return q.answer ? `${mine ? "You" : who}: ${q.answer}` : `${mine ? "You" : who} answered`;
  return q.state === "on" ? (mine ? "You are on it" : `${who} is on it`) : `Waiting for ${mine ? "you" : who}`;
}

// ------------------------------------------------------------------ the count

/** "Ben", "Ben and Cleo", "2 for Ben, 1 for Cleo" */
function waitsFor(waiting: readonly Question[], me: string | null): string {
  const by = new Map<string, { name: string; n: number }>();
  for (const q of waiting) { const p = by.get(q.to.id) ?? { name: q.to.id === me ? "you" : named(q.to), n: 0 }; p.n++; by.set(q.to.id, p); }
  const all = [...by.values()], n = waiting.length;
  const [one] = all;
  if (one && all.length === 1) return n === 1 ? `1 question waits for ${one.name}.` : `${n} questions wait for ${one.name}.`;
  return `${n} questions wait for an answer: ${all.map((p) => `${p.n} for ${p.name}`).join(", ")}.`;
}

export const ALL_DONE = "Everything that came of this board is done.";
/**
 * "3 of 5 tasks done. 1 question waits for Ben." A deleted task is not counted, and one whose place is not known is never called open.
 * `whole`: nothing is missing from the list and no workshop is still to be decided, so that it may say that everything is done.
 */
export function countWords(tasks: readonly TaskRow[], questions: readonly Question[], me: string | null, whole = true): string {
  const there = tasks.filter((t) => t.standing.is !== "gone"), known = there.filter((t) => t.standing.is === "known"), n = there.length;
  const done = known.filter((t) => t.standing.is === "known" && t.standing.state.done).length;
  const out: string[] = [];
  if (whole && n && done === n && !questions.some(isWaiting)) return ALL_DONE;
  if (n && !known.length) out.push(`${n} ${n === 1 ? "task" : "tasks"} made here.`);
  else if (n) {
    out.push(n === 1 ? (done ? "The one task is done." : "1 task, not done yet.") : done === n ? `All ${n} tasks done.` : `${done} of ${n} tasks done.`);
    if (known.length < n) out.push(`Where ${n - known.length === 1 ? "1 of them stands" : `${n - known.length} of them stand`} is not known.`);
  }
  const waiting = questions.filter(isWaiting);
  if (waiting.length) out.push(waitsFor(waiting, me));
  else if (questions.length) out.push("No question waits for an answer.");
  return out.join(" ");
}

// ------------------------------------------------------------------ as text

/** Who has a task and where it is, for people who read this away from the board. */
function taskWords(t: TaskRow): string {
  const s = t.standing;
  if (s.is !== "known") return "";
  return s.state.done ? `Done${s.state.holder ? `, ${s.state.holder}` : ""}` : [s.state.holder ?? "Nobody has it yet", s.state.column].filter(Boolean).join(", ");
}
/** A line that ends its sentence, before more is said after it. */
const ended = (s: string): string => (/[.?!…]$/.test(s) ? s : `${s}.`);

/** Agreed, and as it was when that was said. Anything else is still open. */
export const isAgreed = (f: Pick<ShownState, "state" | "changed">): boolean => f.state === "agreed" && !f.changed;
/** "1 of 2 frames agreed" */
export const framesWords = (frames: readonly ShownState[]): string => `${frames.filter(isAgreed).length} of ${frames.length} ${frames.length === 1 ? "frame" : "frames"} agreed`;
export const votesWords = (n: number): string => `${n} ${n === 1 ? "vote" : "votes"}`;

/** The list as words a person can change before they go anywhere. Names, never "you", and no task that was deleted. */
export function outcomesText(board: string, tasks: readonly TaskRow[], questions: readonly Question[], more: { frames?: readonly ShownState[]; leads?: readonly Lead[]; whole?: boolean } = {}): string {
  const frames = more.frames ?? [], open = frames.filter((f) => !isAgreed(f));
  const there = tasks.filter((t) => t.standing.is !== "gone"), waiting = questions.filter(isWaiting), over = questions.filter((q) => !isWaiting(q));
  const part = (name: string, lines: readonly string[]) => (lines.length ? [["", name, ...lines.map((l) => `- ${l}`)].join("\n")] : []);
  return [
    `What came of the canvas ${oneLine(board)}`, countWords(there, questions, null, more.whole) || (frames.length ? `${framesWords(frames)}.` : ""),
    ...part("Tasks", there.map((t) => { const w = taskWords(t); return w ? `${ended(t.title)} ${ended(w)}` : t.title; })),
    ...part("Waiting for an answer", waiting.map((q) => `${ended(q.text)} ${ended(questionWords(q, null))}`)),
    ...part("Nothing came of these yet", (more.leads ?? []).map((l) => `${ended(l.title)} ${votesWords(l.votes)}.`)),
    ...part("Agreed frames", frames.filter(isAgreed).map((f) => oneLine(f.name))),
    ...part("Frames still open", open.map((f) => `${ended(oneLine(f.name))} ${shownWords(f)}.`)),
    ...part("Answered", over.map((q) => `${ended(q.text)} ${ended(questionWords(q, null))}`)),
  ].filter((l, i) => l || i > 1).join("\n");
}

/** What a message of the board's chat holds (the Portal's own limit), in bytes. */
export const MESSAGE_BYTES = 16 * 1024;
export const tooLong = (text: string): boolean => new TextEncoder().encode(text).length > MESSAGE_BYTES;
/** Words that would call a person by name in the chat (`@{user:…}`) are only words here: sharing a list tells nobody in particular. */
export const plainWords = (text: string): string => text.replace(/@(?=\{)/g, "");
