// Bots on this device: the signed-in person's own, which a personal board offers (names may repeat, ids do not), and the run
// of a personal board's task. An organisation board offers the bots registered at the portal instead (`BoardApi.botMembers`),
// and assigning one there only queues its work. Reads agent.bots.list.v1, falling back to agent.conversations.list.v1.
import { mini } from "@mini/sdk";
import { addressParts, botAddress, botLookOf, readBotPictures, BOT_PICTURE_ACTION, type BotAddress, type BotLookInfo } from "@mini/types";
import type { Task } from "./core";
import { notifyBotRun } from "./parts";
import type { PersonalRun } from "./personal";
import { callInstalled } from "./installed";

/** `look` and `tagline` come from `agent.bots.list.v1`; an older Agent sends neither, and then the bot's id is the seed. */
export interface BotInfo { id: string; title: string; role: string; mode: string; enabled: boolean; paused: boolean; circuitState: string; tagline?: string; look?: Partial<BotLookInfo> }

export function botsFromConversations(list: unknown): BotInfo[] {
  if (!Array.isArray(list)) return [];
  return (list as { id?: unknown; title?: unknown; bot?: unknown }[])
    .filter((c) => c && c.bot === true && typeof c.id === "string")
    .map((c) => ({ id: c.id as string, title: typeof c.title === "string" && c.title ? c.title : "Bot", role: "", mode: "ask", enabled: true, paused: false, circuitState: "closed" }));
}

export async function loadBots(): Promise<BotInfo[]> {
  try {
    const r = (await callInstalled("agent.bots.list.v1", { limit: 100 })) as { bots?: BotInfo[] };
    // A listed look is read once here (picture: true kept), so nothing downstream reads the raw one again.
    if (Array.isArray(r?.bots)) return r.bots.filter((b) => b && typeof b.id === "string").map((b) => (b.look === undefined ? b : { ...b, look: botLookOf(b.look, b.id) }));
  } catch { /* older agent worker: fall back below */ }
  try {
    const r = (await callInstalled("agent.conversations.list.v1", { limit: 100 })) as { conversations?: unknown };
    return botsFromConversations(r?.conversations);
  } catch { return []; }
}

/** The listed bots' own pictures, by bot id. Never rejects: a bot whose picture cannot be read is drawn from its seed. */
export const loadBotPictures = (bots: readonly BotInfo[], have?: Readonly<Record<string, string>>): Promise<Record<string, string>> =>
  readBotPictures(bots, (id) => callInstalled(BOT_PICTURE_ACTION, { botId: id }), have ? { have } : {});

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
 * A personal board's task, run by the Agent on this device (`agent.bot.work.v1 {op: "personal"}`): the Agent's work gate
 * starts the owner's own board's task at once, held to Ask, in a chat of its own, and stops at the first approval it needs.
 * An organisation board's tasks are never run from here: assigning one queues it for the bot owner's devices.
 */
export async function runPersonalTask(botId: string, task: Pick<Task, "id" | "title" | "notes" | "writtenBy" | "assignedVia"> & Partial<Pick<Task, "labels">>, o: { started?: boolean; driver?: string; budgetMs?: number; sentAt?: number } = {}): Promise<PersonalRun> {
  // who wrote it and who assigned it go with it: the Agent starts on its own only on a task its owner alone wrote and gave it.
  // Its time and its driver go too: it stops at the end of its time, or at its driver's stop, also once this view is closed.
  const r = (await mini.call("agent.bot.work.v1", {
    op: "personal", botId, task: { id: task.id, title: task.title, notes: task.notes, ...(task.labels?.length ? { labels: task.labels } : {}), writers: task.writtenBy ?? [], ...(task.assignedVia ? { assignedVia: task.assignedVia } : {}) },
    ...(o.started ? { started: true } : {}), ...(o.driver ? { driver: o.driver } : {}), ...(o.budgetMs !== undefined ? { budgetMs: Math.floor(o.budgetMs) } : {}), ...(o.sentAt !== undefined ? { sentAt: o.sentAt } : {}),
  })) as PersonalRun & { runId?: string } | undefined;
  if (!r || !["done", "failed", "waiting_owner"].includes(r.state)) throw new Error("The Agent did not say how the task went.");
  if (r.runId) { await mini.kv.set(`bot-run:${task.id}`, { runId: r.runId, conversationId: botId }).catch(() => {}); notifyBotRun(task.id); }
  return r;
}

/** The stop for a run this view's driver started whose claim it lost: the Agent ends that run at once (`personal_stop`). */
export async function stopPersonalTask(botId: string, taskId: string, driver: string): Promise<void> {
  await mini.call("agent.bot.work.v1", { op: "personal_stop", botId, taskId, driver });
}
