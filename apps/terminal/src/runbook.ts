// A team runbook: a short ordered list of steps, each in plain words and with one command at most, and the ticks people put on it in a
// run-through. Pure, like commandShare.ts, whose rules for text and secrets it uses. What goes out is what the dialog shows
// (RunbookDialog.tsx); what comes in was written by a teammate, so it is checked, bounded and cleaned before it is shown.
import { failed, type CmdEntry } from "./cmdLog";
import { NAME_MAX, NOTE_MAX, coverSnippet, coverText, isRec, newId, plainName, plainText, plainWords, readAt, secretsIn, secretsInSnippet, stored, wroteKey } from "./commandShare";

export const STEPS_MAX = 20;
export const STEP_COMMAND_MAX = 1000;
/** Under the 64 KB that one entry of the room may hold. */
const BOOK_BYTES = 56 * 1024;

/** `command` is one line, or "" where there is nothing to run. */
export interface Step { id: string; text: string; command: string }
export interface Runbook { v: 1; kind: "runbook"; by: string; at: number; title: string; steps: Step[] }
/** "tick": the person who wrote it did this step in the run-through `run`. "start": they started that run-through over. */
export interface Mark { v: 1; kind: "tick" | "start"; by: string; at: number; run: string }

/** What the dialog holds while it is written. A step that is new has an id too, so its fields stay its own when steps move. */
export interface BookDraft { /** The one of mine that this changes. */ key?: string; title: string; steps: Step[] }
export const newStep = (): Step => ({ id: newId(), text: "", command: "" });

export const oneLine = (s: string, max: number) => plainWords(s, max).replace(/\s+/g, " ");
/** A tab would ask the shell to complete the line, so none is ever shown or sent. */
export const command = (s: string) => plainText(s).replaceAll("\t", " ").trim();

/** The runbook as it goes: every text cleaned, and steps that nobody wrote in left out. */
export const tidyBook = (d: Pick<BookDraft, "title" | "steps">): Pick<BookDraft, "title" | "steps"> => ({
  title: plainName(d.title),
  steps: d.steps.map((s) => ({ id: s.id, text: oneLine(s.text, NOTE_MAX), command: command(s.command) })).filter((s) => s.text || s.command),
});

/** Why this command cannot stand in a step, or null. */
export const commandProblem = (c: string): string | null =>
  command(c).includes("\n") ? "Keep it to one line. The next command goes in a step of its own."
    : command(c).length > STEP_COMMAND_MAX ? `Keep it under ${STEP_COMMAND_MAX.toLocaleString("en-US")} characters.` : null;

/** Why the runbook cannot go as it stands, or null. */
export function bookProblem(d: Pick<BookDraft, "title" | "steps">): string | null {
  if (!plainName(d.title)) return "Give it a name first.";
  if (d.title.trim().length > NAME_MAX) return `Keep the name under ${NAME_MAX} characters.`;
  const book = tidyBook(d);
  if (!book.steps.length) return "Write at least one step.";
  if (book.steps.length > STEPS_MAX) return `Keep it to ${STEPS_MAX} steps.`;
  for (const [i, s] of d.steps.entries()) {
    if (command(s.command) && !oneLine(s.text, NOTE_MAX)) return `Say in a few words what step ${i + 1} does.`;
    if (commandProblem(s.command)) return `Step ${i + 1}: ${commandProblem(s.command)}`;
  }
  return stored(book) > BOOK_BYTES ? "This is too long to share. Shorten some steps." : null;
}

/** How many values in it, as it goes, still look like a secret. */
export function secretsInBook(d: Pick<BookDraft, "title" | "steps">): number {
  const book = tidyBook(d);
  return book.steps.reduce((n, s) => n + secretsInSnippet(s.text, s.command), secretsIn("", book.title));
}

/** The same with those values covered: in a command each becomes a part that everyone puts their own in. */
export function coverBook<T extends Pick<BookDraft, "title" | "steps">>(d: T): T {
  return { ...d, title: coverText(d.title).text, steps: d.steps.map((s) => ({ ...s, text: coverText(oneLine(s.text, NOTE_MAX)).text, command: coverSnippet(command(s.command)).text })) };
}

/** The steps as they are shared again: one that says something else than before is another step, so an old tick does not vouch for it. */
export function renewSteps(steps: readonly Step[], was: readonly Step[]): Step[] {
  return steps.map((s) => (was.some((w) => w.id === s.id && w.text === s.text && w.command === s.command) ? s : { ...s, id: newId() }));
}

// ---- from the commands a terminal ran (RunbookPick.tsx). Only their text is taken: never a folder, a time or what they printed.

