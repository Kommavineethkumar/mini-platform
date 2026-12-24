// Pick several notes (Labs): one job over many notes, done one at a time through Notes' own actions, and its one Undo.
// Pure but for the functions it is handed, so what it does with a note that changed meanwhile, and what it says, can be checked.
import { CHANGED_SINCE, type Note } from "../core";
import { changeTags, type TagChange } from "./tags";

export type JobKind = "pin" | "unpin" | "tag" | "join" | "trash";
export type Stored = Pick<Note, "id" | "text" | "pinned" | "updatedAt">;
/** A note as it was picked. */
export interface Item { id: string; title: string; text: string; updatedAt: number }

/** What was done to one note, and what takes it back. */
export type Done = { id: string; title: string } & (
  | { did: "pin"; spots?: unknown }
  | { did: "unpin"; spots?: unknown }
  | { did: "text"; before: string; after: string; updatedAt: number }
  | { did: "trash"; trashedAt: number }
  | { did: "made"; updatedAt: number });
export interface Left { id: string; title: string; why: string }
export interface JobResult {
  kind: JobKind; total: number; done: Done[]; left: Left[]; stopped: boolean; undo?: boolean;
  tags?: TagChange;
  /** Of a join: the new note, and whether the notes it was made of go to Trash. */
  made?: { id: string; title: string }; tidy?: boolean;
}

export interface JobSteps {
  read(id: string): Promise<Stored>;
  /** Save these words, only while the note is as it was at `updatedAt`. */
  write(id: string, text: string, updatedAt: number, before: string): Promise<Stored>;
  /** Answers what was kept with the pin (its places), for the way back. */
  pin(id: string, pinned: boolean, spots?: unknown): Promise<unknown>;
  /** To Trash, only while the note is as it was at `updatedAt`. Answers when it went. */
  trash(id: string, updatedAt: number): Promise<number>;
  /** Out of Trash, only while it is there since `trashedAt`. */
  restore(id: string, trashedAt: number): Promise<void>;
  create(text: string): Promise<Stored>;
}

export interface JobWatch {
  /** False once the job should end before the next note: the person stopped it, or the view it belongs to is gone. */
  go(): boolean;
  progress(finished: number): void;
  words(error: unknown): string;
}

/** Times a note that keeps changing is read again before it is left alone. */
const TRIES = 3;
const raced = (e: unknown) => String((e as Error)?.message ?? e).includes(CHANGED_SINCE);

/** Why a note was left as it was, in words about that note. */
export function whyLeft(e: unknown, words: (e: unknown) => string, undo = false): string {
  const said = String((e as Error)?.message ?? e);
  if (said.includes(CHANGED_SINCE)) return undo ? "It was changed after this, so it was left as it is now." : "It changed after you picked it, so it was left alone.";
  if (/^No note with id/.test(said)) return "It is not in your notes any more.";
  if (/note is in Trash/.test(said)) return "It is in Trash.";
  if (/changed in Trash after/.test(said)) return "It was changed in Trash. Open Trash to look at it.";
  return words(e);
}

async function each<T extends { id: string; title: string }>(result: JobResult, items: readonly T[], watch: JobWatch, one: (item: T) => Promise<Done | null>, at = 0): Promise<void> {
  for (const [index, item] of items.entries()) {
    if (!watch.go()) { result.stopped = true; return; }
    watch.progress(at + index);
    try { const done = await one(item); if (done) result.done.push(done); }
    catch (e) { result.left.push({ id: item.id, title: item.title, why: whyLeft(e, watch.words, result.undo) }); }
  }
  watch.progress(at + items.length);
}

export async function runPins(items: readonly Item[], pinned: boolean, steps: JobSteps, watch: JobWatch): Promise<JobResult> {
  const kind = pinned ? "pin" : "unpin", result: JobResult = { kind, total: items.length, done: [], left: [], stopped: false };
  await each(result, items, watch, async ({ id, title }) => ({ id, title, did: kind, spots: await steps.pin(id, pinned) }));
  return result;
}

/** The change is made to each note's words as they are now, so nothing written meanwhile is lost; only a note that keeps changing is left. */
export async function runTags(items: readonly Item[], tags: TagChange, steps: JobSteps, watch: JobWatch): Promise<JobResult> {
  const result: JobResult = { kind: "tag", total: items.length, done: [], left: [], stopped: false, tags };
  await each(result, items, watch, async ({ id, title }) => {
    for (let tried = 1; ; tried++) {
      const now = await steps.read(id), next = changeTags(now.text, tags);
      if ("why" in next) throw new Error(next.why);
      if (next.text === now.text) return null;
      try {
        const saved = await steps.write(id, next.text, now.updatedAt, now.text);
        return { id, title, did: "text", before: now.text, after: next.text, updatedAt: saved.updatedAt };
      } catch (e) { if (!raced(e) || tried === TRIES) throw e; }
    }
  });
  return result;
}

export async function runTrash(items: readonly Item[], steps: JobSteps, watch: JobWatch): Promise<JobResult> {
  const result: JobResult = { kind: "trash", total: items.length, done: [], left: [], stopped: false };
  await each(result, items, watch, async ({ id, title, updatedAt }) => ({ id, title, did: "trash", trashedAt: await steps.trash(id, updatedAt) }));
  return result;
}

