// The request forms of the other boards of this organisation, so that somebody can ask another team without being on its board.
// Which boards those are comes from the portal's own answer about this person (copyTo.ts): the ones they may add a task to. Their
// rooms are read and written with the person's own permissions, one short request each, only while the screen that shows them is open.
import { userAddress } from "@mini/types";
import { apiFor, viewClient } from "./api";
import { agentNames, bare, boardDoneColumn, explain, visibleFields } from "./core";
import type { BoardData, Ctx, Task } from "./core";
import { cannotAdd, foundCopy, readTarget, shutWords, targetContext, type Target } from "./copyTo";
import { placeKey } from "./everywhere";
import { FOLLOW_ROOM, followKey, followOf } from "./follows";
import { FORMS_ROOM, REFUSED, REQUESTS_ROOM, entriesOf, readForms, refusalsByTask, refusedOf, requestKey, requestOf, requestsByTask, type Named, type Refusal, type Refusals, type RequestForm, type StoredRequest } from "./forms";
import { NO_LINKS, WORK_ROOM, linksByTask, rec, type WorkLink } from "./linkedWork";
import type { NewTask } from "./portal";
import { openOnItsBoard } from "./privateWork";
import { mayHaveSaved } from "./severalTasks";
import { readBoards } from "./useCopyTo";
import { inTime } from "./useEverywhere";

/** Boards read at most, those of this workspace first, and how many at once. */
export const MOST_BOARDS = 40;
const AT_ONCE = 6;

export interface OtherBoard { target: Target; forms: RequestForm[]; mine: StoredRequest[]; refusals: Refusals }
export interface Others {
  /** The boards that have an open form, or something this person asked for. */
  boards: OtherBoard[]; me: string;
  /** Boards that did not answer, and boards past the most that are read. */
  missed: number; more: number;
}
/** Something this person asked another board for, as that board has it now. */
export interface Asked { task: Pick<Task, "id" | "title">; form: string; at: number; column: string; done: boolean; target: Target; /** That team did not take it on, and the task is gone. */ no?: Refusal;
  /** The task and its board as they were read, and what is linked to it: whoever asked answers from the list. */
  there?: { task: Task; data: BoardData; links: readonly WorkLink[] } }

const enc = encodeURIComponent;
const roomPath = ({ place, project }: Target, room: string): string =>
  `/orgs/${enc(bare(place.org.id))}/collab/${project ? `project/${enc(bare(project.id))}` : `workspace/${enc(bare(place.id))}`}/dev.mini.teamboard/${room}`;

const readRoom = async (t: Target, room: string) => entriesOf(await inTime(viewClient(t.place.account).request<unknown>("GET", roomPath(t, room))));
async function put(t: Target, room: string, id: string, value: unknown): Promise<boolean> {
  if (!value) return false;
  try {
    const r = rec(await inTime(viewClient(t.place.account).request<unknown>("POST", `${roomPath(t, room)}/ops`, { ops: [{ op: "set", id, value, ifSeq: 0 }] })));
    return Array.isArray(r?.applied) && r.applied.length > 0;
  } catch { return false; }
}

/** This workspace's boards first, then by name. */
export const nearestFirst = (targets: readonly Target[], ctx: Ctx): Target[] => {
  const here = placeKey(ctx.account ?? "", ctx.org ?? "", ctx.workspace);
  return [...targets].sort((a, b) => Number(b.place.key === here) - Number(a.place.key === here) || a.name.localeCompare(b.name, undefined, { numeric: true }) || (a.key < b.key ? -1 : 1));
};

/** Throws, in words, when the portal did not say which boards there are. */
export async function readOthers(ctx: Ctx, still: () => boolean): Promise<Others> {
  const { targets, me: mes } = await readBoards(ctx), me = mes.get(ctx.account ?? "") ?? "", all = nearestFirst(targets, ctx), some = all.slice(0, MOST_BOARDS);
  const found: (OtherBoard | null)[] = some.map(() => null);
  let next = 0, missed = 0;
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, some.length) }, async () => {
    for (let i = next++; i < some.length && still(); i = next++) {
      const target = some[i];
      if (!target) return;
      try {
        const [forms, asks] = await Promise.all([readRoom(target, FORMS_ROOM), readRoom(target, REQUESTS_ROOM)]);
        found[i] = { target, forms: readForms(forms).filter((f) => !f.shut), mine: [...requestsByTask(asks).values()].filter((r) => r.person === me), refusals: refusalsByTask(asks) };
      } catch { missed++; }
    }
  }));
  return { boards: found.flatMap((b) => (b && (b.forms.length || b.mine.length) ? [b] : [])), me, missed, more: all.length - some.length };
}

