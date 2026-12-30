// Team bots: validation and the hand-off to the member's own agent, and whether colleagues share their bots. Pure (unit-tested).
import { BOT_IDENTITY_LIMITS, botIconFor, isOneGrapheme } from "@mini/types";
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
 * What a bot's avatar is drawn from. A team bot may store a look (see `botFace`); without one, and for a bot on the
 * network, the face comes from the bot's own permanent id (a team bot) or address (a bot on the network): one bot, one face on every screen.
 */
export const botSeed = (bot: { id: string } | { address: string }): string => ("address" in bot ? bot.address : bot.id);

export const MODES: { value: BotMode; label: string; sub: string }[] = [
  { value: "read", label: "Read only", sub: "Looks and reports; never changes anything." },
  { value: "ask", label: "Ask first", sub: "Can act, but asks the member before each change." },
];
export const modeLabel = (m: string) => MODES.find((x) => x.value === m)?.label ?? m;

/**
 * A team bot's tagline and look seed limits: the shared ones every bot is held to, so the member's agent takes a team
 * bot's identity whole. The Portal server refuses at the same numbers (a test holds its copy equal to these).
 */
export const TEAM_BOT_IDENTITY = { tagline: BOT_IDENTITY_LIMITS.tagline, lookSeed: BOT_IDENTITY_LIMITS.lookSeed } as const;

/**
 * The Portal server's limits (crates/mini-portal/src/service/bots.rs), so a form that passes here is not refused there.
 * The member's agent accepts at least as much (role 500, 64 action patterns: apps/agent/src/core/bot-limits.ts), so a
 * team bot is never cut or loses a scope when it is added or edited there.
 */
export const LIMITS = { name: 120, role: 120, instructions: 8000, model: 120, schedule: 200, actions: 50 } as const;
/** `notes.*`, `teamboard.task.create.v1`, `*`: the same alphabet the portal accepts. */
export const ACTION_PATTERN = /^[A-Za-z0-9._\-*:]{1,100}$/;

/** The face a team bot chose, as the form holds it: `null` is the default face (drawn from the bot's id). */
export type FormLook = { seed: string; hue?: number; glyph?: string } | null;
export interface BotForm { name: string; role: string; instructions: string; mode: BotMode; model: string; schedule: string; actions: string; workspaceId: string; tagline: string; look: FormLook }
export const blankBot = (): BotForm => ({ name: "", role: "", instructions: "", mode: "ask", model: "", schedule: "", actions: "", workspaceId: "", tagline: "", look: null });
/** A fresh look seed, the same shape the Agent's Bot studio makes. */
export const newLookSeed = (): string => globalThis.crypto.randomUUID().replace(/-/g, "").slice(0, 12);
/** A look with nothing empty in it, so two looks that draw the same compare equal. */
const tidyLook = (l: NonNullable<FormLook>): NonNullable<FormLook> => ({ seed: l.seed.trim(), ...(l.hue !== undefined ? { hue: l.hue } : {}), ...(l.glyph?.trim() ? { glyph: l.glyph.trim() } : {}) });
const sameLook = (a: FormLook, b: FormLook): boolean => (a && b ? JSON.stringify(tidyLook(a)) === JSON.stringify(tidyLook(b)) : a === b);
/** What a team bot's avatar is drawn from: its stored look, or its id when it has none. */
export const botFace = (bot: TeamBot): { seed: string; hue?: number; glyph?: string } =>
  bot.look ? { seed: bot.look.seed, ...(bot.look.hue !== undefined ? { hue: bot.look.hue } : {}), ...(bot.look.glyph ? { glyph: bot.look.glyph } : {}) } : { seed: botSeed(bot) };
/** The same face with the icon Mini draws for the bot's job, as the member's own Agent will draw it once they add it. */
export const botDrawn = (bot: TeamBot): ReturnType<typeof botFace> & { icon?: string } => { const face = botFace(bot), icon = botIconFor({ ...bot, title: bot.name, seed: face.seed }); return { ...face, ...(icon ? { icon } : {}) }; };
/** A tagline is one line: control characters (a pasted line break) are dropped. */
export const oneLine = (s: string): string => [...s].filter((c) => c.charCodeAt(0) > 31 && c.charCodeAt(0) !== 127).join("");
export const formFromBot = (b: TeamBot): BotForm => ({
  name: b.name, role: b.role, instructions: b.instructions, mode: b.defaultMode, model: b.recommendedModel ?? "", schedule: b.scheduleHint ?? "",
  actions: b.allowedActions.join("\n"), workspaceId: b.workspaceId ?? "", tagline: b.tagline, look: b.look ? botFace(b) : null,
});