/**
 * Every note is read again first: the new note is made only when all of them still say what the preview showed. Then it is
 * saved, and only once it is do the notes it was made of go to Trash, if that was chosen.
 */
export async function runJoin(items: readonly Item[], make: (texts: readonly string[]) => { title: string; text: string }, tidy: boolean, steps: JobSteps, watch: JobWatch): Promise<JobResult> {
  const result: JobResult = { kind: "join", total: items.length * (tidy ? 2 : 1), done: [], left: [], stopped: false, tidy };
  const read: Item[] = [];
  await each(result, items, watch, async (item) => {
    const now = await steps.read(item.id);
    if (now.text !== item.text) throw new Error("Its words changed after the preview was drawn.");
    read.push({ ...item, updatedAt: now.updatedAt });
    return null;
  });
  if (result.stopped || result.left.length) return result;
  const { title, text } = make(read.map((item) => item.text));
  const made = await steps.create(text);
  result.made = { id: made.id, title };
  result.done.push({ id: made.id, title, did: "made", updatedAt: made.updatedAt });
  if (tidy) await each(result, read, watch, async ({ id, title: name, updatedAt }) => ({ id, title: name, did: "trash", trashedAt: await steps.trash(id, updatedAt) }), items.length);
  return result;
}

/** Take a finished job back, newest first. `left` names the notes that stay as the job left them, and why. */
export async function undoJob(job: JobResult, steps: JobSteps, watch: JobWatch): Promise<JobResult> {
  const result: JobResult = { kind: job.kind, total: job.done.length, done: [], left: [], stopped: false, undo: true, ...(job.made ? { made: job.made } : {}) };
  await each(result, [...job.done].reverse(), watch, async (item) => {
    if (item.did === "pin") await steps.pin(item.id, false);
    else if (item.did === "unpin") await steps.pin(item.id, true, item.spots);
    else if (item.did === "text") await steps.write(item.id, item.before, item.updatedAt, item.after);
    else if (item.did === "trash") await steps.restore(item.id, item.trashedAt);
    else {
      // The joined note goes last, and only once every note it was made of is back.
      if (result.left.length) throw new Error("It stays, because not every note it was made of could be put back.");
      await steps.trash(item.id, item.updatedAt);
    }
    return item;
  });
  return result;
}

export const countNotes = (n: number) => `${n} ${n === 1 ? "note" : "notes"}`;

/** What the job is doing now: "Pinning 3 of 12". */
export function progressWords(kind: JobKind, undo: boolean, finished: number, total: number): string {
  const verb = undo ? "Putting back" : { pin: "Pinning", unpin: "Unpinning", tag: "Changing tags,", join: "Joining,", trash: "Moving to Trash," }[kind];
  return `${verb} ${Math.min(finished + 1, total)} of ${total}`;
}

/** What a change of tags does, as far as it fits in a few words. */
export function tagWords({ add, off }: TagChange, notes: string): string {
  const [one] = [...add, ...off];
  if (add.length + off.length !== 1) return `Changed the tags of ${notes}.`;
  return add.length ? `Added #${one} to ${notes}.` : `Took #${one} off ${notes}.`;
}

/** The one line a finished job ends with, honest about what worked and what did not. */
export function resultWords(job: JobResult): string {
  const said: string[] = [], old = job.done.filter((d) => d.did !== "made"), did = old.length;
  if (job.kind === "join" && !job.undo) {
    if (!job.made) said.push(job.stopped ? "Stopped before the notes were joined. Nothing was changed." : "Nothing was joined.");
    else {
      const from = job.total / (job.tidy ? 2 : 1);
      said.push(`Joined ${countNotes(from)} into “${job.made.title}”.`);
      if (job.tidy) said.push(did === from ? `The ${from} notes are in Trash.` : did ? `${did} of the ${from} notes are in Trash.` : `The ${from} notes are still in your notes.`);
    }
    return said.join(" ");
  }
  const total = job.total - (job.made ? 1 : 0), some = did === total || !did ? countNotes(did) : `${did} of ${countNotes(total)}`;
  if (job.undo) {
    if (job.done.some((d) => d.did === "made")) said.push("The joined note is in Trash.");
    if (did) said.push(`Put back ${some}.`);
    if (!said.length) said.push("Nothing was put back.");
  } else if (!did) said.push(job.left.length || job.stopped ? "Nothing was changed." : "The notes were like that already.");
  else said.push(job.kind === "pin" ? `Pinned ${some}.` : job.kind === "unpin" ? `Unpinned ${some}.` : job.kind === "tag" ? tagWords(job.tags ?? { add: [], off: [] }, some) : `Moved ${some} to Trash.`);
  if (job.stopped) said.push(did ? "Stopped before the rest." : "Stopped before the first note.");
  return said.join(" ");
}

/** Heads the list of notes a job left: "2 notes were left as they are". */
export const leftWords = (job: JobResult): string => job.kind === "join" && !job.undo && !job.made ? "Look at these notes, then join them again" : `${countNotes(job.left.length)} left as ${job.left.length === 1 ? "it is" : "they are"}`;
