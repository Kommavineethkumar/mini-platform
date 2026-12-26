// "Work on these" on a project's home page (labs.projects, docs/design/home.md): the Board's tasks that the project's notes, canvases
// and sessions are linked to. Pure: which things the Board is asked about, how its answers become one list, and the words.
// homeWorkStore.ts asks, frame/HomeWork.tsx draws.
//
// A thing whose row is private or hidden is never asked about and never named, also when it became so after the answer. Titles, columns
// and names are other people's words: one cut line of plain text each.
import * as MINI from "@mini/types/appIds";
import { plainName } from "@mini/types/projectNames";
import type { Got } from "./askApp";
import { NOTES_APP, TEAMBOARD_APP } from "./crossSearch";
import { heldTitle } from "./homeProject";
import { heldBy, itemKey, type Held, type Project } from "./projects";
import type { SbEntry } from "./sidebarModel";

/** What `teamboard.work.tasks.v1` takes. */
export const WORK_TASKS = "teamboard.work.tasks.v1";
export const THINGS_MAX = 24;
export const OPEN_SHOWN = 4;
/** With more tasks than this the line is one plain bar. */
export const SEGMENTS_MAX = 24;

// ---------------------------------------------------------------- what to ask

export const CANVAS_APP = MINI.canvas, CREATIVE_APP = MINI.creative;
export interface WorkAsk { from: "notes" | "canvas" | "creative"; back: Record<string, string> }
/** A thing of the project an app is asked about. "Coming up" (homeComing.ts) goes by the same list. */
export interface AskThing<A> { key: string; title: string; ask: A }
type Named = Pick<AskThing<unknown>, "key" | "title">;

// The ids Board reads (apps/teamboard/src/linkedWork.ts): anything else would only be refused. Notes' "All notes" row is no note.
export const NOTE_ID = /^(?!all-notes$)[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/;
export const SESSION_ID = /^[a-z0-9][a-z0-9._-]{0,60}$/;
export const OWN_BOARD = /^canvas\.(?:copy|session)\.[A-Za-z0-9._-]{1,49}$/;

/**
 * The view params that open the thing again, as its app hands them to the Board, or null when it cannot be on a task here.
 * `sharedBoard`: the row of Canvas's board for the place in front.
 */
export function workAsk(appId: string, id: string, title: string, sharedBoard: string | undefined): WorkAsk | null {
  if (appId === NOTES_APP) return NOTE_ID.test(id) ? { from: "notes", back: { noteId: id } } : null;
  // The board of the workspace or project is the one without a name.
  if (appId === CANVAS_APP) return id === sharedBoard ? { from: "canvas", back: {} } : OWN_BOARD.test(id) ? { from: "canvas", back: { board: id } } : null;
  // The Board knows a session by its id alone; it wants a title and a kind to be there, and the project does not keep the kind.
  if (appId === CREATIVE_APP) return SESSION_ID.test(id) ? { from: "creative", back: { session: id, title, kind: "meeting" } } : null;
  return null;
}

const seen = (h: Held): boolean => !h.live?.private && !h.live?.redacted;
type Things = Pick<Project, "items">;

/** The things to ask about, the ones put in last first, 24 at most. `askOf`: what is asked about one, or null for nothing. */
export function askThings<A>(p: Things, entries: readonly SbEntry[], askOf: (appId: string, id: string, title: string) => A | null): AskThing<A>[] {
  return heldBy(p, entries).filter(seen).reverse().flatMap((h): AskThing<A>[] => {
    const title = plainName(heldTitle(h)) || "Untitled", ask = askOf(h.item.appId, h.item.id, title);
    return ask ? [{ key: itemKey(h.item), title, ask }] : [];
  }).slice(0, THINGS_MAX);
}

// ---------------------------------------------------------------- what the Board answers

export interface LinkedTask { id: string; title: string; column: string; who: string; done: boolean }
/** The tasks one thing is on. `more`: how many the Board did not list, and how many of those are finished. */
export interface Linked { tasks: LinkedTask[]; more: number; moreDone: number }

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
const count = (v: unknown): number => (typeof v === "number" && Number.isInteger(v) && v > 0 ? v : 0);

export function readLinked(out: unknown): Got<Linked> {
  const o = rec(out);
  if (!Array.isArray(o.tasks)) return "failed";
  const tasks = o.tasks.slice(0, 100).map(rec).flatMap((t): LinkedTask[] => {
    const title = plainName(t.title);
    return typeof t.id === "string" && t.id && title ? [{ id: t.id, title, column: plainName(t.column, 60), who: plainName(t.assignee, 60), done: t.done === true }] : [];
  });
  const more = Math.max(0, count(o.total) - tasks.length);
  return { tasks, more, moreDone: Math.min(more, Math.max(0, count(o.done) - tasks.filter((t) => t.done).length)) };
}

// ---------------------------------------------------------------- one list

/** `live`: the task is one the project holds, so it opens as its row does. */
export interface WorkRow { id: string; title: string; sub: string; live?: SbEntry }
export interface Work { /** The open ones. */ rows: WorkRow[]; done: number; total: number }

/** The person's own open tasks: Board lists those by their id, with the day they are due as the time. A row that starts `open:` is any task in view. */
const isMine = (e: SbEntry): boolean => e.appId === TEAMBOARD_APP && e.kind === "task" && !e.id.includes(":") && !e.private && !e.redacted;
const forWords = (names: readonly string[]): string => `for ${names[0]}${names.length > 1 ? ` and ${names.length - 1} more` : ""}`;

/**
 * The tasks the things are on, each once, then the open ones the project itself holds. Open ones by the day they are due where that is
 * known, then as the Board answered. Null while no thing is on a task.
 */
export function workOf(p: Things, entries: readonly SbEntry[], things: readonly Named[], said: ReadonlyMap<string, Linked>): Work | null {
  const tasks = new Map<string, { task: LinkedTask; on: string[] }>();
  let done = 0, more = 0;
  for (const thing of things) {
    const linked = said.get(thing.key);
    if (!linked) continue;
    more += linked.more;
    done += linked.moreDone;
    for (const task of linked.tasks) {
      const t = tasks.get(task.id);
      if (t) t.on.push(thing.title); else tasks.set(task.id, { task, on: [thing.title] });
    }
  }
  if (!tasks.size) return null;
  const linked = [...tasks.values()];
  const rows: WorkRow[] = linked.filter((t) => !t.task.done).map(({ task, on }) => ({ id: task.id, title: task.title, sub: [task.column, task.who, forWords(on)].filter(Boolean).join(" · ") }));
  const own = heldBy(p, entries).flatMap(({ live }): WorkRow[] =>
    (live && isMine(live) && !tasks.has(live.id) ? [{ id: live.id, title: plainName(live.title) || "Untitled", sub: plainName(live.subtitle), live }] : []));
  const due = new Map(entries.flatMap((e) => (isMine(e) && e.lastActiveAt ? [[e.id, e.lastActiveAt] as const] : [])));
  const when = (r: WorkRow) => due.get(r.id) ?? Number.MAX_SAFE_INTEGER;
  return { rows: [...rows, ...own].sort((a, b) => when(a) - when(b)), done: done + linked.length - rows.length, total: tasks.size + more + own.length };
}

export const doneWords = ({ done, total }: Pick<Work, "done" | "total">): string => (done < total ? `${done} of ${total} done` : total === 1 ? "1 task done" : `All ${total} tasks done`);