/** Commands this long apart are not one piece of work. */
const REST = 30 * 60_000;
/** Looks around and changes nothing that the next step needs. With anything chained to it, it is work. */
const LOOKS = /^(?:ls|ll|la|dir|cd|pwd|clear|cls|history|exit|git\s+(?:status|log|diff))(?:\s[^;&|<>`\n]*)?$/;
/** Of two that a replayed screen brought back nobody knows when they ran; one with a time came after it. */
const oneStretch = (a: CmdEntry, b: CmdEntry): boolean => {
  const end = a.endedAt ?? a.startedAt;
  return end === null || b.startedAt === null ? end === b.startedAt : b.startedAt - end < REST;
};

/** Which of them start ticked: the latest stretch of work, without what failed, what only looked around, and the earlier runs of one that ran again. */
export function likelySteps(entries: readonly CmdEntry[]): Set<number> {
  const on = new Set<number>(), had = new Set<string>();
  let after: CmdEntry | undefined;
  for (const e of [...entries].reverse()) {
    if (on.size === STEPS_MAX || (after && !oneStretch(e, after))) break;
    after = e;
    const c = command(e.command ?? "");
    if (!c || failed(e) || LOOKS.test(c) || had.has(c) || commandProblem(c)) continue;
    on.add(e.n);
    had.add(c);
  }
  return on;
}

/** A draft with these as its steps, and the words left to write. */
export const draftOfCommands = (commands: readonly string[]): BookDraft => ({ title: "", steps: commands.map((c) => ({ ...newStep(), command: command(c) })) });

// ---- coming in

export const isId = (v: unknown): v is string => typeof v === "string" && /^[a-z0-9]{8,20}$/.test(v);

/** What a room's entry says, made safe to show, or null. Terminal writes none that is cut or has two steps with one id, so neither is one. */
export function readRunbook(v: unknown): Runbook | null {
  if (!isRec(v) || v.v !== 1 || v.kind !== "runbook" || !Array.isArray(v.steps) || !v.steps.length || v.steps.length > STEPS_MAX) return null;
  const title = plainName(v.title), steps: Step[] = [], ids = new Set<string>();
  for (const s of v.steps as unknown[]) {
    if (!isRec(s) || !isId(s.id) || ids.has(s.id) || typeof s.text !== "string" || typeof s.command !== "string") return null;
    const text = oneLine(s.text.slice(0, NOTE_MAX * 4), NOTE_MAX);
    if (!text || commandProblem(s.command)) return null;
    ids.add(s.id);
    steps.push({ id: s.id, text, command: command(s.command) });
  }
  return title ? { v: 1, kind: "runbook", by: plainName(v.by), at: readAt(v.at), title, steps } : null;
}

export function readMark(v: unknown): Mark | null {
  if (!isRec(v) || v.v !== 1 || (v.kind !== "tick" && v.kind !== "start")) return null;
  // A run-through has the id of its start; the first one has none.
  return isId(v.run) || (v.kind === "tick" && v.run === "") ? { v: 1, kind: v.kind, by: plainName(v.by), at: readAt(v.at), run: v.run } : null;
}

// ---- keys, with who wrote it last (commandShare.ts). A tick has one for each person and step, so nobody writes over a teammate's.

export const bookKey = (me: string) => `b~${newId()}~${me}`;
export const isBookKey = (key: string, by: string): boolean => key.startsWith("b~") && wroteKey(key, by);
/** A key as a teammate's link carries it. */
export const looksLikeBook = (key: string): boolean => key.startsWith("b~");
/** The middle of a runbook's key, which its marks carry. */
export const bookId = (key: string): string => key.split("~")[1] ?? "";
export const tickKey = (book: string, step: string, me: string) => `t~${bookId(book)}~${step}~${me}`;
export const startKey = (book: string, me: string) => `o~${bookId(book)}~${me}`;
const MARK = /^(?:[tn]~([a-z0-9]{8,20})~([a-z0-9]{8,20})|[od]~([a-z0-9]{8,20}))~([\s\S]+)$/;
/** Which runbook and step a tick, a note (runThrough.ts), a start or a plan (plan.ts) is for, when its key is that of who wrote it. */
export function markOf(key: string, by: string): { book: string; step: string | null } | null {
  const m = MARK.exec(key);
  return m && m[4] === by ? { book: m[1] ?? m[3] ?? "", step: m[2] ?? null } : null;
}

// ---- words

export const stepsWord = (n: number): string => `${n} ${n === 1 ? "step" : "steps"}`;
export const doneWord = (done: number, all: number): string => (done === all ? `All done, ${stepsWord(all)}` : `${done} of ${all} done`);
