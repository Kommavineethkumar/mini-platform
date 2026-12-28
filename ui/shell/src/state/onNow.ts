// What each person of a team is on now (docs/design/project-starters.md, "What the team is on"), from their work and not from what
// somebody typed: the tasks they have begun, the things they changed lately, and the task they have next. Pure. Titles were written
// by teammates and are drawn as text. The reads and the signals are onNowStore.ts.
import { DID_STOPPED, type ActivityEntry } from "@mini/types/teamActivity";
import { oneLine } from "@mini/types/oneLine";
import { ago } from "@mini/kit";
import { STARTER_APPS } from "./starterApps";
import { dayFromKey } from "./starterSets";

/** A thing nobody has touched for this long is not what somebody is on now. */
export const LATELY_MS = 14 * 864e5;
/** What is said of one person. */
export const WORK_MAX = 3;
const TITLE = 160;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** `begun`: it has left the column where tasks wait. Null when that cannot be told. */
export interface TeamTask { id: string; title: string; who: string; begun: boolean | null; column: string; due: string | null; at: number; project: { id: string; name: string } | null }
/** The columns every board starts with, for a Portal that does not say yet whether a task was begun. */
const STARTED: ReadonlyMap<string, boolean> = new Map([["todo", false], ["doing", true], ["review", true]]);

/** The open tasks people have in a workspace, wherever in it, from the Portal's list of every task the reader may open (`GET /orgs/{o}/tasks`). */
export function tasksIn(raw: unknown, workspace: string): TeamTask[] {
  return (isObj(raw) && Array.isArray(raw.tasks) ? raw.tasks : []).filter(isObj).flatMap((t): TeamTask[] => {
    const scope = isObj(t.scope) ? t.scope : {}, ws = isObj(scope.workspace) ? scope.workspace : {}, p = isObj(scope.project) ? scope.project : null;
    const id = str(t.id), title = oneLine(t.title, TITLE), who = str(t.assignee);
    if (!id || !title || t.done === true || ws.id !== workspace || !who.startsWith("user:")) return [];
    return [{
      id, title, who: who.slice(5), column: oneLine(t.columnName, 60), begun: typeof t.begun === "boolean" ? t.begun : STARTED.get(str(t.column)) ?? null,
      due: str(t.due) && dayFromKey(str(t.due)) ? str(t.due) : null, at: typeof t.updatedAt === "number" ? t.updatedAt : 0,
      project: p && str(p.id) ? { id: str(p.id), name: oneLine(p.name, 60) } : null,
    }];
  });
}

/** One thing somebody is on. `how`: they have begun it, they changed it lately, or it is with them and waits. */
export interface Work { key: string; title: string; how: "on" | "did" | "has"; app: string; itemKey: string; view?: string; /** Under the title, in a list. */ sub: string; at: number; /** The project it is in; null when it is the workspace's own. */ project: string | null }
/** A change, and the project whose room says it. */
export interface Change { entry: ActivityEntry; project: string | null }

const soonest = (a: TeamTask, b: TeamTask): number => (a.due ?? "9999").localeCompare(b.due ?? "9999") || b.at - a.at;
/**
 * By person, what they are on: begun tasks first, then what they changed last, then what they have next. `can`: the reader has the
 * app, or can add it. `front`: the project the reader is in, which is not named. A thing is said once, however often it was changed.
 */
export function onNow(tasks: readonly TeamTask[], changes: readonly Change[], can: (app: string) => boolean, now: number, day: (key: string) => string, front: string | null = null): Map<string, Work[]> {
  const out = new Map<string, Work[]>(), board = STARTER_APPS.task.id;
  const add = (who: string, w: Work) => { const has = out.get(who) ?? []; if (has.length < WORK_MAX && !has.some((x) => x.key === w.key)) out.set(who, [...has, w]); };
  const task = (t: TeamTask, how: "on" | "has") => add(t.who, { key: `task:${t.id}`, title: t.title, how, app: board, itemKey: `task:${t.id}`, at: t.at, project: t.project?.id ?? null,
    sub: [t.column, t.project?.name && t.project.id !== front && `in ${t.project.name}`, t.due && `due ${day(t.due)}`].filter(Boolean).join(", ") });
  const mine = can(board) ? tasks : [];
  for (const t of mine.filter((x) => x.begun).sort((a, b) => b.at - a.at)) task(t, "on");
  for (const { entry: e, project } of [...changes].sort((a, b) => b.entry.at - a.entry.at)) {
    // A task somebody only moved or gave away is not theirs to speak for, and what was taken back is nobody's to open.
    if (e.app === board || now - e.at > LATELY_MS || e.did.at(-1) === DID_STOPPED || !can(e.app)) continue;
    add(e.by.id, { key: `item:${e.app} ${e.key}`, title: oneLine(e.title, TITLE), how: "did", app: e.app, itemKey: e.key, ...(e.view ? { view: e.view } : {}), at: e.at, project, sub: `Changed ${inline(e.at, now)}` });
  }
  for (const t of mine.filter((x) => !x.begun).sort(soonest)) task(t, "has");
  return out;
}
const inline = (at: number, now: number): string => ago(at, now).replace(/^(Just now|Yesterday)$/, (w) => w.toLowerCase());

/** One line for a person: "Working on “Final copy”". `told`: what stands beside it already, which is not said twice. */
export function workLine(work: readonly Work[] | undefined, now: number, told: ReadonlySet<string> = new Set()): string {
  const w = work?.find((x) => !told.has(x.key));
  return !w ? "" : w.how === "on" ? `Working on “${w.title}”` : w.how === "has" ? `Has “${w.title}” to do` : `Worked on “${w.title}” ${inline(w.at, now)}`;
}
/** All of it as words to look through: "launch" finds whoever is on the launch plan. */
export const workText = (work: readonly Work[] | undefined): string => (work ?? []).map((w) => w.title).join(" ");
