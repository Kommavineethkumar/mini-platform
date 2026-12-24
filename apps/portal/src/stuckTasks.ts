// "Where help is needed" on a project's Home: the open tasks whose holder's newest word is "I'm stuck". Pure: the section
// (sections/NeedHelp.tsx) reads, draws and sends. What being stuck means, when it ends and who offered help is
// @mini/briefs/handover's word, the same one Board uses.
import { stillStuck, stuckOf, type HandoverComment, type Stuck } from "@mini/briefs/handover";
import { addressParts } from "@mini/types";
import { isReviewColumn, ofProject } from "./projectHome";
import type { OrgTask } from "./types";

/** The most tasks whose comments are read for one project, and how many at the same time. */
export const STUCK_READS = 20;
export const AT_ONCE = 3;
/** Rows before "Show all". */
export const STUCK_LIMIT = 5;

export interface StuckRow { task: OrgTask; stuck: Stuck }

const holderOf = (t: OrgTask): string | undefined => { const p = t.assignee ? addressParts(t.assignee) : null; return p?.kind === "user" && p.host === null ? p.id : undefined; };

/**
 * The tasks worth a read: open, with a person of this portal, and with a comment. What changed last comes first and the rest is
 * left out: a comment alone does not touch a task's time, so a time limit would miss somebody who wrote only today.
 */
export const mayBeStuck = (tasks: readonly OrgTask[], projectId: string): OrgTask[] =>
  ofProject(tasks, projectId).filter((t) => !t.done && t.commentCount !== 0 && !!holderOf(t))
    .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0) || a.id.localeCompare(b.id)).slice(0, STUCK_READS);

/** Whoever has waited longest comes first. A task whose comments are not read yet, or could not be, says nothing. */
export function stuckRows(tasks: readonly OrgTask[], commentsOf: (task: string) => readonly HandoverComment[] | undefined, now: number): StuckRow[] {
  return tasks.flatMap((task): StuckRow[] => {
    const holder = holderOf(task), comments = commentsOf(task.id), stuck = holder && comments ? stuckOf(comments, holder) : undefined;
    return stuck && stillStuck(stuck, { place: task.columnName, inReview: isReviewColumn(task.columnName) }, now) ? [{ task, stuck }] : [];
  }).sort((a, b) => a.stuck.at - b.stuck.at || a.task.id.localeCompare(b.task.id));
}

/** Runs at most `n` of these at the same time, in the order they were asked for. */
export function inTurn<A extends unknown[], R>(work: (...a: A) => Promise<R>, n: number): (...a: A) => Promise<R> {
  const waiting: (() => void)[] = [];
  let busy = 0;
  return async (...a) => {
    if (busy >= n) await new Promise<void>((go) => { waiting.push(go); }); else busy++;
    try { return await work(...a); }
    finally { const next = waiting.shift(); if (next) next(); else busy--; }
  };
}
