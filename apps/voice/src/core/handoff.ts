// What Voice Island sends to the Agent, and how it reads the Agent's progress back.
// The params follow apps/agent/src/core/launch.ts: `prompt` fills the composer, `send: true` sends it, `source` is bounded to 32 chars.

export const MAX_PROMPT = 4000;

/**
 * `slot: "sidebar-panel"`: the Agent's `panel` view is made for it. Without a slot the panel would take the view's default slot, `pane`,
 * and replace the focused column, which is whatever page the person was on while they talked.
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
};

/** What a bot's avatar is drawn from. The picture stays in the Agent, so a bot with one is drawn from its seed here. */
export interface BotTargetLook { seed: string; hue?: number; glyph?: string }

/** `look` comes from `agent.bots.list.v1`; a bot without it (an older Agent) is drawn from its id. */
export interface BotTarget { id: string; title: string; look?: BotTargetLook }

/** The look in a listed bot, read defensively; `undefined` when there is none to read. */
export function botTargetLook(raw: unknown): BotTargetLook | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const { seed, hue, glyph } = raw as { seed?: unknown; hue?: unknown; glyph?: unknown };
  if (typeof seed !== "string" || !seed) return undefined;
  return {
    seed,
    ...(typeof hue === "number" && Number.isFinite(hue) ? { hue } : {}),
    ...(typeof glyph === "string" && glyph ? { glyph } : {}),
  };
}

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
