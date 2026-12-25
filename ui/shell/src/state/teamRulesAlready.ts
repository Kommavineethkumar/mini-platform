// What is so already when a team writes a rule: the tasks that are late, or that stand in the column, before it is saved. A rule is for what
// comes after it, so the form shows these and offers to do it for them once (docs/design/team-rules.md). Whoever saves the rule does it, as
// them, only when they ask for it.
import type { CollabScope } from "@mini/types";
import { RULE_VIA, dayTasks, daySince, forDays, freeTasks, isStanding, labelFits, lastTouched, needless, runId, sameId, stillFrom, stillTasks, whenColumn, type Actor, type Rule, type RuleWords, type Run, type TaskDid } from "@mini/types/teamRules";
import { TEAMBOARD_APP } from "./inboxLogic";
import type { Place } from "./ruleDraft";
import { rulesFor, readTask, runRule } from "./teamRulesRun";
import { forgetRules } from "./teamRulesStore";

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
/** So many are done at one time: more, and nobody can look over what the rule did. */
export const NOW_MAX = 10;
/** A comment starts the days again, and the board does not say when the last one came: so many tasks are read for that. */
const READS = 30;

export interface Found { id: string; title: string; /** Names what the rule saw to, the same as when it runs by itself, so it is done once. */ what: string; column: string; /** The person who has it. */ holder: Actor | null; due: string | null; at: number; since?: number }
const rowNow = (t: Record<string, unknown>, done: string | null): TaskDid["now"] => {
  const who = typeof t.assignee === "string" ? t.assignee : "";
  return {
    column: String(t.column ?? ""), done: t.column === done, assignee: who.startsWith("user:") ? who.slice(5) : null, bot: who && !who.startsWith("user:") ? who : null, words: typeof t.assigneeLabel === "string" ? t.assigneeLabel : null,
    labels: Array.isArray(t.labels) ? t.labels.filter((l): l is string => typeof l === "string") : [], due: typeof t.due === "string" && t.due ? t.due : null, made: t.via === RULE_VIA,
  };
};
/** The tasks a rule would see to if it had been there before, the last to become so first. `raw`: the board as the Portal answers it. `said`: when
 *  somebody last wrote on a task. A rule for what somebody does has none, except a column: what stands in it was moved there. */
export async function already(rule: RuleWords, id: string, raw: unknown, place: Pick<Place, "done" | "people">, runs: readonly Run[], said: (task: string) => Promise<number>, now = Date.now()): Promise<Found[]> {
  const { when: w } = rule, column = whenColumn(w)?.id, seen = new Set(runs.map((r) => r.id));
  if (w.on !== "late" && w.on !== "soon" && w.on !== "moved" && !isStanding(w.on)) return [];
  const rows = (isObj(raw) && Array.isArray(raw.tasks) ? raw.tasks : []).filter(isObj).filter((t) => typeof t.id === "string" && typeof t.title === "string" && t.column !== place.done);
  const fit = new Map(rows.flatMap((t): [string, Found][] => {
    const at = rowNow(t, place.done), holder = at.assignee ? place.people.find((p) => p.id === at.assignee) ?? { id: at.assignee, name: "whoever has it" } : null;
    // One it would do nothing to is not told of either.
    if ((column && at.column !== column) || !labelFits(w, at.labels) || rule.does.every((s) => needless(s, at)) || (!holder && w.on !== "free" && w.on !== "moved")) return [];
    return [[String(t.id), { id: String(t.id), title: String(t.title), what: `now\u0000${t.id}`, column: at.column, holder, due: at.due ?? null, at: typeof t.updatedAt === "number" ? t.updatedAt : 0 }]];
  }));
  const board = { tasks: rows.filter((t) => fit.has(String(t.id))).map((t) => ({ ...t, scope: { workspace: { id: "here" } } })) }, found: Found[] = [];
  const add = (task: string, more: Partial<Found>) => { const f = fit.get(task); if (f && !seen.has(runId(id, more.what ?? f.what))) found.push({ ...f, ...more }); };
  if (w.on === "late" || w.on === "soon") {
    const day = w.on, late = rows.filter((t) => typeof t.due === "string" && fit.has(String(t.id)) && daySince("late", t.due) <= now);
    // Late for however long: whoever writes the rule sees which, and says.
    const all = day === "late" ? late.map((t) => ({ id: String(t.id), due: String(t.due) })).sort((a, b) => b.due.localeCompare(a.due) || a.id.localeCompare(b.id)) : dayTasks(day, board, now);
    for (const t of all) add(t.id, { what: `${day}\u0000${t.id}\u0000${t.due}` });
  } else if (w.on === "still" || w.on === "free") {
    const { on, days } = w, waits = (on === "free" ? freeTasks(board, { workspace: "here", project: null }, now) : stillTasks(board, now)).map((t) => ({ ...t, last: lastTouched(t.at, runs, t.id) })).filter((t) => stillFrom(t.last, days) <= now);
    let reads = 0;
    const last = await Promise.all(waits.map((t) => (!t.comments ? t.last : reads++ < READS ? said(t.id).then((s) => Math.max(t.last, s), () => null) : null)));
    waits.forEach((t, i) => { const l = last[i]; if (l && stillFrom(l, days) <= now) add(t.id, { what: `${on}\u0000${t.id}\u0000${l}`, since: l }); });
  } else for (const f of [...fit.values()].sort((a, b) => b.at - a.at)) add(f.id, {});
  return found;
}
/** The id a rule has once it is kept, to know what it did before. */
export const idFor = (rule: RuleWords, was: Rule | null): string => was?.id ?? sameId(rule);

