// Team bots: validation and the hand-off to the member's own agent, and whether colleagues share their bots. Pure (unit-tested).
import type { BotInput, BotMode, Org, TeamBot } from "./types";
import { parseList } from "./gateway";

/**
 * Whether colleagues see and give work to each other's bots, as `GET /orgs/{o}` says (`sharedBots`, and `sharedBotsChoice`:
 * the org's own choice, `null` when it follows the portal's default). `undefined` from a portal from before bot sharing.
 */
export interface BotSharingState { on: boolean; choice: boolean | null }
export function sharingOf(org: Org | undefined): BotSharingState | undefined {
  if (!org || typeof org.sharedBots !== "boolean") return undefined;
  const choice = typeof org.sharedBotsChoice === "boolean" ? org.sharedBotsChoice : null;
  return { on: org.sharedBots, choice };
}
export const sharingChoiceText = (s: BotSharingState): string =>
  `${s.on ? "Shared with colleagues" : "Each person's own"}${s.choice === null ? " (the portal's default)" : ""}`;

/**
 * What a bot's avatar is drawn from. The server stores no look for a team bot or a network bot, so the face comes from the
 * bot's own permanent id (a team bot) or address (a bot on the network): one bot, one face on every screen.
 */
export const botSeed = (bot: { id: string } | { address: string }): string => ("address" in bot ? bot.address : bot.id);

export const MODES: { value: BotMode; label: string; sub: string }[] = [
  { value: "read", label: "Read only", sub: "Looks and reports; never changes anything." },
  { value: "ask", label: "Ask first", sub: "Can act, but asks the member before each change." },
];
export const modeLabel = (m: string) => MODES.find((x) => x.value === m)?.label ?? m;

/**
 * The Portal server's limits (crates/mini-portal/src/service/bots.rs), so a form that passes here is not refused there.
 * The member's agent accepts at least as much (role 500, 64 action patterns: apps/agent/src/core/bot-limits.ts), so a
 * team bot is never cut or loses a scope when it is added or edited there.
 */
export const LIMITS = { name: 120, role: 120, instructions: 8000, model: 120, schedule: 200, actions: 50 } as const;
/** `notes.*`, `teamboard.task.create.v1`, `*`: the same alphabet the portal accepts. */
export const ACTION_PATTERN = /^[A-Za-z0-9._\-*:]{1,100}$/;

export interface BotForm { name: string; role: string; instructions: string; mode: BotMode; model: string; schedule: string; actions: string; workspaceId: string }
export const blankBot = (): BotForm => ({ name: "", role: "", instructions: "", mode: "ask", model: "", schedule: "", actions: "", workspaceId: "" });
export const formFromBot = (b: TeamBot): BotForm => ({
  name: b.name, role: b.role, instructions: b.instructions, mode: b.defaultMode, model: b.recommendedModel ?? "", schedule: b.scheduleHint ?? "",
  actions: b.allowedActions.join("\n"), workspaceId: b.workspaceId ?? "",
});

export type BotErrors = Partial<Record<"name" | "role" | "instructions" | "model" | "schedule" | "actions", string>>;
export function validateBot(f: BotForm): BotErrors {
  const e: BotErrors = {};
  if (!f.name.trim()) e.name = "Give the bot a name.";
  else if (f.name.trim().length > LIMITS.name) e.name = `At most ${LIMITS.name} characters.`;
  if (!f.role.trim()) e.role = "Describe its role, for example “Release manager”.";
  else if (f.role.trim().length > LIMITS.role) e.role = `At most ${LIMITS.role} characters.`;
  if (!f.instructions.trim()) e.instructions = "Write what the bot should do.";
  else if (f.instructions.trim().length > LIMITS.instructions) e.instructions = `At most ${LIMITS.instructions} characters.`;
  if (/\s/.test(f.model.trim())) e.model = "A model id has no spaces.";
  else if (f.model.trim().length > LIMITS.model) e.model = `At most ${LIMITS.model} characters.`;
  if (f.schedule.trim().length > LIMITS.schedule) e.schedule = `At most ${LIMITS.schedule} characters.`;
  const actions = parseList(f.actions);
  const bad = actions.find((a) => !ACTION_PATTERN.test(a));
  if (bad) e.actions = `“${bad}” is not an action pattern. Use letters, digits and . _ - : * (for example notes.*).`;
  else if (actions.length > LIMITS.actions) e.actions = `At most ${LIMITS.actions} actions.`;
  return e;
}

