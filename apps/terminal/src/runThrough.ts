// What people leave behind in a run-through of a runbook (runbook.ts): a short note on a step, and the record that is kept once it is
// finished or started over. Pure. A record holds what the team's ticks and notes said, and nothing else: never a command, a folder or
// what a terminal printed. What comes in was written by a teammate, so it is checked, bounded and cleaned before it is shown.
import { coverText, isRec, plainName, readAt, secretsIn, stored } from "./commandShare";
import { STEPS_MAX, bookId, isId, oneLine } from "./runbook";
import type { TeamRunbook } from "./runbookRoom";

export const STEP_NOTE_MAX = 140;
/** Earlier run-throughs that one runbook keeps. */
export const RUNS_KEPT = 5;
const NOTES_MOST = 20, PEOPLE_MOST = 30;
/** A record stays small beside the commands in the same room: notes that do not fit are counted, and not kept. */
const RECORD_BYTES = 6 * 1024;

/** One person's note on one step, in the run-through `run`. */
export interface StepNote { v: 1; kind: "note"; by: string; at: number; run: string; text: string }
/** `by` kept it. `steps` as they stood then, each with who ticked it; `who` counts in `people`, and a note's `step` in `steps`. */
export interface RunRecord {
  v: 1; kind: "run"; by: string; began: number; ended: number;
  people: { id: string; name: string }[];
  steps: { id: string; who: number[] }[];
  notes: { step: number; who: number; text: string }[];
  /** Notes that did not fit. */
  left: number;
}

export const tidyNote = (text: string): string => oneLine(text, STEP_NOTE_MAX);
/** Read as it goes, like every other text that is shared. */
export const secretsInNote = (text: string): number => secretsIn("", tidyNote(text));
export const coverNote = (text: string): string => coverText(tidyNote(text)).text;

/** Everything somebody ticked or wrote in this run-through. `name`: what teammates call me. */
export function recordOf(b: Pick<TeamRunbook, "steps">, name: string): RunRecord {
  const people: RunRecord["people"] = [], who = b.steps.map((): number[] => []);
  const place = (x: { who: string; by: string; mine: boolean }): number => {
    const i = people.findIndex((p) => p.id === x.who);
    return i >= 0 ? i : people.length < PEOPLE_MOST ? people.push({ id: x.who, name: x.mine ? name : x.by }) - 1 : -1;
  };
  // Whoever ticked a step first comes first, so no step looks skipped for want of room.
  for (let k = 0; b.steps.some((s) => s.ticks[k]); k++) for (const [i, s] of b.steps.entries()) {
    const n = s.ticks[k] ? place(s.ticks[k]) : -1;
    if (n >= 0) who[i]?.push(n);
  }
  const all = b.steps.flatMap((s, step) => s.notes.map((n) => ({ step, n }))).sort((x, y) => y.n.at - x.n.at);
  const notes = all.slice(0, NOTES_MOST).map(({ step, n }) => ({ step, who: place(n), text: n.text })).filter((n) => n.who >= 0);
  const times = b.steps.flatMap((s) => (s.ticks[0] ? [s.ticks[0].at] : []));
  const record: RunRecord = { v: 1, kind: "run", by: name, began: Math.min(...times), ended: Math.max(...times), people, steps: b.steps.map((s, i) => ({ id: s.id, who: who[i] ?? [] })), notes, left: 0 };
  while (notes.length && stored(record) > RECORD_BYTES) notes.pop();
  record.left = all.length - notes.length;
  return record;
}

// ---- coming in

export function readNote(v: unknown): StepNote | null {
  if (!isRec(v) || v.v !== 1 || v.kind !== "note" || typeof v.text !== "string" || !(v.run === "" || isId(v.run))) return null;
  const text = oneLine(v.text.slice(0, STEP_NOTE_MAX * 4), STEP_NOTE_MAX);
  return text ? { v: 1, kind: "note", by: plainName(v.by), at: readAt(v.at), run: v.run, text } : null;
}