/** "the task that is late already", "the 3 tasks in To do that nobody has taken for 3 days" */
export function alreadyWords(rule: RuleWords, n: number): string {
  const w = rule.when, one = n === 1, count = n > NOW_MAX ? `the last ${NOW_MAX} tasks` : one ? "the task" : `the ${n} tasks`, are = one ? "is" : "are";
  switch (w.on) {
    case "late": return `${count} that ${are} late already`;
    case "soon": return `${count} that ${are} due soon already`;
    case "still": return `${count} in ${w.column.name} that nothing has happened to for ${forDays(w.days)}`;
    case "free": return `${count} in ${w.column.name} that nobody has taken for ${forDays(w.days)}`;
    case "moved": return `${count} that ${are} in ${w.column.name} now`;
    default: return count;
  }
}

/** When somebody last wrote on a task. */
export const saidOn = async (scope: CollabScope, task: string): Promise<number> => (await readTask(scope.account ?? "", task))?.said ?? 0;
/** Do what a rule that was just saved says for these, one after the other. One that changed in the meantime is left, and so is the rest when the rule is taken back. */
export async function doForThese(scope: CollabScope, id: string, tasks: readonly Found[]): Promise<void> {
  forgetRules(scope.key);
  for (const t of tasks.slice(0, NOW_MAX)) {
    const rule = (await rulesFor(scope)).find((r) => r.id === id);
    if (!rule) return;
    // One that cannot be read or begun does not keep the others waiting. What did not go through is told by the run itself.
    const now = await readTask(scope.account ?? "", t.id).catch(() => null), { on } = rule.when;
    // For "still" a word written since is something that happened too, though it does not change the task (teamRulesLate.ts).
    if (!now || (on === "still" && now.said > (t.since ?? 0)) || now.done || now.column !== t.column || now.assignee !== (t.holder?.id ?? null) || now.due !== t.due || (t.since && now.updatedAt !== t.at) || !labelFits(rule.when, now.labels)) continue;
    const about = { item: { app: TEAMBOARD_APP, key: now.id, title: now.title }, words: now.title, now, asked: true as const, ...(on === "late" || on === "soon" || on === "still" || on === "free" ? { day: on, ...(t.holder ? { holder: t.holder } : {}) } : {}), ...(t.since ? { since: t.since } : {}) };
    await runRule(scope, rule, t.what, about, true).catch(() => false);
  }
}
