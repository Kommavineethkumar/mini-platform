// Rules for a task that is late, due soon or standing still (docs/design/team-rules.md). Nobody does anything when a day passes, so the Mini of whoever has the task
// sees to it: as them, with their rights, soon after it opens and each hour. A task nobody has is left alone. One due day of one task is
// seen to once by each rule, whoever has it by then, and so is one time it stands still.
// A task nobody takes is the team's: the first Mini that is open then, of anybody who may change things there, sees to it, as for a day that comes.
import type { AccountNode, CollabScope, OrgNode } from "@mini/types";
import { dayTasks, daySince, freeTasks, labelFits, lastTouched, notForIt, runId, runsOf, seenTo, stillFrom, stillNow, stillTasks, type Day, type DueDay, type LateTask, type Rule, type Standing, type StillTask, type TaskAt } from "@mini/types/teamRules";
import { api } from "../api/client";
import { readCoreRoom } from "./coreRooms";
import { bare, TEAMBOARD_APP } from "./inboxLogic";
import { teamOfRow } from "./itemDiscussions";
import { placePath } from "./starters";
import { contexts } from "./store";
import { readTask, rulesFor, runRule } from "./teamRulesRun";
import { places } from "./teamRulesTime";

/** Whoever comes back to many late tasks has them seen to over a few hours. */
const AT_ONCE = 10;
let looking = false;

/** See to what became late, is due soon or stands still, in every team this person is in. */
export async function lookForLate(): Promise<void> {
  if (looking) return;
  looking = true;
  const more = { left: AT_ONCE };
  try {
    for (const a of contexts.peek()?.accounts ?? []) for (const o of a.orgs) {
      // One team that cannot be reached does not keep the others waiting: the next look finds what is left.
      if (more.left > 0 && o.workspaces.length) await inOrg(a, o, more).catch(() => undefined);
    }
  } finally { looking = false; }
}

/** See to the tasks nobody takes, in every place this person may change things in. */
export async function lookForFree(): Promise<void> {
  const more = { left: AT_ONCE };
  for (const s of places()) if (more.left > 0) await freeIn(s, more).catch(() => undefined);
}

async function inOrg(a: AccountNode, o: OrgNode, more: { left: number }): Promise<void> {
  const raw = await api.portal<unknown>(a.id, "GET", `orgs/${encodeURIComponent(bare(o.id))}/tasks?assignee=${encodeURIComponent(`user:${a.user.id}`)}`);
  // What is late comes first.
  for (const day of ["late", "soon"] as const) await eachPlace(day, dayTasks(day, raw, Date.now()), a, o, more, (scope, rules, tasks) => inPlace(day, scope, rules, tasks, a.user.id, more));
  await eachPlace("still", stillTasks(raw, Date.now()), a, o, more, (scope, rules, tasks) => standing("still", scope, rules, tasks, a.user.id, more));
}
async function freeIn(scope: CollabScope, more: { left: number }): Promise<void> {
  const rules = (await rulesFor(scope)).filter((r) => r.when.on === "free");
  if (!rules.length || !scope.workspaceId) return;
  const tasks = freeTasks(await api.portal<unknown>(scope.account ?? "", "GET", `${placePath(scope)}/board`), { workspace: scope.workspaceId, project: scope.projectId ?? null }, Date.now());
  if (tasks.length) await standing("free", scope, rules, tasks, null, more);
}
async function eachPlace<T extends TaskAt>(day: Day, all: T[], a: AccountNode, o: OrgNode, more: { left: number }, see: (scope: CollabScope, rules: Rule[], tasks: T[]) => Promise<void>): Promise<void> {
  const places = new Map<string, T[]>();
  for (const t of all) { const at = JSON.stringify([t.workspace, t.project]); places.set(at, [...(places.get(at) ?? []), t]); }
  for (const tasks of places.values()) {
    const [t] = tasks, scope = t ? teamOfRow({ account: a.id, org: o.id, note: { workspaceId: t.workspace, projectId: t.project } as never }) : null;
    try {
      const rules = (await rulesFor(scope)).filter((r) => r.when.on === day);
      if (scope && rules.length && more.left > 0) await see(scope, rules, tasks);
    } catch { /* nor does one place */ }
  }
}
async function inPlace(day: DueDay, scope: CollabScope, rules: Rule[], tasks: LateTask[], me: string, more: { left: number }): Promise<void> {
  const seen = seenTo((await readCoreRoom(scope, "ruleruns"))?.entries ?? [], Date.now());
  for (const t of tasks) {
    const what = `${day}\u0000${t.id}\u0000${t.due}`;
    // A rule is for what becomes late, or due soon, after it was set, or switched on.
    const open = rules.filter((r) => !notForIt(r, t.labels) && r.at <= daySince(day, t.due) && !seen.has(runId(r.id, what)));
    const now = open.length && more.left > 0 ? await readTask(scope.account ?? "", t.id) : null;
    if (!now || now.done || now.due !== t.due || now.assignee !== me) continue;
    const about = { item: { app: TEAMBOARD_APP, key: now.id, title: now.title }, words: now.title, now, day };
    for (const r of open) if (more.left > 0 && labelFits(r.when, now.labels) && (await runRule(scope, r, what, about, true))) more.left--;
  }
}
/** Of a task with comments the list does not say when the last one came. What was read of it holds until it has another one, or a change. */
const words = new Map<string, number>();
/** Whoever has many old tasks has them read over a few hours. */
const READ_AT_ONCE = 30;
/** `me`: who has them, or null for tasks nobody has. */
async function standing(on: Standing, scope: CollabScope, rules: Rule[], tasks: StillTask[], me: string | null, more: { left: number }): Promise<void> {
  const entries = (await readCoreRoom(scope, "ruleruns"))?.entries ?? [], t0 = Date.now(), runs = runsOf(entries), seen = seenTo(entries, t0);
  let reads = 0;
  const waits = (r: Rule, { column, labels }: StillTask): number | null => (r.when.on === on && !notForIt(r, labels) && "days" in r.when && r.when.column.id === column ? r.when.days : null);
  for (const t of tasks) {
    const changed = lastTouched(t.at, runs, t.id), key = `${t.id} ${t.at} ${t.comments}`, what = (last: number) => `${on}\u0000${t.id}\u0000${last}`;
    // Which rules it is time for, when this is the last that happened to it. A rule is for what comes to stand still after it was set, or switched on.
    const due = (last: number) => rules.filter((r) => { const days = waits(r, t); return days !== null && stillNow(last, days, t0) && r.at <= stillFrom(last, days) && !seen.has(runId(r.id, what(last))); });
    const known = t.comments ? words.get(key) : 0;
    if (more.left <= 0 || (known !== undefined ? !due(Math.max(changed, known)).length : reads >= READ_AT_ONCE || !rules.some((r) => { const days = waits(r, t); return days !== null && stillFrom(changed, days) <= t0; }))) continue;
    reads++;
    const now = await readTask(scope.account ?? "", t.id);
    if (!now || now.done || now.updatedAt !== t.at || now.column !== t.column || now.assignee !== me || now.bot || now.words) continue;
    // "Who can take this?" does not take it, so for a task nobody has, words do not count.
    if (me) words.set(key, now.said);
    const last = Math.max(changed, me ? now.said : 0), about = { item: { app: TEAMBOARD_APP, key: now.id, title: now.title }, words: now.title, now, day: on, since: last };
    for (const r of due(last)) if (more.left > 0 && now.column === t.column && now.assignee === me && labelFits(r.when, now.labels) && (await runRule(scope, r, what(last), about, true))) more.left--;
  }
}
