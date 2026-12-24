// What moved between this person and others since their last check-in, as lines to offer for the next one: what they said when
// they finished a task, work they handed over or took over, and what they wait for and who has it. Pure: useMoved.ts reads the
// project's Board and MovedOffer.tsx shows the lines. How a hand-over, "I have this" and "Finished" are written in a comment is
// @mini/briefs/handover's word, the same one Board and Portal use.
//
// Only the tasks of this project's Board are looked at, and only a comment that says so counts: a task that merely changed is
// never called handed over or finished on a guess.
import { finishedNote, handoverState, type HandoverComment } from "@mini/briefs/handover";
import { holderOf, personOf, withNames } from "./boardNow";
import { sameWords } from "./checkinBody";
import { doneTask, isBlocked, overdue, type Task } from "./core";
import type { Words } from "./draftStep";
import type { Member } from "./whosin";

/** A task as the project's Board sends it, with what is read here. */
export interface MovedTask extends Task {
  assigneeLabel?: string | null; assignedBy?: unknown; commentCount?: number;
  blockedBy?: { id: string; title?: string; done?: boolean }[];
}
export type Box = keyof Words;
export interface MovedLine {
  key: string; box: Box;
  /** The words of the line, without its bullet. */
  text: string;
  /** The task's own line, as drafting from tasks writes it. This one says more, so it takes its place. */
  instead?: string;
}

/** The most tasks whose comments are read for one press, and the most lines offered. */
export const READS = 20, MOST = 12;
/** Without an earlier check-in, what moved in this long counts. */
const FIRST_MS = 7 * 86_400_000;
export const movedSince = (last: number | null, now: number): number => (last !== null && last <= now ? last : now - FIRST_MS);

