// A note of a document's review that became a task on the project's board. The task's own notes end with a link back to the note, and
// that link is all that ties the two: whoever may read the board sees the task on the note, nobody else does, and nothing is written
// to the review. sections/NoteTask.tsx draws and sends.
import { TITLE_MAX } from "@mini/briefs";
import { unclear } from "@mini/briefs/answer";
import { itemLink, parseItemLink } from "@mini/types/itemLink";
import { userAddress } from "@mini/types";
import type { ReviewDetail, ReviewNote } from "./docReview";
import { oneLine } from "./docRound";
import { NotSent, type ReviewTeam } from "./docRoundApi";
import { giveProblem } from "./giveTask";
import { mini, toPortalError } from "./host";
import * as api from "./portal";
import type { OrgTask } from "./types";

export type NoteTask = Pick<OrgTask, "id" | "title" | "columnName" | "done" | "assignee" | "assigneeLabel" | "createdBy"> & { notes: string };
/** The tasks of the project's board that came of a document's note, each with the name of its column. */
export async function readTasks(t: ReviewTeam): Promise<NoteTask[]> {
  const r = await mini.portal.request<{ board?: { columns?: { id?: string; name?: string }[]; reviewWorkflow?: { doneColumn?: string } | null }; tasks?: unknown[] } | null>(t.account, "GET", `/projects/${encodeURIComponent(t.project)}/board`);
  const columns = Array.isArray(r?.board?.columns) ? r.board.columns : [], last = r?.board?.reviewWorkflow?.doneColumn ?? columns.at(-1)?.id;
  return (Array.isArray(r?.tasks) ? r.tasks : []).filter((x): x is Record<string, unknown> & { notes: string } => typeof (x as { notes?: unknown } | null)?.notes === "string" && (x as { notes: string }).notes.includes(LEAD))
    .map((x) => {
      const n = api.normTask(x), column = columns.find((c) => c.id === n.column);
      return { ...n, notes: x.notes, columnName: column?.name ?? "", done: !!last && n.column === last };
    });
}

const APP = "dev.mini.portal", LEAD = "From a document review: ";
const KEY = /^review:([A-Za-z0-9_-]{1,50})\/([A-Za-z0-9_-]{1,50})\/([A-Za-z0-9_-]{1,100})$/;
/** The review a shared item's key names, or undefined. */
export function reviewOfKey(key: string): { project: string; review: string; note: string } | undefined {
  const m = KEY.exec(key);
  return m?.[1] && m[2] && m[3] ? { project: m[1], review: m[2], note: m[3] } : undefined;
}
export const noteLink = (t: Pick<ReviewTeam, "workspace" | "project">, review: string, note: string): string | null => {
  const key = `review:${t.project}/${review}/${note}`;
  return reviewOfKey(key) ? itemLink({ app: APP, view: "main", key, workspace: t.workspace, project: t.project }) : null;
};
/** The note a task was made from: the last line of its notes that says so, since the words above it are somebody's note. */
function madeFrom(notes: string): ReturnType<typeof reviewOfKey> {
  const said = notes.split("\n").filter((l) => l.startsWith(LEAD)).at(-1);
  const link = said && parseItemLink(said.slice(LEAD.length).trim());
  return link && link.app === APP ? reviewOfKey(link.key) : undefined;
}

/** The tasks that came of a review, by the note they were made from, in the board's order. */
export function tasksOf<T extends { notes: string }>(tasks: readonly T[] | undefined, project: string, review: string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const t of tasks ?? []) {
    const from = t.notes.includes(LEAD) ? madeFrom(t.notes) : undefined;
    if (from?.review === review && from.project === project) out.set(from.note, [...(out.get(from.note) ?? []), t]);
  }
  return out;
}
/** "Done", or the column it is in, and who has it. */
export const taskState = (t: Pick<NoteTask, "done" | "columnName" | "assignee" | "assigneeLabel">): string =>
  [t.done ? "Done" : t.columnName || "Open", t.assignee ? t.assigneeLabel || "A teammate" : "Nobody yet"].join(", ");

const cut = (s: string, max: number) => { const c = Array.from(s); return c.length > max ? `${c.slice(0, max - 1).join("").trimEnd()}…` : s; };
/** What the form starts with: the note's own words on one line. */
export const titleOf = (n: Pick<ReviewNote, "body">): string => cut(oneLine(n.body), TITLE_MAX.task);
/** What the task carries: the note as it was written, the quote and the page, and the way back. */
export function notesOf(d: ReviewDetail, n: ReviewNote, link: string): string {
  return [
    `${n.author.name} wrote on page ${n.anchor.page} of “${d.review.title}”, revision ${n.revision}:`,
    cut(n.body.trim(), 4000),
    ...(n.anchor.quote ? ["", `About: “${cut(oneLine(n.anchor.quote), 2000)}”`] : []),
    "", LEAD + link,
  ].join("\n");
}

export interface TaskDraft { title: string; /** Who gets it, or empty for nobody yet. */ who: string; due: string }

/**
 * Puts the task on the project's board, once. `seen`: the note's tasks this person had in front of them. One of their own that is
 * there although its answer was lost counts as made; a teammate's that has just come is told of instead of making a second.
 */
export async function makeTask(t: ReviewTeam, d: ReviewDetail, n: ReviewNote, draft: TaskDraft, seen: ReadonlySet<string>): Promise<{ id: string; title: string }> {
  const title = draft.title.trim(), link = noteLink(t, d.review.id, n.id), problem = giveProblem(title) ?? (link ? null : "Mini cannot link back to this note.");
  if (problem || !link) throw new NotSent(problem ?? "");
  const look = async () => (tasksOf(await readTasks(t), t.project, d.review.id).get(n.id) ?? []).filter((x) => !seen.has(x.id));
  const mine = (x: NoteTask) => x.createdBy?.id === t.me.id && oneLine(x.title) === oneLine(title);
  try {
    const fresh = await look(), had = fresh.find(mine);
    if (had) return had;
    if (fresh[0]) throw new NotSent(`Not made. ${fresh[0].createdBy?.name ?? "A teammate"} has just made a task of this note. Look at it, then make yours if it is still needed.`, true);
    return await api.createTask({ workspace: t.workspace, project: t.project }, { title, notes: notesOf(d, n, link), ...(draft.due ? { due: draft.due } : {}), ...(draft.who ? { assignee: userAddress(draft.who) as string } : {}) });
  } catch (e) {
    if (e instanceof NotSent) throw e;
    const why = toPortalError(e);
    if (!unclear(why)) throw new NotSent(`The task was not made. ${why.message}`);
    const made = await look().then((l) => l.find(mine) ?? null, () => undefined);
    if (made) return made;
    throw new NotSent(made === null ? "The task was not made. Mini could not reach the Portal. What you wrote is still here."
      : "Mini cannot tell yet whether the task was made. Check your connection, then try again. It is not made twice.");
  }
}
