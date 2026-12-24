// Rules for a task that is late, or due soon (docs/design/team-rules.md). Nobody does anything when a day passes, so the Mini of whoever has the task
// sees to it: as them, with their rights, soon after it opens and each hour. A task nobody has is left alone. One due day of one task is
// seen to once by each rule, whoever has it by then.
import type { AccountNode, CollabScope, OrgNode } from "@mini/types";
import { dayTasks, daySince, labelFits, runId, runsOf, type Day, type LateTask, type Rule } from "@mini/types/teamRules";
import { api } from "../api/client";
import { readCoreRoom } from "./coreRooms";
import { bare, TEAMBOARD_APP } from "./inboxLogic";
import { teamOfRow } from "./itemDiscussions";
import { contexts } from "./store";
import { readTask, rulesFor, runRule } from "./teamRulesRun";

/** Whoever comes back to many late tasks has them seen to over a few hours. */
const AT_ONCE = 10;
let looking = false;

/** See to what became late, or is due soon, in every team this person is in. */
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
  for (const day of ["late", "soon"] as const) await onDay(day, raw, a, o, more);
}
async function onDay(day: Day, raw: unknown, a: AccountNode, o: OrgNode, more: { left: number }): Promise<void> {
  const places = new Map<string, LateTask[]>();
  for (const t of dayTasks(day, raw, Date.now())) { const at = JSON.stringify([t.workspace, t.project]); places.set(at, [...(places.get(at) ?? []), t]); }
  for (const tasks of places.values()) {
    const [t] = tasks, scope = t ? teamOfRow({ account: a.id, org: o.id, note: { workspaceId: t.workspace, projectId: t.project } as never }) : null;
    try {
      const rules = (await rulesFor(scope)).filter((r) => r.when.on === day);
      if (scope && rules.length && more.left > 0) await inPlace(day, scope, rules, tasks, a.user.id, more);
    } catch { /* nor does one place */ }
  }
}
async function inPlace(day: Day, scope: CollabScope, rules: Rule[], tasks: LateTask[], me: string, more: { left: number }): Promise<void> {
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