/** The other board as it is now. Throws, in words, when no task can be added to it. */
export async function openOther(t: Target): Promise<BoardData> {
  let raw: unknown;
  try { raw = await inTime(apiFor(targetContext(t)).board()); }
  catch (e) { throw new Error(shutWords(e, t.name) ?? explain(e)); }
  const data = readTarget(raw, t);
  if (!data) throw new Error(`${t.name} could not be read. Try again.`);
  if (data.can.write !== true) throw new Error(cannotAdd(t.name));
  return data;
}

/** A form and its board as they are now. Throws, in words, when they could not be read. */
export async function lookAgain(t: Target, id: string): Promise<{ form: RequestForm | undefined; data: BoardData }> {
  const [data, forms] = await Promise.all([openOther(t), readRoom(t, FORMS_ROOM).catch((e: unknown) => { throw new Error(shutWords(e, t.name) ?? explain(e)); })]);
  return { form: readForms(forms).find((f) => f.id === id), data };
}
/** The column and the person this task names are still on that board. */
export const fitsStill = (task: NewTask, { board, people }: BoardData): boolean =>
  (!task.column || board.columns.some((c) => c.id === task.column)) && (!task.assignee || people.some((p) => userAddress(p.id) === task.assignee));

/** What this person asked those boards for: the open ones first, then what was turned down, then what is done. OtherTeams.tsx shows the last few of those. */
export async function readAsked(boards: readonly OtherBoard[]): Promise<Asked[]> {
  const all = (await Promise.all(boards.filter((b) => b.mine.length).map(async ({ target, mine, refusals }) => {
    try {
      // What is linked is only more to show: a board whose links do not come is listed without them.
      const [data, links] = await Promise.all([openOther(target), readRoom(target, WORK_ROOM).then(linksByTask, () => NO_LINKS)]), { board, tasks } = data, by = new Map(tasks.map((t) => [t.id, t]));
      const turned = refusedOf(new Map(mine.map((r) => [r.task, r])), refusals, mine[0]?.person ?? "", (id) => by.has(id), Date.now());
      return [...turned.map((r): Asked => ({ task: { id: r.task, title: r.title }, form: r.form, at: r.at, target, column: REFUSED, done: true, no: r.no })), ...mine.flatMap((r): Asked[] => {
        const task = by.get(r.task);
        return task && bare(task.createdBy?.id) === r.person ? [{ task, form: r.form.name, at: r.at, target, column: board.columns.find((c) => c.id === task.column)?.name ?? "On the board", done: task.column === boardDoneColumn(board), there: { task, data, links: links.get(task.id) ?? [] } }] : [];
      })];
    } catch { return []; }
  }))).flat().sort((a, b) => b.at - a.at);
  return [...all.filter((r) => !r.done), ...all.filter((r) => r.no), ...all.filter((r) => r.done && !r.no)];
}

/** What filling in a form needs to know of the board it is for. */
export function factsOf({ board, tasks, people }: BoardData) {
  const fields = board.fields ?? [];
  return {
    columns: board.columns, addTo: board.columns.filter((c) => c.id !== board.reviewWorkflow?.doneColumn), doneColumn: boardDoneColumn(board), tasks, people,
    required: visibleFields(fields).filter((f) => f.required && f.type !== "checkbox"), agents: agentNames(tasks, fields),
  };
}

/** Makes the task there. One that may have been made although the answer was lost is looked for before anything is said. */
export async function sendToOther(t: Target, was: BoardData, task: NewTask, form: Named, me: string): Promise<{ task: Task; follows: boolean }> {
  const before = new Set(was.tasks.map((x) => x.id));
  let made: Task | undefined;
  try { made = await apiFor(targetContext(t)).createTask(task); }
  catch (e) {
    const why = shutWords(e, t.name) ?? explain(e);
    if (!mayHaveSaved(e)) throw new Error(why);
    const now = await openOther(t).catch(() => null);
    if (!now) throw new Error(`${why} The task may have been made: look for it on the ${t.name} board before you try again.`);
    made = foundCopy(now.tasks, { title: task.title, before }, me);
    if (!made) throw new Error(why);
  }
  if (typeof made?.id !== "string" || !made.id) throw new Error(`${t.name} did not confirm your request. Look for it on that board before you try again.`);
  const at = Date.now(), { id } = made;
  const [, follows] = await Promise.all([put(t, REQUESTS_ROOM, requestKey(id), requestOf(id, me, form, at)), put(t, FOLLOW_ROOM, followKey(id, me), followOf(id, me, at))]);
  return { task: made, follows };
}

export const openThere = (t: Target, task: string, open: Parameters<typeof openOnItsBoard>[1]): void =>
  openOnItsBoard({ task, account: t.place.account, org: bare(t.place.org.id), workspace: bare(t.place.id), ...(t.project ? { project: bare(t.project.id) } : {}) }, open);
/** "Website", or "Website in Sales" for a board of another workspace. */
export const whereWords = (t: Target, ctx: Ctx): string => (t.project && bare(t.place.id) !== bare(ctx.workspace) ? `${t.name} in ${t.place.name}` : t.name);
