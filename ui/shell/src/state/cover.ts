// Somebody covers for a teammate who is away (docs/design/project-starters.md, "While you are away"): the rules. Pure. Who covers is
// part of what the person who is away says of themselves (@mini/types/teamStatus), so it shows and ends with their status. What the one
// who covers wants them to know is an entry `back-<them>~<who covered>` of the workspace's core room `starters`. The reads, the
// writes and what Home shows are coverStore.ts, the dialog frame/AwayDialog.tsx, the cards frame/CoverCard.tsx.
import type { CoreEntry } from "@mini/types/coreRoom";
import { ID } from "@mini/types/discussionIndex";
import { oneLine as line } from "@mini/types/oneLine";
import { cleanStatus, dayStart } from "@mini/types/teamStatus";
import type { Came } from "./awayHandedLogic";
export { BACK_MAX, NOTE_MAX, backId, backValue, cleanLines, coverValue, parseBack, parseCover, type Back, type Cover } from "@mini/types/teamStatus";

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const DAY = /^\d{4}-\d{2}-\d{2}$/;

// ------------------------------------------------------------------ what cannot wait

export interface DueTask { id: string; title: string; due: string; /** The project it is in; null for the workspace's own. */ project: { id: string; name: string } | null }
/**
 * The open tasks in a workspace and its projects that are due before somebody is back, the earliest first. `back`: the first day they are
 * here again ("2026-12-28"). `raw`: what the Portal says is with them in the organisation.
 */
export function dueBefore(raw: unknown, workspace: string, back: string): DueTask[] {
  const all = isObj(raw) && Array.isArray(raw.tasks) ? raw.tasks.filter(isObj) : [];
  return all.flatMap((t): DueTask[] => {
    const scope = isObj(t.scope) ? t.scope : {}, ws = isObj(scope.workspace) ? scope.workspace.id : null, p = isObj(scope.project) ? scope.project : null, title = line(t.title, 160);
    if (t.done === true || ws !== workspace || typeof t.id !== "string" || !title || typeof t.due !== "string" || !DAY.test(t.due) || t.due >= back) return [];
    return [{ id: t.id, title, due: t.due, project: p && typeof p.id === "string" ? { id: p.id, name: line(p.name, 80) } : null }];
  }).sort((a, b) => a.due.localeCompare(b.due) || a.title.localeCompare(b.title));
}
/** "2 tasks are due before you are back". */
export const dueWords = (n: number): string => (n === 1 ? "1 task of yours is due before you are back" : `${n} tasks of yours are due before you are back`);

// ------------------------------------------------------------------ what was left, and what came of it

/** The most tasks one absence keeps count of. */
export const LEFT_MAX = 100;
const ids = (v: unknown): string[] => [...new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && ID.test(x)) : [])].slice(0, LEFT_MAX);
/**
 * `gone-tasks~<who is away>`: the tasks that were due while they are away, by id alone, since a title may be of a project that not
 * everybody here can open. They write it with the press that says they are away, and any computer of theirs reads it on return. With no
 * tasks it says only that the absence until `day` was said, so that Mini does not offer to say it again.
 */
export interface Left { id: string; seq: number; /** When it was last said. */ at: number; day: string; cover: { id: string; name: string } | null; tasks: string[] }
export const leftId = (who: string): string => `gone-tasks~${who}`;
export const leftValue = (day: string, cover: { id: string; name: string } | null, tasks: readonly string[]): Record<string, unknown> => ({ v: 1, day, ...(cover ? { cover: { id: cover.id, name: cleanStatus(cover.name) }, tasks: ids(tasks) } : {}) });
export function parseLeft(e: CoreEntry): Left | null {
  const v = e.value;
  if (e.id !== leftId(e.by) || !isObj(v) || v.v !== 1 || typeof v.day !== "string" || dayStart(v.day) === null) return null;
  const { id, name: said } = isObj(v.cover) ? v.cover : { id: "", name: "" }, name = cleanStatus(said), cover = typeof id === "string" && ID.test(id) && id !== e.by && name ? { id, name } : null;
  return { id: e.id, seq: e.seq, at: e.at, day: v.day, cover, tasks: cover ? ids(v.tasks) : [] };
}

/** `yes-<who is away>~<who covers>`: they said that they do, for the absence that ends on `day`. `tasks`: what they saw then, more of which may have come since. */
export interface Yes { to: string; by: string; day: string; seq: number; tasks: string[] }
export const yesId = (to: string, by: string): string => `yes-${to}~${by}`;
export const yesValue = (day: string, tasks: readonly string[]): Record<string, unknown> => ({ v: 1, day, tasks: ids(tasks) });
export function parseYes(e: CoreEntry): Yes | null {
  const m = /^yes-([^~]+)~([^~]+)$/.exec(e.id), v = e.value;
  return m && m[2] === e.by && m[1] !== e.by && isObj(v) && v.v === 1 && typeof v.day === "string" && dayStart(v.day) !== null ? { to: m[1], by: e.by, day: v.day, seq: e.seq, tasks: ids(v.tasks) } : null;
}

/** Where one of them stands now, out of what the Portal says of the task. Null when it is not one. */
export interface Stands { id: string; title: string; done: boolean; who: { id: string; name: string } | null }
export function standsOf(raw: unknown): Stands | null {
  const t = isObj(raw) && isObj(raw.task) ? raw.task : null, title = line(t?.title, 160), to = typeof t?.assignee === "string" ? t.assignee : "";
  if (!t || typeof t.id !== "string" || !title) return null;
  const done = isObj(raw) && isObj(raw.standing) && typeof raw.standing.done === "boolean" ? raw.standing.done : t.done === true;
  return { id: t.id, title, done, who: to ? { id: to.replace(/^user:/, ""), name: line(t.assigneeLabel, 64) || "somebody else" } : null };
}
/** As the sentences of what was handed over before (awayHandedLogic.ts) have it: done, with somebody else now, or still this person's. */
export const cameOfTasks = (all: readonly Stands[], me: string, cover: { id: string; name: string }, app: string): Came[] => all.map((t): Came => {
  const base = { gone: { app, key: `task:${t.id}`, title: t.title, to: cover, at: 0 }, title: t.title };
  if (t.done) return { ...base, kind: "done" };
  return t.who?.id === me ? { ...base, kind: "still", who: "you" } : { ...base, kind: "moved", who: t.who?.id === cover.id ? cover.name : t.who?.name ?? "nobody" };
});
/** "2 done, 1 with Ben now, 1 still yours". */
export function cameCounts(all: readonly Came[]): string {
  const of = (kind: Came["kind"]) => all.filter((c) => c.kind === kind), moved = of("moved"), names = new Set(moved.map((c) => ("who" in c ? c.who : ""))), done = of("done").length, still = of("still").length;
  return [done && `${done} done`, moved.length && `${moved.length} with ${names.size === 1 ? [...names][0] : "others"} now`, still && `${still} still yours`].filter(Boolean).join(", ");
}
