// Rules for a day that comes, such as every Monday (docs/design/team-rules.md). Nobody does anything when a day begins, so the first Mini
// that is open on it, of anybody who may change things there, sees to it: as them, once for the whole team. Each place is looked at once
// a day by this device, because a rule never starts on the day it is written.
import type { CollabScope } from "@mini/types";
import { CORE_APP } from "@mini/types/coreRoom";
import { dayAfter, dayFor, dayLong, dayShort, spanWords } from "@mini/types/ruleDays";
import { runId, runsOf } from "@mini/types/teamRules";
import { readCoreRoom } from "./coreRooms";
import { teamOfRow } from "./itemDiscussions";
import { dayKey } from "./starterSets";
import { contexts } from "./store";
import { rulesFor, runRule } from "./teamRulesRun";

/** As for what is late: a team with many rules has them seen to over a few hours. */
const AT_ONCE = 10;
const LOOKED = "mini.rules.day";
let looking = false;

/** The places this device has looked at on this day. */
function lookedOn(day: string): Set<string> {
  try { const v = JSON.parse(localStorage.getItem(LOOKED) ?? "null") as { day?: unknown; at?: unknown } | null; return new Set(v?.day === day && Array.isArray(v.at) ? v.at.filter((k) => typeof k === "string") : []); } catch { return new Set(); }
}
/** Every workspace and project of a team that this person is in and may change things in. */
export function* places(): Generator<CollabScope> {
  for (const a of contexts.peek()?.accounts ?? []) for (const o of a.orgs) for (const w of o.workspaces) for (const projectId of [null, ...w.projects.map((p) => p.id)]) {
    const s = teamOfRow({ account: a.id, org: o.id, note: { workspaceId: w.id, projectId } as never });
    if (s?.self && s.capabilities.canWrite) yield s;
  }
}

/** See to the day that has come, in every place not looked at yet today. */
export async function lookForDays(): Promise<void> {
  if (looking) return;
  looking = true;
  const today = dayKey(Date.now()), looked = lookedOn(today), more = { left: AT_ONCE };
  try {
    for (const scope of places()) {
      const key = `${scope.key} ${scope.self?.id}`;
      if (looked.has(key) || more.left <= 0) continue;
      // A place that cannot be reached is looked at again in an hour, and does not keep the others waiting.
      if (!(await inPlace(scope, today, more).catch(() => false))) continue;
      looked.add(key);
      try { localStorage.setItem(LOOKED, JSON.stringify({ day: today, at: [...looked] })); } catch { /* the next look reads it again */ }
    }
  } finally { looking = false; }
}
/** True when nothing is left to do here today, by this Mini or another. */
async function inPlace(scope: CollabScope, today: string, more: { left: number }): Promise<boolean> {
  const due = (await rulesFor(scope)).flatMap((rule) => {
    const day = rule.when.on === "time" ? dayFor(rule.when, today) : null;
    // A rule is for the days after it was set, or switched on, by the clock of whoever did: where it is still the day before, this is not one of them. A rule from an older Mini does not say which day that is.
    return day && rule.when.on === "time" && (rule.first ? day >= rule.first : rule.at < new Date(`${day}T00:00`).getTime()) ? [{ rule, each: rule.when, day }] : [];
  });
  if (!due.length) return true;
  const seen = new Set(runsOf((await readCoreRoom(scope, "ruleruns"))?.entries ?? []).map((r) => r.id));
  let all = true;
  for (const { rule, each, day } of due) {
    const what = `time\u0000${day}`;
    if (seen.has(runId(rule.id, what))) continue;
    const about = { item: { app: CORE_APP, key: `day:${day}`, title: dayLong(day) }, words: dayShort(day), span: spanWords(each, day), again: new Date(`${dayAfter(each, day)}T00:00`).getTime(), now: null, day: "time" as const };
    // Not done now: somebody else was quicker, or too much is going on. The next look tells which.
    if (more.left > 0 && (await runRule(scope, rule, what, about, true))) more.left--; else all = false;
  }
  return all;
}
