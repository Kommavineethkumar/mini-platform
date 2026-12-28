// "Requests waiting" on a project's Home: what people asked this team for with a request form and nobody has picked up. It goes by
// Board's own rules ("What came in", apps/teamboard/src/incoming.ts) over the tasks the page has: who asked counts only in their own
// hand, and a request is picked up once it names somebody or is past the columns that work waits in. Pure:
// sections/ProjectRequests.tsx reads the room and draws.
import type { CoreEntry } from "@mini/types/coreRoom";
import { askedWith, requestsByTask, type RequestsByTask } from "../../teamboard/src/forms";
import { waitWords } from "../../teamboard/src/incoming";
import { waitingColumns } from "../../teamboard/src/waiting";
import { plain } from "./kept";
import { ofProject } from "./projectHome";
import type { OrgTask } from "./types";

export const BOARD_APP = "dev.mini.teamboard", REQUESTS_ROOM = "board.requests";
/** Rows before "Show all". */
export const REQUESTS_LIMIT = 3;

export interface RequestRow { task: OrgTask; title: string; /** "Vic asked with Design request". */ line: string; /** "3 days". */ waited: string }
export interface BoardColumns { columns: readonly { id: string; name: string }[]; done: string | undefined }

/** The columns in the Portal's answer about a board, and the one that finished work is in: the one its review rule names, else the last. */
export function columnsIn(raw: unknown): BoardColumns {
  const obj = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {});
  const board = obj(obj(raw).board), done = obj(board.reviewWorkflow).doneColumn;
  const columns = (Array.isArray(board.columns) ? board.columns : []).map(obj).flatMap((c) => (typeof c.id === "string" && typeof c.name === "string" ? [{ id: c.id, name: c.name }] : []));
  return { columns, done: typeof done === "string" ? done : columns.at(-1)?.id };
}

export const requestsIn = (entries: readonly CoreEntry[]): RequestsByTask => requestsByTask(entries);

/** Asked for with a form, and with nobody. Which columns work waits in is asked for only when there is one. */
const free = (requests: RequestsByTask, tasks: readonly OrgTask[], projectId: string): OrgTask[] =>
  requests.size ? ofProject(tasks, projectId).filter((t) => !t.done && !t.assignee && !t.assigneeLabel && askedWith(requests, { id: t.id, createdBy: t.createdBy ?? null }) !== undefined) : [];
export const anyFree = (requests: RequestsByTask, tasks: readonly OrgTask[], projectId: string): boolean => free(requests, tasks, projectId).length > 0;

/** Nobody has it and nobody has begun: the longest wait first. */
export function requestRows(requests: RequestsByTask, tasks: readonly OrgTask[], board: BoardColumns, projectId: string, now: number): RequestRow[] {
  const waits = waitingColumns([...board.columns], board.done), at = (t: OrgTask) => requests.get(t.id)?.at ?? 0;
  return free(requests, tasks, projectId).filter((t) => !!t.column && waits.has(t.column)).sort((a, b) => at(a) - at(b) || (a.id < b.id ? -1 : 1)).map((task) => ({
    task, title: plain(task.title, 200) || "A request", waited: waitWords(at(task), now),
    line: `${plain(task.createdBy?.name, 80) || "A teammate"} asked with ${plain(requests.get(task.id)?.form.name, 60) || "a form"}`,
  }));
}
