// Which tasks a Stop on an agent's tab ends (agentGuard.ts `assertNotStopped`). The Browser cannot end the Agent's run by itself, so it
// refuses that run for a minute, long enough to wind down. A task the person starts in that minute, and another one that was under
// way, are not what they stopped. The Agent's own list of runs says which is which; in any doubt the answer stays no.
import { mini } from "./mini";

/** What is kept of a Stop: when, and the task whose tab it was. */
export interface AgentStop { at: number; run?: string }
export function readStop(raw: unknown): AgentStop | null {
  if (typeof raw === "number") return raw > 0 ? { at: raw } : null;
  const o = raw as Partial<AgentStop> | null | undefined;
  return o && typeof o === "object" && typeof o.at === "number" ? { at: o.at, ...(typeof o.run === "string" && o.run ? { run: o.run } : {}) } : null;
}

interface Run { id?: unknown; startedAt?: unknown; parentRunId?: unknown }

/** The task a run works for: itself, or the one that started it as a helper. Undefined when the list does not reach that far. */
function taskOf(runs: ReadonlyMap<string, Run>, id: string): Run | undefined {
  let run = runs.get(id);
  for (let i = 0; run && typeof run.parentRunId === "string" && run.parentRunId; i++) run = i < 20 ? runs.get(run.parentRunId) : undefined;
  return run;
}

/** Whether `runId` is known to belong to another task than the one that was stopped. */
export async function sparedByStop(runId: string | undefined, stop: AgentStop): Promise<boolean> {
  if (!runId || runId === stop.run) return false;
  const out = await mini.call<{ runs?: Run[] }>("agent.runs.list.v1", { limit: 100 }).catch(() => null);
  const runs = new Map((Array.isArray(out?.runs) ? out.runs : []).flatMap((r) => (typeof r?.id === "string" ? [[r.id, r] as const] : [])));
  const task = taskOf(runs, runId), stopped = stop.run ? taskOf(runs, stop.run) : undefined;
  if (!task || task === stopped) return false;
  return !!stopped || (typeof task.startedAt === "number" && task.startedAt > stop.at);
}
