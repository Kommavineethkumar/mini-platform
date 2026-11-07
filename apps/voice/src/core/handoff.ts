// What Voice sends to the Agent, and how it reads the Agent's progress back.
// The params follow apps/agent/src/core/launch.ts: `prompt` fills the composer, `send: true` sends it, `source` is bounded to 32 chars.

export const MAX_PROMPT = 4000;

/**
 * `slot: "sidebar-panel"`: the Agent's `panel` view is made for it, and it keeps Voice on screen. In a one-column layout the default
 * `pane` slot would replace the focused column, i.e. Voice itself, which would end its recording, its meter and its spoken replies.
 */
export interface AgentLaunch { app: "dev.mini.agent"; view: "panel"; slot: "sidebar-panel"; params: { prompt: string; send: true; source: "voice" } }

/** Tidy a transcript: single spaces, no stray quote marks around the whole thing, bounded. Returns "" when nothing is left. */
export function cleanTranscript(raw: string): string {
  let t = raw.replace(/\s+/g, " ").trim();
  t = t.replace(/^["“”']+|["“”']+$/g, "").trim();
  return t.slice(0, MAX_PROMPT);
}

export function agentLaunch(text: string): AgentLaunch {
  return { app: "dev.mini.agent", view: "panel", slot: "sidebar-panel", params: { prompt: text, send: true, source: "voice" } };
}

export interface RunInfo { id: string; status: string; startedAt?: number }

/** The run the Agent started for our message: the newest one that was not in the list before we sent. */
export function findNewRun(before: ReadonlySet<string>, after: RunInfo[]): RunInfo | undefined {
  return after.filter((r) => !before.has(r.id)).sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0))[0];
}

export function toAgentStatus(s: string | undefined): "running" | "waiting" | "done" | "stopped" | "error" | "unknown" {
  return s === "running" || s === "waiting" || s === "done" || s === "stopped" || s === "error" ? s : "unknown";
}

/** The words Voice says out loud. Short on purpose: the Agent's answer itself is not available to Voice (see docs/CHANGE_REQUESTS.md V1). */
export const SAY = {
  sent: "Okay, asking the agent.",
  done: "The agent is done. Have a look at the panel.",
  waiting: "The agent needs your approval.",
  error: "The agent ran into a problem.",
  unconfirmed: "I sent it, but the agent has not started yet.",
};
