// "Waiting for others" on Home: this person's own tasks that wait for somebody's look. Pure: the section
// (sections/WaitingForOthers.tsx) reads, draws and sends. What an ask looks like in a comment, when it is answered and when a
// reminder is worth a press is `@mini/briefs/handover`'s word, the same one Board uses.
import { openAsk, type HandoverComment, type OpenAsk } from "@mini/briefs/handover";
import { isReviewColumn } from "./projectHome";
import { isMine } from "./projects";
import type { OrgTask } from "./types";
import { bare } from "./util";

/** The most tasks whose comments are read: the ones that have not changed for longest. */
export const WAIT_READS = 8;

/** This person's open tasks in a review column that anybody said anything about. */
export const mayWait = (tasks: readonly OrgTask[], meId: string): OrgTask[] =>
  tasks.filter((t) => !t.done && isMine(t, meId) && isReviewColumn(t.columnName) && t.commentCount !== 0)
    .sort((a, b) => (a.updatedAt ?? 0) - (b.updatedAt ?? 0) || a.id.localeCompare(b.id)).slice(0, WAIT_READS);

export interface WaitRow { task: OrgTask; ask: OpenAsk; to: string }
/** The looks this person asked for that nobody gave yet, the longest waiting first. A task whose comments were not read says nothing. */
export function waitingFor(tasks: readonly OrgTask[], said: (task: string) => readonly HandoverComment[] | undefined, meId: string): WaitRow[] {
  const me = bare(meId);
  return tasks.flatMap((task): WaitRow[] => {
    const ask = openAsk(said(task.id) ?? [], "look");
    return ask?.to && ask.by.id === me ? [{ task, ask, to: ask.to }] : [];
  }).sort((a, b) => a.ask.at - b.ask.at);
}
