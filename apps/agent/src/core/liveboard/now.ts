// Live board: how the run stands right now, for a chat's own board (`doc.now`). Canvas shows it on the agent's face, puts an open
// question on the board, and marks the notes that the run has taken. Read from the run alone, so a drawing and `agent.run.get.v1`
// say the same.
import type { Run, Step } from "../types";

export interface RunNow {
  state: "working" | "paused" | "asking" | "approval" | "done" | "stopped";
  /** The open question. The answer goes through Mini, which checks it against the request; a label here decides nothing. */
  ask?: { request: string; prompt: string; choices: { id: string; label: string }[]; /** It takes a typed answer. */ words?: true; /** Several questions at once, or a sign-in: answered in Mini's own dialog. */ elsewhere?: true };
  /** Something only the person may allow. The board links to Mini's own card and never decides it. */
  review?: { request: string; title: string };
  /** Ids of the newest messages from outside the chat that the run has taken. */
  taken?: string[];
}
export const NOW_MAX = { prompt: 600, choices: 8, label: 100, title: 200, taken: 20 } as const;
const cut = (s: string, max: number): string => { const t = s.replace(/\s+/g, " ").trim(); return t.length > max ? `${t.slice(0, max - 1)}…` : t; };

const over: Partial<Record<Run["status"], RunNow["state"]>> = { done: "done", stopped: "stopped", error: "stopped" };

function question(s: Step & { ask: NonNullable<Step["ask"]>; request: string }): NonNullable<RunNow["ask"]> {
  const { ask, request } = s, elsewhere = (ask.questions?.length ?? 0) > 1 || !!ask.waitFor;
  const choices = elsewhere ? [] : (ask.choices ?? []).slice(0, NOW_MAX.choices).map((c) => ({ id: c.id, label: cut(c.label, NOW_MAX.label) }));
  return { request, prompt: cut(ask.prompt, NOW_MAX.prompt), choices, ...(ask.allowText && !elsewhere ? { words: true as const } : {}), ...(elsewhere ? { elsewhere: true as const } : {}) };
}

export function nowOf(run: Run): RunNow {
  const ids = run.segments.flatMap((s) => (s.type === "steer" && s.id ? [s.id] : [])).slice(-NOW_MAX.taken), taken = ids.length ? { taken: ids } : {};
  const ended = over[run.status];
  if (ended) return { state: ended, ...taken };
  if (run.paused) return { state: "paused", ...taken };
  const waiting = run.steps.filter((s) => s.status === "waiting" && s.request);
  const asked = waiting.find((s): s is Step & { ask: NonNullable<Step["ask"]>; request: string } => !!s.ask);
  if (asked) return { state: "asking", ask: question(asked), ...taken };
  const held = waiting[0];
  if (held?.request) return { state: "approval", review: { request: held.request, title: cut(held.title, NOW_MAX.title) }, ...taken };
  return { state: "working", ...taken };
}
