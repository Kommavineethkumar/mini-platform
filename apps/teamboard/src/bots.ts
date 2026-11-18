// Bots the board can hand a task to: the signed-in person's bots on this device, assigned as `bot:<me>/<botId>` (names may
// repeat, ids do not). Reads agent.bots.list.v1, falling back to agent.conversations.list.v1 for older agent workers.
import { mini } from "@mini/sdk";
import { addressParts, botAddress, type BotAddress } from "@mini/types";
import type { Task } from "./core";
import type { BoardApi } from "./portal";

export interface BotInfo { id: string; title: string; role: string; mode: string; enabled: boolean; paused: boolean; circuitState: string }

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

/** The address a bot of mine is assigned by; `null` for an id that cannot be one. */
export const myBotAddress = (meId: string, b: BotInfo): BotAddress | null => botAddress(meId, b.id);

/**
 * The bot on this device a task is assigned to: only by address, and only one of mine. A name alone never selects a bot,
 * and `bot:<me>/x@other` (another portal) is not mine.
 */
export function resolveBot(bots: BotInfo[], task: Pick<Task, "assignee">, meId: string): BotInfo | null {
  const p = task.assignee ? addressParts(task.assignee) : null;
  if (p?.kind !== "bot" || p.host !== null || !meId || p.owner !== meId) return null;
  return bots.find((b) => b.id === p.bot) ?? null;
}

/**
 * Where this device kept a task's bot before bot assignees were addresses: the portal only knew `{kind: "agent", name}`.
 * Read once to move the task to the bot's address, then deleted.
 */
export const legacyBotKey = (taskId: string) => `bot-assign:${taskId}`;

/** The assignee that moves a task whose bot was kept under `legacyBotKey`, or `null` when the key is stale. */
export function legacyBotPatch(task: Pick<Task, "assignee" | "assigneeLabel">, stored: unknown, meId: string): { assignee: BotAddress; assigneeLabel?: string } | null {
  const id = typeof stored === "string" ? stored : (stored as { botId?: unknown } | null)?.botId;
  // Only a task still assigned to the free-text name the bot was saved under: anything else was reassigned since.
  if (typeof id !== "string" || !id || task.assignee || !task.assigneeLabel) return null;
  const assignee = meId ? botAddress(meId, id) : null;
  return assignee ? { assignee, assigneeLabel: task.assigneeLabel } : null;
}

/**
 * Moves a task off the old device-local bot key: patches it to the bot's address, then deletes the key. A stale key is just
 * deleted. When the patch fails the key stays, to try again next time. Returns the saved task when it changed.
 */
export async function migrateLegacyBot(
  kv: { get(key: string): Promise<unknown>; delete(key: string): Promise<void> },
  api: Pick<BoardApi, "updateTask">, task: Task, meId: string, personal: boolean,
): Promise<Task | null> {
  // without knowing who I am the key cannot be read right, so it waits
  if (!meId) return null;
  const key = legacyBotKey(task.id);
  const stored = await kv.get(key).catch(() => null);
  if (stored === null || stored === undefined) return null;
  const patch = legacyBotPatch(task, stored, meId);
  const saved = patch ? await api.updateTask(task.id, { ...patch, ...(personal ? {} : { base: task }) }) : null;
  await kv.delete(key).catch(() => {});
  return saved;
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

