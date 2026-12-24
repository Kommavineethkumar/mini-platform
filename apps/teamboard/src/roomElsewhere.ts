// What the people of this board have open on the organisation's other boards, for Who has room: as much of it as the reader
// may open anyway, since the portal leaves out every board they cannot read. Read while the view is open, held in memory only.
import { placeOf } from "./handSeveral";
import { few } from "./few";
import { assignedUserId } from "./core";
import type { Ctx, MyTask, Person, Task } from "./core";
import type { BoardApi } from "./portal";

/** `by`: each person's open tasks on other boards. A person who could not be asked about is in `missed`, and nothing is said of them. */
export interface Elsewhere { by: ReadonlyMap<string, readonly MyTask[]>; missed: ReadonlySet<string> }

/** One answer with everything in it is the usual case. A bigger organisation is asked person by person. */
const PAGE = 500;
/** People asked about one by one, at most. */
const MOST_ASKED = 40;

/** A row that can be shown and opened: it has an id, a title and a board. */
const whole = (t: MyTask): boolean => typeof t?.id === "string" && typeof t.title === "string" && !!t.scope?.workspace?.id && typeof t.workspaceId === "string";
/** Null when nothing can be said at all, as with an older portal that has no list. The portal gives only tasks of boards the reader may open. */
export async function readElsewhere(api: Pick<BoardApi, "orgTasks">, people: readonly Pick<Person, "id">[], live: () => boolean): Promise<{ rows: MyTask[]; missed: Set<string> } | null> {
  let all: MyTask[];
  try { all = await api.orgTasks({ limit: PAGE }); } catch { return null; }
  if (!Array.isArray(all)) return null;
  const missed = new Set<string>();
  if (all.length < PAGE) return { rows: all.filter(whole), missed };
  const rows: MyTask[] = [];
  for (const p of people.slice(MOST_ASKED)) missed.add(p.id);
  await few(people.slice(0, MOST_ASKED), 3, live, async (p) => {
    try { rows.push(...(await api.orgTasks({ assignee: `user:${p.id}` })).filter(whole)); } catch { missed.add(p.id); }
  });
  return { rows, missed };
}

/** What was read, without what is on this board: `here` is what the board shows now, and `place` is its own workspace and project. */
export function elsewhereOf(read: { rows: readonly MyTask[]; missed: ReadonlySet<string> }, people: readonly Pick<Person, "id">[], here: readonly Pick<Task, "id">[], ctx: Ctx): Elsewhere {
  const known = new Set(here.map((t) => t.id)), place = placeOf({ workspaceId: ctx.workspace, projectId: ctx.project ?? null });
  const by = new Map<string, MyTask[]>(people.map((p) => [p.id, []]));
  for (const t of read.rows) if (!t.done && !known.has(t.id) && placeOf(t) !== place) by.get(assignedUserId(t) ?? "")?.push(t);
  for (const list of by.values()) list.sort((a, b) => (a.due ?? "9999").localeCompare(b.due ?? "9999") || b.updatedAt - a.updatedAt);
  return { by, missed: read.missed };
}

/** "Website · Doing": where a task on another board is. */
export const whereOf = (t: MyTask): string => [t.scope.project?.name || t.scope.workspace.name, t.columnName].filter(Boolean).join(" · ");
export const elsewhereWords = (n: number): string => (n === 1 ? "1 on another board" : `${n} on other boards`);
