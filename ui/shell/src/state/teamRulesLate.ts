// Rules for a task that is late, due soon or standing still (docs/design/team-rules.md). Nobody does anything when a day passes, so the Mini of whoever has the task
// sees to it: as them, with their rights, soon after it opens and each hour. A task nobody has is left alone. One due day of one task is
// seen to once by each rule, whoever has it by then, and so is one time it stands still.
import type { AccountNode, CollabScope, OrgNode } from "@mini/types";
import { dayTasks, daySince, labelFits, lastTouched, runId, runsOf, stillFrom, stillNow, stillTasks, type Day, type DueDay, type LateTask, type Rule, type StillTask, type TaskAt } from "@mini/types/teamRules";
import { api } from "../api/client";
import { readCoreRoom } from "./coreRooms";
import { bare, TEAMBOARD_APP } from "./inboxLogic";
import { teamOfRow } from "./itemDiscussions";
import { contexts } from "./store";
import { readTask, rulesFor, runRule } from "./teamRulesRun";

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

async function inOrg(a: AccountNode, o: OrgNode, more: { left: number }): Promise<void> {
  const raw = await api.portal<unknown>(a.id, "GET", `orgs/${encodeURIComponent(bare(o.id))}/tasks?assignee=${encodeURIComponent(`user:${a.user.id}`)}`);
  // What is late comes first.
  for (const day of ["late", "soon"] as const) await eachPlace(day, dayTasks(day, raw, Date.now()), a, o, more, (scope, rules, tasks) => inPlace(day, scope, rules, tasks, a.user.id, more));
  await eachPlace("still", stillTasks(raw, Date.now()), a, o, more, (scope, rules, tasks) => standing(scope, rules, tasks, a.user.id, more));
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
  const seen = new Set(runsOf((await readCoreRoom(scope, "ruleruns"))?.entries ?? []).map((r) => r.id));
  for (const t of tasks) {
    const what = `${day}\u0000${t.id}\u0000${t.due}`;
    // A rule is for what becomes late, or due soon, after it was set, or switched on.
    const open = rules.filter((r) => r.at <= daySince(day, t.due) && !seen.has(runId(r.id, what)));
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
async function standing(scope: CollabScope, rules: Rule[], tasks: StillTask[], me: string, more: { left: number }): Promise<void> {
  const runs = runsOf((await readCoreRoom(scope, "ruleruns"))?.entries ?? []), seen = new Set(runs.map((r) => r.id)), t0 = Date.now();
  let reads = 0;
  for (const t of tasks) {
    const changed = lastTouched(t.at, runs, t.id), key = `${t.id} ${t.at} ${t.comments}`, what = (last: number) => `still\u0000${t.id}\u0000${last}`;
    // Which rules it is time for, when this is the last that happened to it. A rule is for what comes to stand still after it was set, or switched on.
    const due = (last: number) => rules.flatMap((r) => (r.when.on === "still" && r.when.column.id === t.column && stillNow(last, r.when.days, t0) && r.at <= stillFrom(last, r.when.days) && !seen.has(runId(r.id, what(last))) ? [r] : []));
    const known = t.comments ? words.get(key) : 0;
    if (more.left <= 0 || (known !== undefined ? !due(Math.max(changed, known)).length : reads >= READ_AT_ONCE || !rules.some((r) => r.when.on === "still" && r.when.column.id === t.column && stillFrom(changed, r.when.days) <= t0))) continue;
    reads++;
    const now = await readTask(scope.account ?? "", t.id);
    if (!now || now.done || now.updatedAt !== t.at || now.column !== t.column || now.assignee !== me) continue;
    words.set(key, now.said);
    const last = Math.max(changed, now.said), about = { item: { app: TEAMBOARD_APP, key: now.id, title: now.title }, words: now.title, now, day: "still" as const, since: last };
    for (const r of due(last)) if (more.left > 0 && now.column === t.column && labelFits(r.when, now.labels) && (await runRule(scope, r, what(last), about, true))) more.left--;
  }
}