/** The words the draft from tasks writes after a blocked one (inTheWay.ts). This line says the same and who has it, so it takes its place. */
const WAITS = " (waiting on ";
const NOTE_MAX = 160, TITLE_MAX = 200;
const oneLine = (text: string, max: number): string => {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, "").trimEnd()}…` : t;
};
const newest = (a: MovedTask, b: MovedTask) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0);

/** The tasks whose comments may say that something moved: finished by me since then, given by me to somebody, or given to me. */
export function commentsWanted(tasks: readonly MovedTask[], me: string, since: number, doneColumn: string): MovedTask[] {
  const lately = (t: MovedTask) => t.updatedAt === undefined || t.updatedAt > since;
  return tasks.filter(t => {
    if (t.commentCount === 0) return false;
    const holder = personOf(t.assignee), giver = personOf(t.assignedBy);
    if (holder === me) return doneTask(t, doneColumn) ? lately(t) : giver !== me;
    // Handing a task over changes it, so one without a change since then was not handed over since then.
    return !!holder && giver === me && lately(t);
  }).sort(newest).slice(0, READS);
}

export interface MovedInput {
  tasks: readonly MovedTask[]; doneColumn: string; people: readonly Member[] | null; me: string; since: number;
  comments: ReadonlyMap<string, readonly HandoverComment[]>;
  today?: string;
}

export function movedLines({ tasks, doneColumn, people, me, since, comments, today = new Date().toISOString().slice(0, 10) }: MovedInput): MovedLine[] {
  const nameOf = (id: string) => (id === me ? "me" : people?.find(p => p.id === id)?.name);
  const finished: MovedLine[] = [], handed: MovedLine[] = [], taken: MovedLine[] = [], waiting: MovedLine[] = [];
  const byId = new Map(tasks.map(t => [t.id, t]));
  for (const t of [...tasks].sort(newest)) {
    const title = oneLine(t.title, TITLE_MAX), said = comments.get(t.id) ?? [], holder = personOf(t.assignee), done = doneTask(t, doneColumn);
    if (!title || !holder) continue;
    const state = handoverState(said, holder), gave = state.handover;
    if (holder !== me) {
      if (gave && gave.by.id === me && gave.at > since) handed.push({ key: `handed:${t.id}`, box: "done", text: `Handed ${title} to ${holderOf(t, people)?.name ?? "a teammate"}` });
      continue;
    }
    if (done) {
      const note = said.filter(c => c.author.id === me && c.createdAt > since && finishedNote(c)).sort((a, b) => b.createdAt - a.createdAt)[0];
      const words = note && oneLine(withNames(finishedNote(note) ?? "", nameOf), NOTE_MAX);
      if (words) { finished.push({ key: `finished:${t.id}`, box: "done", text: `${title}: ${words}`, instead: t.title }); continue; }
    }
    const giver = gave?.by ?? (() => { const id = personOf(t.assignedBy), name = id && id !== me ? nameOf(id) : undefined; return id && name ? { id, name } : null; })();
    if (state.answer === "taken" && (state.answeredAt ?? 0) > since && giver && giver.id !== me)
      taken.push({ key: `taken:${t.id}`, box: done ? "done" : isBlocked(t) || overdue(t, today, doneColumn) ? "blockers" : "next", text: `${title}, taken over from ${nameOf(giver.id) ?? (giver.name.trim() || "a teammate")}`, instead: t.title });
    if (done) continue;
    // Something this Board does not show is not named here, and what is done or mine is nothing to wait for somebody with.
    const on = (t.blockedBy ?? []).flatMap(b => {
      const other = byId.get(b?.id), what = other && oneLine(other.title, NOTE_MAX);
      return other && what && !b.done && !doneTask(other, doneColumn) && personOf(other.assignee) !== me ? [`“${what}”, ${holderOf(other, people)?.name ? `with ${holderOf(other, people)?.name}` : "which nobody has yet"}`] : [];
    });
    if (on.length) waiting.push({ key: `waiting:${t.id}`, box: "blockers", text: `${title}${WAITS}${on.slice(0, 2).join(on.length > 2 ? "; " : "; and ")}${on.length > 2 ? `; and ${on.length - 2} more` : ""})`, instead: t.title });
  }
  return [...finished, ...handed, ...taken, ...waiting].slice(0, MOST);
}

const BOXES = ["done", "next", "blockers"] as const;
const says = (words: Words, line: string): boolean => { const w = sameWords(line); return BOXES.some(f => words[f].split("\n").some(l => l.trim() && sameWords(l) === w)); };
/** The lines the check-in does not hold yet. */
export const notSaid = (words: Words, lines: readonly MovedLine[]): MovedLine[] => lines.filter(l => (l.key.startsWith("waiting:") ? !BOXES.some(f => words[f].split("\n").includes(`- ${l.text}`)) : !says(words, l.text)));

/** Puts the lines in: over the task's own drafted line where that stands as it was drafted, else at the end of their box. Nothing else changes. */
export function putMoved(form: Words, lines: readonly MovedLine[]): { words: Words; added: number } {
  const words: Words = { done: form.done, next: form.next, blockers: form.blockers }, fresh = notSaid(form, lines);
  for (const l of fresh) {
    const drafted = `- ${l.instead}`, line = `- ${l.text}`, its = (row: string) => row === drafted || row.startsWith(drafted + WAITS);
    const box = l.instead === undefined ? undefined : BOXES.find(f => words[f].split("\n").some(its));
    if (box) { const rows = words[box].split("\n"); rows[rows.findIndex(its)] = line; words[box] = rows.join("\n"); }
    else words[l.box] = [words[l.box].trimEnd(), line].filter(Boolean).join("\n");
  }
  return { words, added: fresh.length };
}

/** A new draft without the tasks that the check-in already says more about, so drafting again does not list them twice. */
export function withoutSaid<T extends Words>(form: Words, draft: T): T {
  const rows = BOXES.flatMap(f => form[f].split("\n")).map(l => l.trim());
  const more = (line: string) => rows.some(r => r.startsWith(`${line}: `) || r.startsWith(`${line}, taken over from `));
  const keep = (text: string) => text.split("\n").filter(l => !l.trim() || !more(l)).join("\n");
  return { ...draft, done: keep(draft.done), next: keep(draft.next), blockers: keep(draft.blockers) };
}

/** How many lines there are, for saying how many came from the tasks. */
export const lineCount = (w: Words): number => BOXES.reduce((n, f) => n + w[f].split("\n").filter(l => l.trim()).length, 0);
