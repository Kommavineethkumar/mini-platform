// Bots the board can hand a task to, chosen by id (names may repeat). Reads agent.bots.list.v1, falling back to
// agent.conversations.list.v1 for older agent workers.
import { mini } from "@mini/sdk";

export interface BotInfo { id: string; title: string; role: string; mode: string; enabled: boolean; paused: boolean; circuitState: string }

export const BOT_PREFIX = "bot:";

export function botsFromConversations(list: unknown): BotInfo[] {
  if (!Array.isArray(list)) return [];
  return (list as { id?: unknown; title?: unknown; bot?: unknown }[])
    .filter((c) => c && c.bot === true && typeof c.id === "string")
    .map((c) => ({ id: c.id as string, title: typeof c.title === "string" && c.title ? c.title : "Bot", role: "", mode: "ask", enabled: true, paused: false, circuitState: "closed" }));
}

export async function loadBots(): Promise<BotInfo[]> {
  try {
    const r = (await mini.call("agent.bots.list.v1", { limit: 100 })) as { bots?: BotInfo[] };
    if (Array.isArray(r?.bots)) return r.bots.filter((b) => b && typeof b.id === "string");
  } catch { /* older agent worker: fall back below */ }
  try {
    const r = (await mini.call("agent.conversations.list.v1", { limit: 100 })) as { conversations?: unknown };
    return botsFromConversations(r?.conversations);
  } catch { return []; }
}

/** Why a bot cannot be handed work right now, or null when it can. Open circuit counts as unavailable. */
export function botUnavailable(b: BotInfo): string | null {
  if (!b.enabled) return "disabled";
  if (b.paused) return "paused";
  if (b.circuitState === "open") return "unavailable (circuit open)";
  return null;
}

/** Option label; repeated names get the role and a short id so they can be told apart. Unavailable bots stay listed and say so. */
export function botLabel(b: BotInfo, all: BotInfo[]): string {
  const dup = all.filter((x) => x.title === b.title).length > 1;
  const why = botUnavailable(b);
  return `Bot: ${b.title}${dup ? ` · ${b.role ? `${b.role} · ` : ""}${b.id.slice(0, 6)}` : ""}${why ? ` (${why})` : ""}`;
}

/** The bot a task points at, by stored id only. A legacy name alone never selects a bot. */
export function resolveBot(bots: BotInfo[], _name: string | undefined, storedId?: string | null): BotInfo | null {
  return storedId ? bots.find((b) => b.id === storedId) ?? null : null;
}

export const TASK_ASSIGNED_EVENT = "teamboard.task.assigned";
export interface TriggerResult {
  triggered?: boolean;
  fired?: boolean;
  deduplicated?: boolean;
  duplicate?: boolean;
  runId?: string;
  skippedReason?: string;
  reason?: string;
}
export type Handoff =
  | { kind: "handed-off"; runId?: string; message: string }
  | { kind: "deduplicated"; message: string }
  | { kind: "skipped"; message: string; reason?: string }
  | { kind: "unavailable"; message: string };

/** Hand a task to a bot by id. One call, never retried; a skip is reported as it is. */
export async function triggerBot(bot: BotInfo | null, task: { id: string; title: string; notes: string; column: string }): Promise<Handoff> {
  if (!bot) return { kind: "unavailable", message: "Pick the Bot from the Assignee list before handing this task off." };
  const why = botUnavailable(bot);
  if (why) return { kind: "unavailable", message: `${bot.title} is ${why}. The task was not handed off.` };
  const r = (await mini.call("agent.bot.trigger.v1", {
    botId: bot.id, event: TASK_ASSIGNED_EVENT,
    payload: { taskId: task.id, title: task.title, notes: task.notes, column: task.column },
    dedupeKey: `task:${task.id}:${bot.id}`,
  })) as TriggerResult | undefined;
  if (r?.deduplicated || r?.duplicate) return { kind: "deduplicated", message: `Already handed off to ${bot.title}.` };
  if (r?.triggered || r?.fired) return { kind: "handed-off", runId: r.runId, message: `Handed off to ${bot.title}.` };
  const reason = r?.skippedReason ?? r?.reason;
  return { kind: "skipped", reason, message: `${bot.title} skipped this task${reason ? `: ${reason}` : "."}` };
}

export const botKey = (taskId: string) => `bot-assign:${taskId}`;