/** A record, or null when Terminal could not have written it. */
export function readRecord(v: unknown): RunRecord | null {
  if (!isRec(v) || v.v !== 1 || v.kind !== "run" || !Array.isArray(v.people) || !Array.isArray(v.steps) || !Array.isArray(v.notes)) return null;
  const inPeople = v.people as unknown[], inSteps = v.steps as unknown[], inNotes = v.notes as unknown[];
  if (inPeople.length > PEOPLE_MOST || !inSteps.length || inSteps.length > STEPS_MAX || inNotes.length > NOTES_MOST) return null;
  const at = (n: unknown, of: unknown[]): n is number => typeof n === "number" && Number.isInteger(n) && n >= 0 && n < of.length;
  const people: RunRecord["people"] = [], steps: RunRecord["steps"] = [], notes: RunRecord["notes"] = [];
  for (const p of inPeople) {
    if (!isRec(p) || typeof p.id !== "string" || !p.id || p.id.length > 200) return null;
    people.push({ id: p.id, name: plainName(p.name) });
  }
  for (const s of inSteps) {
    if (!isRec(s) || !isId(s.id) || steps.some((x) => x.id === s.id) || !Array.isArray(s.who) || s.who.length > PEOPLE_MOST || !s.who.every((n) => at(n, inPeople))) return null;
    steps.push({ id: s.id, who: [...new Set(s.who as number[])] });
  }
  for (const n of inNotes) {
    if (!isRec(n) || !at(n.step, inSteps) || !at(n.who, inPeople) || typeof n.text !== "string") return null;
    const text = oneLine(n.text.slice(0, STEP_NOTE_MAX * 4), STEP_NOTE_MAX);
    if (text) notes.push({ step: n.step, who: n.who, text });
  }
  const began = readAt(v.began), ended = readAt(v.ended);
  if (!ended || began > ended || !steps.some((s) => s.who.length)) return null;
  return { v: 1, kind: "run", by: plainName(v.by), began: began || ended, ended, people, steps, notes, left: typeof v.left === "number" && Number.isInteger(v.left) && v.left > 0 && v.left < 1000 ? v.left : 0 };
}

// ---- keys. A note has that of a tick but for the letter. A record has the run-through's own id in it, so two people who finish or
// restart one at the same moment write of the same run-through, and it is shown once.

export const noteKey = (book: string, step: string, me: string) => `n~${bookId(book)}~${step}~${me}`;
/** Where the id of the first run-through stands, which has none. */
const FIRST = "firstrun";
export const recordKey = (book: string, run: string, me: string) => `h~${bookId(book)}~${run || FIRST}~${me}`;
const RECORD = /^h~([a-z0-9]{8,20})~([a-z0-9]{8,20})~([\s\S]+)$/;
/** Which runbook and run-through a record is of, when its key is that of who wrote it. */
export function recordAt(key: string, by: string): { book: string; run: string } | null {
  const m = RECORD.exec(key);
  return m?.[1] && m[2] && m[3] === by ? { book: m[1], run: m[2] === FIRST ? "" : m[2] } : null;
}

// ---- words

const dayOf = (ms: number) => { const d = new Date(ms); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000; };
/** "today", "yesterday", "Tuesday", and the date once a week has passed. */
export function dayWord(ms: number, now: number): string {
  const ago = dayOf(now) - dayOf(ms), d = new Date(ms);
  return ago <= 0 ? "today" : ago === 1 ? "yesterday" : ago < 7 ? d.toLocaleDateString(undefined, { weekday: "long" })
    : d.toLocaleDateString(undefined, { month: "short", day: "numeric", ...(d.getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" }) });
}
/** "2:02 PM to 2:40 PM", with the days when it took more than one. */
export function spanWords(began: number, ended: number, now: number): string {
  const time = (ms: number) => new Date(ms).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  if (dayOf(began) !== dayOf(ended)) return `${dayWord(began, now)} ${time(began)} to ${dayWord(ended, now)} ${time(ended)}`;
  return time(began) === time(ended) ? time(ended) : `${time(began)} to ${time(ended)}`;
}
export const notesWord = (n: number): string => `${n} ${n === 1 ? "note" : "notes"}`;