export function botInput(f: BotForm): BotInput {
  return {
    name: f.name.trim(), role: f.role.trim(), instructions: f.instructions.trim(), defaultMode: f.mode,
    recommendedModel: f.model.trim() || null, scheduleHint: f.schedule.trim() || null,
    allowedActions: parseList(f.actions), workspaceId: f.workspaceId || null,
  };
}

/** The input of the agent's `agent.bot.create.v1`. Empty optional fields are left out so the agent applies its own defaults. */
export function agentBotInput(bot: TeamBot): Record<string, unknown> {
  const out: Record<string, unknown> = { title: bot.name, botRole: bot.role, botInstructions: bot.instructions, botMode: bot.defaultMode };
  if (bot.recommendedModel) out.botModel = bot.recommendedModel;
  if (bot.allowedActions.length) out.botAllowedActions = bot.allowedActions;
  // The schedule hint travels with the bot so the agent can offer the routine; the agent ignores it if it has no use for it.
  if (bot.scheduleHint) out.scheduleHint = bot.scheduleHint;
  return out;
}

/** The new bot's conversation id in whatever shape the agent (or an older agent) answers: `{output: {conversationId}}`, `{conversation: {id}}`… */
export function conversationIdOf(res: unknown): string | undefined {
  const r = res as any;
  for (const o of [r?.output, r]) {
    const id = o?.conversationId ?? o?.conversation?.id;
    if (typeof id === "string" && id) return id;
  }
  return undefined;
}

/** Where "Open in Agent" goes: the Agent's main view on the bot's conversation. */
export const AGENT_APP = "dev.mini.agent";
export const agentChatView = (conversationId: string) => ({ app: AGENT_APP, view: "main", slot: "full-page" as const, params: { conversationId } });

/** Opens the new bot in the member's agent. Never throws; `false` when the shell could not be asked. */
export function openInAgent(conversationId: string, open: (o: ReturnType<typeof agentChatView>) => void): boolean {
  try { open(agentChatView(conversationId)); return true; } catch { return false; }
}

export type AddResult =
  /** `conversationId` is the bot's chat in the agent, when the agent said which (older agents do not). */
  | { ok: true; message: string; conversationId?: string }
  /** The agent could not take it: `fallback` is the blueprint to hand over by hand. */
  | { ok: false; reason: "unavailable" | "denied" | "pending"; message: string; fallback: string };

type Invoke = (action: string, input: unknown) => Promise<{ status: string; error?: { message?: string } } & Record<string, unknown>>;

/**
 * "Add to My Agent": invokes the agent action. Never throws; a refusal or a missing agent (standalone, older
 * Mini, no host) comes back as `ok: false` with the blueprint as text so the member can still use it.
 */
export async function addToMyAgent(bot: TeamBot, invoke: Invoke): Promise<AddResult> {
  const input = agentBotInput(bot);
  const fallback = JSON.stringify({ action: "agent.bot.create.v1", input }, null, 2);
  try {
    const r = await invoke("agent.bot.create.v1", input);
    if (r.status === "ok") {
      const conversationId = conversationIdOf(r);
      return { ok: true, message: `“${bot.name}” was added to your agent.`, ...(conversationId ? { conversationId } : {}) };
    }
    if (r.status === "pending") return { ok: false, reason: "pending", message: "Your agent is waiting for you to approve adding this bot.", fallback };
    return { ok: false, reason: "denied", message: r.error?.message || "Your agent did not accept this bot.", fallback };
  } catch (e) {
    const code = String((e as any)?.code ?? "");
    const msg = String((e as any)?.message ?? "");
    const gone = ["not_found", "capability_not_declared", "capability_not_granted", "network_error", "not_ready"].includes(code) || /standalone|not ready|no host/i.test(msg);
    return { ok: false, reason: "unavailable", message: gone ? "Your agent is not available here. The bot blueprint was copied instead; paste it into the Agent app." : msg || "Could not reach your agent.", fallback };
  }
}

export function filterBots(bots: TeamBot[], q: string): TeamBot[] {
  const t = q.trim().toLowerCase();
  if (!t) return bots;
  return bots.filter((b) => [b.name, b.role, b.scheduleHint ?? "", b.recommendedModel ?? "", ...b.allowedActions].some((s) => s.toLowerCase().includes(t)));
}
