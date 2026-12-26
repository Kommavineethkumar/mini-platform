// An answer from a page as a row of the Answers list (core/jobs.ts): what the person asked, the page it is about, what the page said.
// Pure. The rows for jobs the agent does and these are one list and one card; `on` tells them apart.
import type { Job, JobPage } from "../../core/jobs";
import { answerWords, sameAnswer } from "./answer";
import type { PageAnswer } from "./types";

export interface PageJobEnd { said: PageAnswer; title?: string; /** Read as someone who is not signed in. */ visitor?: boolean; was?: PageAnswer }

/** The page answered. A row the person put away comes back: there is something to read. */
export function saidBy(j: Job, end: PageJobEnd, at: number): Job {
  const { problem: _p, needs: _n, stopping: _s, seen: _seen, was: _w, visitor: _v, ...rest } = j;
  const page: JobPage | undefined = j.on && { url: j.on.url, title: end.title?.trim() || j.on.title }, before = end.was ?? j.said;
  return {
    ...rest, state: "done", endedAt: at, readAt: at, answer: answerWords(end.said), said: end.said, ...(page ? { on: page, pages: [page], cited: true as const } : {}),
    ...(end.visitor ? { visitor: true as const } : {}),
    ...(before?.says === "found" && !sameAnswer(before, end.said) ? { was: answerWords(before) } : {}),
  };
}

/** It could not be read. What it said before stays on the row. */
export function notRead(j: Job, problem: string, at: number, needs?: "model"): Job {
  const { stopping: _s, seen: _seen, needs: _n, ...rest } = j;
  return { ...rest, state: j.said ? "done" : "failed", endedAt: at, problem, ...(needs ? { needs } : {}) };
}

/** The row of a watch, wherever it is in the list. */
export const jobOfWatch = (list: readonly Job[], watch: string): Job | undefined => list.find((j) => j.repeat?.watch === watch);
/** Put a changed row on top: the newest thing to read is first. */
export const onTop = (list: readonly Job[], job: Job): Job[] => [job, ...list.filter((j) => j.id !== job.id)];