export type BotErrors = Partial<Record<"name" | "role" | "instructions" | "model" | "schedule" | "actions" | "tagline" | "glyph", string>>;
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
  if (f.tagline.trim().length > TEAM_BOT_IDENTITY.tagline) e.tagline = `At most ${TEAM_BOT_IDENTITY.tagline} characters.`;
  if (f.look?.glyph?.trim() && !isOneGrapheme(f.look.glyph.trim())) e.glyph = "The mark is one character or emoji.";
  const actions = parseList(f.actions);
  const bad = actions.find((a) => !ACTION_PATTERN.test(a));
  if (bad) e.actions = `“${bad}” is not an action pattern. Use letters, digits and . _ - : * (for example notes.*).`;
  else if (actions.length > LIMITS.actions) e.actions = `At most ${LIMITS.actions} actions.`;
  return e;
}

/**
 * The body for a save. A new bot sends the tagline and look only when set; an edit sends each field only when it changed
 * (`tagline: ""` clears it, `look: null` clears the look): what a teammate changed since the form was opened stays, and an older server
 * never sees a field it does not know.
 */
export function botInput(f: BotForm): BotInput;
export function botInput(f: BotForm, was: TeamBot): Partial<BotInput>;
export function botInput(f: BotForm, was?: TeamBot): Partial<BotInput> {
  const tagline = f.tagline.trim();
  const look = f.look ? tidyLook(f.look) : null;
  const identity: Pick<BotInput, "tagline" | "look"> = was
    ? {
      ...(tagline !== was.tagline ? { tagline } : {}),
      ...(!sameLook(look, was.look ? botFace(was) : null) ? { look } : {}),
    }
    : { ...(tagline ? { tagline } : {}), ...(look ? { look } : {}) };
  const rest: Omit<BotInput, "tagline" | "look"> = {
    name: f.name.trim(), role: f.role.trim(), instructions: f.instructions.trim(), defaultMode: f.mode,
    recommendedModel: f.model.trim() || null, scheduleHint: f.schedule.trim() || null,
    allowedActions: parseList(f.actions), workspaceId: f.workspaceId || null,
  };
  const opened: Partial<BotInput> = was ? botInput(formFromBot(was)) : {};
  return { ...Object.fromEntries(Object.entries(rest).filter(([k, v]) => !was || JSON.stringify(v) !== JSON.stringify(opened[k as keyof BotInput]))), ...identity };
}

/** The input of the agent's `agent.bot.create.v1`. Empty optional fields are left out so the agent applies its own defaults. */
export function agentBotInput(bot: TeamBot): Record<string, unknown> {
  const out: Record<string, unknown> = { title: bot.name, botRole: bot.role, botInstructions: bot.instructions, botMode: bot.defaultMode };
  if (bot.recommendedModel) out.botModel = bot.recommendedModel;
  if (bot.allowedActions.length) out.botAllowedActions = bot.allowedActions;
  // The schedule hint travels with the bot so the agent can offer the routine; the agent ignores it if it has no use for it.
  if (bot.scheduleHint) out.scheduleHint = bot.scheduleHint;
  // The bot keeps its own tagline and face in the agent (`identity` of the bot pack); a bot with neither sends none.
  if (bot.tagline || bot.look) out.identity = { ...(bot.tagline ? { tagline: bot.tagline } : {}), ...(bot.look ? { look: botFace(bot) } : {}) };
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
    const code = (r.error as { code?: string } | undefined)?.code;
    if (code === "request_denied" || code === "request_expired") return { ok: false, reason: "denied", message: `“${bot.name}” was not added. ${code === "request_denied" ? "You did not allow it." : "The request was not answered in time."}`, fallback };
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

/**
 * Who owns a team bot and who may use it, in one line (PTL-16): "Owner Aiko Tanaka · Everyone in Halcyon Works can use".
 * `scope` is the workspace's name, or null for the whole organisation. The portal lists only bots this person may see,
 * so every listed bot is one they can use.
 */
export function botAccessLine(bot: Pick<TeamBot, "createdByUser">, scope: string | null, orgName: string): string {
  const owner = bot.createdByUser?.name?.trim();
  const who = scope ? `${scope} can use` : `Everyone in ${orgName} can use`;
  return owner ? `Owner ${owner} · ${who}` : who;
}
