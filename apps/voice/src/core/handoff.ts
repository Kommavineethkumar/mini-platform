import type { BotLookInfo } from "@mini/types";
import type { TalkAgentTarget, TalkAttachment } from "@mini/types/talkPoint";

// What Voice Island sends to the Agent, and how it reads the Agent's progress back.
// The params follow apps/agent/src/core/launch.ts: `prompt` fills the composer, `send: true` sends it, `source` is bounded to 32 chars.

export const MAX_PROMPT = 4000;

/**
 * `slot: "sidebar-panel"`: the Agent's `panel` view is made for it. Without a slot the panel would take the view's default slot, `pane`,
 * and replace the focused column, which is whatever page the person was on while they talked.
 */
export interface AgentLaunch { app: "dev.mini.agent"; view: "panel"; slot: "sidebar-panel"; instance?: string; params: { prompt: string; send: true; source: "voice"; attachments?: TalkAttachment[] } }

/** Tidy a transcript: single spaces, no stray quote marks around the whole thing, bounded. Returns "" when nothing is left. */
export function cleanTranscript(raw: string): string {
  let t = raw.replace(/\s+/g, " ").trim();
  t = t.replace(/^["“”']+|["“”']+$/g, "").trim();
  return t.slice(0, MAX_PROMPT);
}

/**
 * `attachments` (Talk and point, Labs): the pictures of the areas the person drew around while talking, in the shape the Agent's launch
 * takes (`{kind: "image", title, mediaType, data}`, apps/agent/src/core/launch.ts). Left out when there are none, so a plain hand-off is
 * exactly what it always was.
 */
export function agentLaunch(text: string, attachments: TalkAttachment[] = [], to?: TalkAgentTarget): AgentLaunch {
  return {
    app: "dev.mini.agent", view: "panel", slot: "sidebar-panel",
    // `instance` (Talk and point, Labs): the Agent pane on screen the shell named. The shell hands that open view the words; if it is
    // gone, the open falls back to the side panel, because view and slot stay the panel's.
    ...(to ? { instance: to.instance } : {}),
    params: { prompt: text, send: true, source: "voice", ...(attachments.length ? { attachments } : {}) },
  };
}

export interface RunInfo { id: string; status: string; startedAt?: number; conversationId?: string }

/** The run the Agent started for our message: the newest one that was not in the list before we sent. */
export function findNewRun(before: ReadonlySet<string>, after: RunInfo[]): RunInfo | undefined {
  return after.filter((r) => !before.has(r.id)).sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0))[0];
}

export function toAgentStatus(s: string | undefined): "running" | "waiting" | "done" | "stopped" | "error" | "unknown" {
  return s === "running" || s === "waiting" || s === "done" || s === "stopped" || s === "error" ? s : "unknown";
}

/** The words Mini says out loud. Short on purpose: the Agent's answer itself is not available here (docs/CHANGE_REQUESTS.md V1). */
export const SAY = {
  sent: "Okay, asking the agent.",
  waiting: "The agent needs your approval.",
  error: "The agent ran into a problem.",
  unconfirmed: "I sent it, but the agent has not started yet.",
  /** Talk and point: the words went with the person's marks. */
  marked: "Okay, asking the agent with your marks.",
  left: (who: string) => `Message left for ${who}.`,
};

/** `look` comes from `agent.bots.list.v1`; a bot without it (an older Agent) is drawn from its id. `picture: true` says it has its own picture. */
export interface BotTarget { id: string; title: string; look?: BotLookInfo }

/** Extract an explicit bot address, preferring the longest matching name. */
export function matchBotTarget(utterance: string, bots: BotTarget[]): { bot: BotTarget; prompt: string } | undefined {
  const text = utterance.trim();
  for (const bot of [...bots].sort((a, b) => b.title.length - a.title.length)) {
    const name = bot.title.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (!name) continue;
    const match = new RegExp(`^(?:ask\\s+${name}(?:\\s+to\\s+|\\s*:\\s*)|hey\\s+${name}\\s*,\\s*|@${name}(?:\\s*[:,]\\s*|\\s+))(.+)$`, "i").exec(text);
    const prompt = match?.[1]?.trim();
    if (prompt) return { bot, prompt };
  }
  return undefined;
}
