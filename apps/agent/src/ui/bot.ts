// Bot Studio, the UI side: the blueprints a new bot can start from, the routines ("responsibilities") that keep it busy,
// the schedules a blueprint or the bot suggests, and when its recovery banner shows. Pure, so it is tested without a DOM.
import { BOT_LIMITS, clampBotBound, clampBotIdentity, isBotPersona, isBotScope, keepTriggerMakers, parseBotHandoffs, parseBotIdentity, parseBotSkills, parseBotTriggers, type BotBound } from "../core/bot-limits";
import type { BotAvatarState } from "@mini/kit";
import { botIconFor } from "@mini/types";
import type { ActionInfo, BotHandoffRule, BotIdentity, BotPersonaPreset, BotTrigger, BotTriggerKind, ChatSchedule, Conversation, ConversationSummary, DeadLetterEntry, Mode, Run, Thinking } from "../core/types";
import type { BotRuntimeState } from "../core/bot-engine";
import type { ClaimReconcile, ReconcileLogEntry } from "../core/store";
import { scheduleTriggerOf } from "../core/bot-schedules";
import { nextRun, scheduleExpression, scheduleSays } from "../core/scheduler";
import { handedGoing } from "./bots/startedWork";
import { childRequest, shownRunStatus } from "./childRequests";
import { botStateLine, type BotStandingWhy } from "../core/bot-standing-words";
import { isWaiting } from "../core/bot-updates";
import type { UiState } from "./uiState";

export { botStateLine, failedRunsWait, failuresInARow, type BotStandingWhy } from "../core/bot-standing-words";

/** What a person sets when making or editing a bot. */
export interface BotConfig {
  role: string;
  instructions: string;
  mode: Mode;
  /** Empty: the composer's model. */
  model: string;
  /** A fast model for scheduled check-ins (empty: the bot's model); the run escalates to `model` when something needs attention. */
  triageModel?: string;
  scopes: string[];
  // ---- v2 (each optional: a config without one leaves the bot's saved value alone)
  persona?: BotPersonaPreset;
  /** The model a run of the bot switches to when its own keeps failing (empty: the setting's). */
  fallbackModel?: string;
  thinking?: Thinking;
  maxSteps?: number;
  /** Tokens one run may use; 0: no limit. */
  tokenBudget?: number;
  /** 0: no limit. */
  maxRunsPerHour?: number;
  /** Failures in a row before the bot stops running by itself. */
  circuitThreshold?: number;
  skills?: string[];
  triggers?: BotTrigger[];
  handoffs?: BotHandoffRule[];
  /** Who the bot is to the person meeting it: tagline, about, greeting, starters and look. Saved whole, never in parts. */
  identity?: BotIdentity;
}

/** The parts of a config `botExtras` turns into stored bot fields. */
export type BotExtrasInput = Partial<Omit<BotConfig, "role" | "instructions">>;

type BotFields = Pick<Conversation, "botMode" | "botModel" | "botTriageModel" | "botAllowedActions" | "botPersona" | "botFallbackModel" | "botThinking" | "botMaxSteps" | "botTokenBudget" | "botMaxRunsPerHour" | "botCircuitThreshold" | "botSkills" | "botTriggers" | "botHandoffs" | "botIdentity">;

/** What a new bot's artwork is drawn from: made when the sheet that creates the bot opens, so the preview shows the face the bot keeps. */
export const newBotSeed = (): string => globalThis.crypto.randomUUID().replace(/-/g, "").slice(0, 12);

const newPartId = (prefix: string) => `${prefix}_${globalThis.crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
const BOUNDED: readonly [keyof BotExtrasInput & BotBound, "botMaxSteps" | "botTokenBudget" | "botMaxRunsPerHour" | "botCircuitThreshold"][] = [["maxSteps", "botMaxSteps"], ["tokenBudget", "botTokenBudget"], ["maxRunsPerHour", "botMaxRunsPerHour"], ["circuitThreshold", "botCircuitThreshold"]];

/**
 * The persisted bot fields of a Studio config. `clear` also writes empty values (an edit that removes the model or every
 * scope; for a v2 field, one that is in the config but empty or undefined). A v2 field that is not in `x` is left out,
 * so an older sheet saving only role, mode, model and scopes keeps the rest. Throws when triggers, handoffs or skills
 * are not what a bot may hold (the same checks the worker makes).
 */
export function botExtras(x: BotExtrasInput, clear = false, priorTriggers?: readonly BotTrigger[]): BotFields {
  const out: BotFields = {};
  if (x.mode === "read" || x.mode === "ask" || x.mode === "full") out.botMode = x.mode;
  if (typeof x.model === "string") {
    const m = x.model.trim().slice(0, 200);
    if (m || clear) out.botModel = m || undefined;
  }
  if (typeof x.triageModel === "string") {
    const m = x.triageModel.trim().slice(0, 200);
    if (m || clear) out.botTriageModel = m || undefined;
  }
  if (Array.isArray(x.scopes)) {
    // The same patterns the worker and the Portal accept (`*`, `mcp:…`), so editing a bot made there keeps all of them.
    const scopes = [...new Set(x.scopes.filter(isBotScope))].slice(0, BOT_LIMITS.scopes);
    if (scopes.length || clear) out.botAllowedActions = scopes;
  }
  if ("persona" in x) {
    if (isBotPersona(x.persona)) out.botPersona = x.persona;
    else if (clear) out.botPersona = undefined;
  }
  if ("fallbackModel" in x) {
    const m = typeof x.fallbackModel === "string" ? x.fallbackModel.trim().slice(0, BOT_LIMITS.model) : "";
    if (m || clear) out.botFallbackModel = m || undefined;
  }
  if ("thinking" in x) {
    if (x.thinking === "off" || x.thinking === "on" || x.thinking === "hard") out.botThinking = x.thinking;
    else if (clear) out.botThinking = undefined;
  }
  for (const [from, to] of BOUNDED) {
    if (!(from in x)) continue;
    const v = x[from];
    if (typeof v === "number" && Number.isFinite(v)) out[to] = clampBotBound(from, v, v);
    else if (clear) out[to] = undefined;
  }
  if ("skills" in x) {
    const r = parseBotSkills(x.skills ?? []);
    if (!r.ok) throw new Error(r.error);
    if (r.value.length || clear) out.botSkills = r.value.length ? r.value : undefined;
  }
  if ("triggers" in x) {
    const given = x.triggers ?? [];
    const r = parseBotTriggers(given, newPartId);
    if (!r.ok) throw new Error(r.error);
    // What the engine keeps on a trigger (when it last fired, how often) stays with it through an edit.
    const list = r.value.map((t): BotTrigger => {
      const was = given.find((g) => g.id === t.id);
      return { ...t, ...(was?.lastFiredAt !== undefined ? { lastFiredAt: was.lastFiredAt } : {}), ...(was?.lastStatus ? { lastStatus: was.lastStatus } : {}), ...(was?.fireCount !== undefined ? { fireCount: was.fireCount } : {}) };
    });
    // a trigger an app or an agent made stays theirs while it says what it said (`priorTriggers`: the bot's as saved)
    if (list.length || clear) out.botTriggers = list.length ? keepTriggerMakers(list, priorTriggers) : undefined;
  }
  if ("handoffs" in x) {
    const r = parseBotHandoffs(x.handoffs ?? [], newPartId);
    if (!r.ok) throw new Error(r.error);
    if (r.value.length || clear) out.botHandoffs = r.value.length ? r.value : undefined;
  }
  if ("identity" in x) {
    // one object, replaced whole: a part that is not in it is cleared, and an empty one clears the identity
    const r = parseBotIdentity(x.identity);
    if (!r.ok) throw new Error(r.error);
    if (r.value || clear) out.botIdentity = r.value;
  }
  return out;
}

const V2_KEYS = ["persona", "fallbackModel", "thinking", "maxSteps", "tokenBudget", "maxRunsPerHour", "circuitThreshold", "skills", "triggers", "handoffs", "identity"] as const satisfies readonly (keyof BotConfig)[];

/** What saving a whole config writes besides the role and instructions: a v2 part only when the config has it. */
export function configExtras(cfg: BotConfig): BotExtrasInput {
  const v2: BotExtrasInput = {};
  for (const k of V2_KEYS) if (k in cfg) Object.assign(v2, { [k]: cfg[k] });
  return { mode: cfg.mode, model: cfg.model, triageModel: cfg.triageModel ?? "", scopes: cfg.scopes, ...v2 };
}

/** The bot as saving this config would leave it (`BotActions.updateBot`), without saving it. */
export const withConfig = (bot: Conversation, cfg: BotConfig): Conversation => ({ ...bot, botRole: cfg.role.trim(), botInstructions: cfg.instructions.trim(), ...botExtras(configExtras(cfg), true, bot.botTriggers) });

/**
 * What this view knows of the bots' runs. `deadLetters` is the view's loaded list: it is capped and may be one bot's.
 * `botPictures` are the bots' own pictures this view has read.
 */
export type BotActivityView = Pick<UiState, "sessions" | "runs"> & {
  deadLetters?: readonly Pick<DeadLetterEntry, "conversationId" | "status">[];
  botPictures?: UiState["botPictures"];
  botStarted?: UiState["botStarted"];
  botLooks?: UiState["botLooks"];
};

/** What a bot's state is read from: its row in the chat list, or its own record. */
export type BotActivitySource = Pick<ConversationSummary, "id" | "lastStatus" | "lastRunId" | "archived" | "botHealth" | "botTriggersOff" | "freshAt"> & {
  botTriggers?: readonly Pick<BotTrigger, "enabled">[];
};

/** A bot's state and the reason for it. */
export interface BotStanding {
  state: BotAvatarState;
  why: BotStandingWhy;
  /** The step a working run is on (`step`). */
  activity?: string;
  /** How many failed runs wait for a retry (`retry`), or how many pieces of handed-over work are going (`elsewhere`). */
  count?: number;
}

type StandingRun = Partial<Pick<Run, "steps" | "pause" | "paused">> | undefined;

/** A going run is at work while a tool or a step of it runs, and thinking otherwise: what a run does next is ask the model. */
function goingRun(run: StandingRun): BotStanding {
  const steps = run?.steps?.filter((st) => st.status === "running" && st.kind !== "model") ?? [];
  const step = steps[steps.length - 1];
  return step ? { state: "working", why: "step", activity: step.title } : { state: "thinking", why: "thinking" };
}

/** What a run that waits on the person waits for. */
function waitingRun(run: StandingRun): BotStanding {
  const step = run?.steps?.find((st) => st.status === "waiting");
  const why: BotStandingWhy = run?.pause ? "budget" : run?.paused ? "held" : step ? (step.virtual === "ask" ? "answer" : "approval") : "needs-you";
  return { state: "needs-you", why };
}

/** A going run that waits only on a sub-agent held on the person needs you, for what the sub-agent waits on. */
function heldOnChild(s: BotActivityView, run: Run | undefined, now: number): BotStanding | undefined {
  if (!run || shownRunStatus(s, run, now) !== "waiting") return undefined;
  const step = childRequest(s, run, now)?.step;
  return { state: "needs-you", why: step?.virtual === "ask" || step?.ask ? "answer" : "approval" };
}

/**
 * What a bot is doing right now, and why. What is happening comes before what happened: a run that waits on the person
 * (an approval, a question, a budget, or held by them) needs you; a run that is going is thinking or working; then
 * trouble (the circuit is open, failed runs wait for a retry, or the last run failed), then switched off (put away, or
 * every trigger it has turned off), then at rest. A run still queued for a free slot has not started, so the bot shows
 * what it was before. A run going somewhere else (a routine, the CLI, another window) is known by its chat saying it is
 * running, and is working unless this view has that run's steps.
 */
export function botStanding(s: BotActivityView, conv: BotActivitySource, now = Date.now()): BotStanding {
  const sess = s.sessions[conv.id];
  if (sess?.running) {
    const run = s.runs[sess.runId ?? ""];
    if (run?.status === "waiting" || run?.pause || run?.paused) return waitingRun(run);
    if (!sess.waiting) return heldOnChild(s, run, now) ?? goingRun(run);
  } else if (conv.lastStatus === "running") {
    const run = s.runs[conv.lastRunId ?? ""];
    if (run?.status === "waiting") return waitingRun(run);
    const held = heldOnChild(s, run, now);
    if (held) return held;
    return run?.status === "running" ? goingRun(run) : { state: "working", why: "working" };
  } else if (conv.lastStatus === "waiting") return { state: "needs-you", why: "needs-you" };
  if (conv.botHealth?.circuitOpen) return { state: "trouble", why: "circuit" };
  const failedWaiting = s.deadLetters?.filter((d) => d.conversationId === conv.id && (d.status === "pending" || d.status === "retrying")).length ?? 0;
  if (failedWaiting) return { state: "trouble", why: "retry", count: failedWaiting };
  if (conv.lastStatus === "error") return { state: "trouble", why: "failed" };
  if (conv.archived) return { state: "paused", why: "archived" };
  // Its own turn is over, but work it handed to another bot is still going: it is working, somewhere else.
  const elsewhere = handedGoing(s, conv.id, now);
  if (elsewhere) return { state: "working", why: "elsewhere", count: elsewhere };
  if (s.botLooks?.looking.includes(conv.id)) return { state: "working", why: "looking" };
  if (s.botLooks?.byId[conv.id]?.updates.some((u) => isWaiting(u, now))) return { state: "needs-you", why: "brought" };
  const triggersOff = conv.botTriggersOff || (!!conv.botTriggers?.length && conv.botTriggers.every((t) => !t.enabled));
  if (triggersOff) return { state: "paused", why: "triggers-off" };
  // A chat started fresh holds no run of its own, yet the bot has run: only one that never had a chat is new.
  return { state: "idle", why: conv.lastStatus || conv.freshAt ? "ready" : "new" };
}

/** The one state a bot's avatar draws (`botStanding`, without the reason). */
export function botActivity(s: BotActivityView, conv: BotActivitySource): BotAvatarState {
  return botStanding(s, conv).state;
}

/** The colour a bot's standing is said in. "" is neutral. */
export type BotTone = "" | "ok" | "warn" | "danger";

/** Trouble is danger, ready is ok, what has no problem of its own is neutral, and anything that waits, works, or was paused is warn. */
export const STANDING_TONES: Record<BotStandingWhy, BotTone> = {
  answer: "warn", approval: "warn", budget: "warn", held: "warn", "needs-you": "warn", brought: "warn",
  thinking: "warn", step: "warn", working: "warn", looking: "warn", elsewhere: "warn",
  circuit: "danger", retry: "danger", failed: "danger",
  archived: "", "triggers-off": "warn", ready: "ok", new: "",
};

/** A bot's health as every surface says it: the colour and words of its standing. */
export function botHealth(st: BotStanding): { tone: BotTone; label: string } {
  return { tone: STANDING_TONES[st.why], label: botStateLine(st) };
}

/**
 * A fleet row's standing, from the bot engine's runtime state: the same order `botStanding` reads a chat in (trouble,
 * then put away, then paused, then ready). A runtime state has no run in flight, so nothing here waits or works.
 */
export function runtimeStanding(b: BotRuntimeState): BotStanding {
  if (b.circuitState === "open") return { state: "trouble", why: "circuit" };
  if (b.deadLetterCount > 0) return { state: "trouble", why: "retry", count: b.deadLetterCount };
  if (b.circuitState === "half_open" || b.lastStatus === "error") return { state: "trouble", why: "failed" };
  if (!b.enabled) return { state: "paused", why: "archived" };
  if (b.paused) return { state: "paused", why: "triggers-off" };
  return { state: "idle", why: "ready" };
}

/** The fleet's counts, in the words of the standings they count. "On demand" says how a bot starts, not its health. */
export const TILE_WORDS = { circuit: "Stopped after failures", retry: "Failed runs waiting", "triggers-off": "Paused", onDemand: "On demand" } as const;

/** What a run's starter is named from: the bot's triggers, and the chats this view lists. */
export interface RunStarterContext {
  triggers?: readonly Pick<BotTrigger, "id" | "kind" | "label">[];
  convs?: readonly Pick<ConversationSummary, "id" | "title" | "bot">[];
}

const TRIGGER_KIND_WORDS: Record<BotTriggerKind, { a: string; its: string }> = {
  schedule: { a: "a schedule", its: "its schedule" },
  event: { a: "an event", its: "its event" },
  webhook: { a: "a webhook", its: "its webhook" },
  heartbeat: { a: "a check-in", its: "its check-in" },
  mention: { a: "a mention", its: "its mention" },
};
const isTriggerKind = (v: string): v is BotTriggerKind => Object.hasOwn(TRIGGER_KIND_WORDS, v);

/** Sources that say everything in one word or by their prefix (`task:<id>`). */
const STARTER_WORDS: Record<string, string> = {
  trigger: "Started by a trigger",
  task: "Started by a task assigned to it",
  mail: "Started by a message in its mail",
  queued: "Started from the request queue",
  deadletter: "Retry of a failed run",
  replay: "Replay of an earlier trigger",
  playground: "Tried out in the bot's settings",
  test: "Run as a test",
  addressbar: "Asked from the Browser's address bar",
};

/**
 * Who started a run, in words. A run with no source is the person's when it began in this app and another app's when
 * it came through `agent.ask`; a source names a trigger of the bot, a kind of trigger, the bot that handed the work
 * over, or one of the other ways a run starts. A source this does not know is shown as it is: never as the person's.
 */
export function runStartedBy(run: { origin?: Run["origin"]; triggerSource?: string }, ctx: RunStarterContext): string {
  const source = run.triggerSource?.trim();
  if (!source) return run.origin === "worker" ? "Asked by another app" : "Asked by you";
  const cut = source.indexOf(":");
  const head = cut < 0 ? source : source.slice(0, cut);
  const ref = cut < 0 ? "" : source.slice(cut + 1);
  if (head === "trigger" && ref) {
    const trigger = ctx.triggers?.find((t) => t.id === ref);
    if (!trigger) return STARTER_WORDS.trigger ?? "";
    const words = TRIGGER_KIND_WORDS[trigger.kind];
    const label = trigger.label.trim();
    return label ? `Started by ${words.its} “${label}”` : `Started by ${words.a}`;
  }
  if (isTriggerKind(head)) return head === "event" && ref ? `Started by the event ${ref}` : `Started by ${TRIGGER_KIND_WORDS[head].a}`;
  if (head === "handoff") {
    const from = ctx.convs?.find((c) => c.id === ref && c.bot);
    return `Handed over by ${from ? from.title : "another chat"}`;
  }
  return (Object.hasOwn(STARTER_WORDS, head) ? STARTER_WORDS[head] : undefined) ?? `Started by ${source}`;
}

/** The icon a bot wears: the one chosen for it, else the one that goes with its job; undefined when nothing says a job. */
export const iconOfBot = (bot: Partial<Pick<ConversationSummary, "botIdentity" | "title" | "botRole">>): string | undefined =>
  bot.botIdentity?.look?.icon ?? botIconFor({ seed: bot.botIdentity?.look?.seed, title: bot.title, role: bot.botRole, tagline: bot.botIdentity?.tagline });

/** What a bot's avatar is drawn from. `src` is the bot's own picture, drawn in place of the artwork; `drawn` says it is an icon drawn for it. */
export interface BotAvatarLook { seed: string; hue?: number; glyph?: string; icon?: string; src?: string; drawn?: boolean; state: BotAvatarState }

/**
 * A bot as its avatar draws it: its own seed, hue and glyph (the bot's id when it was given none), its icon (the one chosen for it, else
 * the one that goes with its job), its picture when its
 * record says it has one and this view has read it, and its state now.
 */
export function botAvatarOf(s: BotActivityView, conv: BotActivitySource & Pick<ConversationSummary, "botIdentity"> & Partial<Pick<ConversationSummary, "title" | "botRole">>): BotAvatarLook {
  const look = conv.botIdentity?.look;
  const icon = iconOfBot(conv);
  const src = s.botPictures?.[conv.id]?.src;
  return {
    seed: look?.seed || conv.id,
    ...(look?.hue !== undefined ? { hue: look.hue } : {}),
    ...(look?.glyph ? { glyph: look.glyph } : {}),
    ...(icon ? { icon } : {}),
    ...(look?.picture && src ? { src, ...(look.drawn ? { drawn: true } : {}) } : {}),
    state: botActivity(s, conv),
  };
}

export interface BotScope { id: string; label: string; sub: string; icon: string }

/** The scopes the Studio always offers (the blueprints use them). Each is a family of actions; a bot with none ticked may use any action the Agent may. */
export const BOT_SCOPES: readonly BotScope[] = [
  { id: "notes.*", label: "Notes", sub: "Read and write notes", icon: "note" },
  { id: "teamboard.*", label: "Board", sub: "Cards, owners and priorities", icon: "kanban" },
  { id: "files.*", label: "Files", sub: "Files in your workspace", icon: "folder" },
  { id: "browser.*", label: "Browser", sub: "Pages and tabs", icon: "globe" },
];

/** Friendly words for other well-known apps, offered when they are installed. */
export const KNOWN_SCOPES: readonly BotScope[] = [
  ...BOT_SCOPES,
  { id: "editor.*", label: "Editor", sub: "Documents and code you edit", icon: "edit" },
  { id: "calendar.*", label: "Calendar", sub: "Events and invitations", icon: "cal" },
  { id: "mail.*", label: "Mail", sub: "Messages and drafts", icon: "mail" },
  { id: "portal.*", label: "Portal", sub: "Projects and people in your organisation", icon: "org" },
];

/** Action families that belong to the Agent itself (its worker's own actions), never offered as a scope. */
const INTERNAL_PREFIXES = new Set(["agent"]);
const PREFIX_RE = /^[a-z0-9_-]+$/i;

/**
 * The scopes a bot can be limited to: the four the Studio always offers, the well-known apps that are installed, and every
 * other installed app's action family (`terminal.*`, `reader.*`, `vault.*`, `mcp.*` …, named after the app). Scopes the bot
 * already has stay listed (so they can be unticked) even when their app is gone. The Agent's own actions are never offered.
 */
export function availableBotScopes(actions: readonly ActionInfo[] | undefined, selected: readonly string[] = []): BotScope[] {
  const out: BotScope[] = [...BOT_SCOPES];
  const has = (id: string) => out.some((x) => x.id === id);
  const apps = new Map<string, { name: string; count: number }>();
  for (const a of actions ?? []) {
    const prefix = typeof a?.id === "string" ? a.id.split(".")[0] : "";
    if (!prefix || !PREFIX_RE.test(prefix) || INTERNAL_PREFIXES.has(prefix.toLowerCase()) || a.appId === "dev.mini.agent") continue;
    const cur = apps.get(prefix);
    apps.set(prefix, { name: cur?.name || (typeof a.appName === "string" ? a.appName.trim() : ""), count: (cur?.count ?? 0) + 1 });
  }
  for (const k of KNOWN_SCOPES) if (!has(k.id) && apps.has(k.id.slice(0, -2))) out.push(k);
  for (const [prefix, app] of [...apps].sort((a, b) => a[0].localeCompare(b[0]))) {
    const id = `${prefix}.*`;
    if (has(id)) continue;
    const label = app.name || prefix[0].toUpperCase() + prefix.slice(1);
    out.push({ id, label: label.slice(0, 40), sub: `${app.count} action${app.count === 1 ? "" : "s"} from ${label.slice(0, 40)}`, icon: "box" });
  }
  for (const id of selected) if (typeof id === "string" && !has(id)) out.push(id === "*" ? ANY_SCOPE : { id, label: id.replace(/\.\*$/, ""), sub: "Not installed right now", icon: "box" });
  return out;
}

/** `*` (a team bot from the Portal may have it): every action the Agent may use. */
const ANY_SCOPE: BotScope = { id: "*", label: "Any action", sub: "Every app the Agent may use", icon: "box" };

/** A scope's friendly name, for the access line. */
export const scopeLabel = (id: string): string => (id === "*" ? ANY_SCOPE.label : KNOWN_SCOPES.find((x) => x.id === id)?.label ?? id.replace(/\.\*$/, ""));

export const MODE_CHOICES: readonly { value: Mode; label: string; sub: string }[] = [
  { value: "read", label: "Look only", sub: "Looks and reports; never changes anything." },
  { value: "ask", label: "Ask first", sub: "Asks you in Requests before it changes anything." },
];

export interface BotBlueprint {
  id: string;
  /** The name a new bot gets (empty for Custom). */
  name: string;
  title: string;
  blurb: string;
  icon: string;
  role: string;
  instructions: string;
  mode: Mode;
  scopes: string[];
  /** A first responsibility to suggest once the bot exists. */
  checkIn?: { when: string; prompt: string };
  persona?: BotPersonaPreset;
  /** The tagline, first words and starters a bot made from this begins with. Never a look: that comes from the bot's own id. */
  identity?: BotIdentity;
}

export const BLUEPRINTS: readonly BotBlueprint[] = [
  {
    id: "morning", name: "Morning briefing", title: "Morning briefing", icon: "cal", mode: "read", scopes: ["notes.*", "teamboard.*"],
    blurb: "Summarises Tasks, Notes and Board updates.",
    role: "Daily briefing writer",
    instructions: "Each morning, read what changed since the last briefing in my tasks, notes and the Board. Write a short briefing: what is due today, what changed, what needs me. Lead with anything urgent. If nothing changed, say so in one line.",
    checkIn: { when: "Weekdays at 08:30", prompt: "Write this morning's briefing." },
    identity: {
      tagline: "Tells you what is due today and what changed",
      greeting: "I read your tasks, notes and the Board and tell you what is due today, what changed and what needs you. I only read; I never change anything.",
      starters: ["Write this morning's briefing", "What is due today?", "What changed since the last briefing?"],
    },
  },
  {
    id: "triage", name: "Board triage", title: "Board triage", icon: "kanban", mode: "ask", scopes: ["teamboard.*"],
    blurb: "Reviews unassigned Board cards and suggests priorities.",
    role: "Board triager",
    instructions: "Review Board cards that have no owner or no priority. For each, suggest an owner and a priority with a one-line reason. Ask before changing any card. Group the suggestions by urgency.",
    checkIn: { when: "Every 2 hours", prompt: "Triage new unassigned Board cards." },
    identity: {
      tagline: "Suggests who should take each new Board card, and how urgent it is",
      greeting: "I look at Board cards that have no owner or no priority and suggest both, with a one-line reason. I ask before I change any card.",
      starters: ["Triage the unassigned cards", "Which cards have no priority?", "What is most urgent on the board?"],
    },
  },
  {
    id: "watcher", name: "Workspace health check", title: "Workspace health check", icon: "term", mode: "read", scopes: ["files.*"],
    blurb: "Checks workspace changes, terminal output and connected tools.",
    role: "Workspace watcher",
    instructions: "Check what changed in the workspace files, the last terminal output and the status of connected MCP servers. Report failures, new errors and anything that stopped working, with where to look. Stay quiet when everything is fine.",
    checkIn: { when: "Every hour", prompt: "Check the workspace, the terminal and MCP status." },
    identity: {
      tagline: "Tells you when something in the workspace stops working",
      greeting: "I check what changed in the workspace files, the last terminal output and your MCP servers, and report failures and new errors with where to look. When everything is fine I stay quiet.",
      starters: ["Check the workspace now", "What changed since the last check?", "Are the MCP servers connected?"],
    },
  },
  {
    id: "research", name: "Research digest", title: "Research digest", icon: "book", mode: "read", scopes: ["browser.*", "notes.*"],
    blurb: "Tracks topics and writes structured briefs.",
    role: "Research analyst",
    instructions: "Track the topics I give you. For each, find what is new, read the sources and write a structured brief: summary, key points, sources with links, open questions. Keep briefs in my notes and say what changed since the last one.",
    checkIn: { when: "Daily at 17:00", prompt: "Write today's digest for my topics." },
    identity: {
      tagline: "Looks up what is new on the topics you choose",
      greeting: "Give me a topic and I find what is new, read the sources and write a brief: a summary, the key points, links and open questions. I keep the briefs in your notes.",
      starters: ["Write today's digest", "Follow a new topic", "What is new on my topics?"],
    },
  },
  {
    id: "custom", name: "", title: "Custom bot", icon: "agent", mode: "ask", scopes: [],
    blurb: "Start from scratch: your name, role and instructions.",
    role: "Assistant",
    instructions: "",
  },
];

/** The blueprints Bot Studio v2 adds. Kept apart from `BLUEPRINTS`, whose five the older sheet lists. */
export const EXTRA_BLUEPRINTS: readonly BotBlueprint[] = [
  {
    id: "reviewer", name: "Code reviewer", title: "Code reviewer", icon: "edit", mode: "read", scopes: ["files.*", "editor.*"], persona: "skeptical",
    blurb: "Reviews changed files for bugs, risks and missing tests.",
    role: "Code reviewer",
    instructions: "Review the files that changed since your last review. For each finding, say the file and line, how serious it is, why it matters and how to fix it. Lead with bugs and security problems, then risks, then suggestions. Never change a file. If nothing needs attention, say so in one line.",
    checkIn: { when: "Weekdays at 16:00", prompt: "Review today's changes." },
    identity: {
      tagline: "Finds bugs, risks and missing tests in what changed",
      greeting: "I read the files that changed and report what I find: the file and line, how serious it is, why it matters and how to fix it. I never change a file.",
      starters: ["Review today's changes", "Review the file I have open", "Which change is the riskiest?"],
    },
  },
  {
    id: "watchdog", name: "Build and test watchdog", title: "Build and test watchdog", icon: "term", mode: "read", scopes: ["files.*", "terminal.*"], persona: "concise",
    blurb: "Watches test runs and open changes; reports what broke and where.",
    role: "Test and change watchdog",
    instructions: "Check the latest test and build output in the terminal and the files that changed since your last check. Report each new failure with the test or command, the error and the change most likely behind it. Never change a file or run a command that changes anything. Stay quiet when everything passes.",
    checkIn: { when: "Every 30 minutes", prompt: "Check the tests and what changed." },
    identity: {
      tagline: "Reports what broke in the tests, and which change did it",
      greeting: "I read the latest test and build output and the files that changed, and report each new failure with the change most likely behind it. I never change a file. When everything passes I stay quiet.",
      starters: ["Check the tests and what changed", "What failed in the last run?", "Which change most likely broke the build?"],
    },
  },
  {
    id: "docs", name: "Docs maintainer", title: "Docs maintainer", icon: "note", mode: "ask", scopes: ["files.*", "notes.*"], persona: "thorough",
    blurb: "Keeps docs and notes in step with what changed.",
    role: "Documentation maintainer",
    instructions: "Compare the docs and notes with the files that changed since your last pass. List what is out of date, missing or wrong, and propose the exact edit for each. Ask before changing any file or note. Keep the wording and structure the docs already use.",
    checkIn: { when: "Daily at 18:00", prompt: "Check the docs against today's changes." },
    identity: {
      tagline: "Keeps your docs and notes in step with the code",
      greeting: "I compare your docs and notes with the files that changed, list what is out of date, missing or wrong, and propose the exact edit for each. I ask before I change a file or a note.",
      starters: ["Check the docs against today's changes", "Which docs are out of date?", "Propose an edit for the README"],
    },
  },
];

/** Every blueprint Bot Studio v2 offers: the five, then the new ones, Custom last. */
export const ALL_BLUEPRINTS: readonly BotBlueprint[] = [...BLUEPRINTS.filter((b) => b.id !== "custom"), ...EXTRA_BLUEPRINTS, ...BLUEPRINTS.filter((b) => b.id === "custom")];

/** A bot's saved settings as the Studio edits them. */
export function configOf(c: Conversation | undefined): BotConfig {
  return {
    role: c?.botRole ?? "Assistant",
    instructions: c?.botInstructions ?? "",
    mode: c?.botMode === "read" || c?.botMode === "full" ? c.botMode : "ask",
    model: typeof c?.botModel === "string" ? c.botModel : "",
    triageModel: typeof c?.botTriageModel === "string" ? c.botTriageModel : "",
    scopes: Array.isArray(c?.botAllowedActions) ? c.botAllowedActions.filter((s): s is string => typeof s === "string") : [],
    ...(c?.botPersona ? { persona: c.botPersona } : {}),
    ...(typeof c?.botFallbackModel === "string" && c.botFallbackModel ? { fallbackModel: c.botFallbackModel } : {}),
    ...(c?.botThinking ? { thinking: c.botThinking } : {}),
    ...(typeof c?.botMaxSteps === "number" ? { maxSteps: c.botMaxSteps } : {}),
    ...(typeof c?.botTokenBudget === "number" ? { tokenBudget: c.botTokenBudget } : {}),
    ...(typeof c?.botMaxRunsPerHour === "number" ? { maxRunsPerHour: c.botMaxRunsPerHour } : {}),
    ...(typeof c?.botCircuitThreshold === "number" ? { circuitThreshold: c.botCircuitThreshold } : {}),
    ...(c?.botSkills?.length ? { skills: [...c.botSkills] } : {}),
    ...(c?.botTriggers?.length ? { triggers: c.botTriggers.map((t) => ({ ...t })) } : {}),
    ...(c?.botHandoffs?.length ? { handoffs: c.botHandoffs.map((r) => ({ ...r })) } : {}),
    ...identityPart(c?.botIdentity),
  };
}

/** A stored identity as the Studio edits it: what is too long is cut and what is the wrong shape is dropped, never thrown on. */
function identityPart(stored: unknown): Pick<BotConfig, "identity"> {
  const identity = clampBotIdentity(stored);
  return identity ? { identity } : {};
}

/** Plain words for what a bot may do. */
export function accessLine(cfg: Pick<BotConfig, "mode" | "scopes">): string {
  const mode = cfg.mode === "read" ? "Look only" : cfg.mode === "full" ? "Make changes in Mini" : "Ask first";
  const scopes = cfg.scopes.length ? cfg.scopes.map(scopeLabel).join(", ") : "any app";
  return `${mode} · ${scopes}`;
}

// ---------------------------------------------------------------- suggested schedules (blueprint check-ins, the bot's own hint)

/** The schedule arguments `recipes.routine.create.v1` takes: exactly one of `every`, `daily` (with `weekdays` or `days`), `weeks` or `monthly`. */
export type ScheduleArgs = { every: string | number } | { daily: string; weekdays?: true; days?: number[] } | RareArgs;
type RareArgs = { weeks: number; from: string; at: string } | { monthly: string; months?: number; from?: string; at: string };

const DAY_NAMES: [RegExp, number][] = [[/^sun(day)?s?$/, 0], [/^mon(day)?s?$/, 1], [/^tue(s(day)?)?s?$/, 2], [/^wed(nesday)?s?$/, 3], [/^thu(r(s(day)?)?)?s?$/, 4], [/^fri(day)?s?$/, 5], [/^sat(urday)?s?$/, 6]];

/** "09:00", "9:30am", "5 pm", "17.45" (and a bare "9" after "at") → "HH:MM" (24 h), or undefined. */
function clockOf(raw: string, bareHour: boolean): string | undefined {
  const m = /^(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?$/.exec(raw.trim());
  if (!m) return undefined;
  let h = Number(m[1]);
  const min = m[2] === undefined ? 0 : Number(m[2]);
  const half = m[3]?.[0];
  if (m[2] === undefined && !half && !bareHour) return undefined; // "Mon 9" is not clearly a time; "Mon at 9" is
  if (half) {
    if (h < 1 || h > 12) return undefined;
    h = (h % 12) + (half === "p" ? 12 : 0);
  }
  if (h > 23 || min > 59) return undefined;
  return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

const COUNTS: Record<string, number> = { other: 2, second: 2, two: 2, three: 3, four: 4, five: 5, six: 6 };
const NTH_SAID: Record<string, string> = { "1st": "first", "2nd": "second", "3rd": "third", "4th": "fourth" };
const FULL_DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

/**
 * What comes round less often than every week, without its time, on the days a bot keeps itself (`parseScheduleHint`,
 * core/bot-engine.ts): weeks counted from one fixed Monday, months from January. Recipes has the same (`hintDays`,
 * apps/recipes/src/calendar.ts).
 */
function rareArgs(words: string, at: string, now: number): RareArgs | { daily: string; days: number[] } | undefined {
  const weekday = (w: string) => DAY_NAMES.find(([re]) => re.test(w))?.[1];
  const countOf = (w: string | undefined) => (w === undefined ? 1 : (COUNTS[w] ?? Number(w)));
  const today = new Date(now);
  const other = /^(?:every|each) (?:other|second) ([a-z]+)$/.exec(words), named = other ? weekday(other[1]) : undefined;
  const week = /^(?:(weekly)|(bi-?weekly|fortnightly)|(?:every|each) (?:(other|second|two|three|four|five|six|\d{1,2}) )?weeks?)(?:(?: on)? ([a-z]+))?$/.exec(words);
  if (week || named !== undefined) {
    const wd = named ?? (week?.[4] ? weekday(week[4]) : 1), n = named !== undefined || week?.[2] ? 2 : countOf(week?.[3]);
    if (wd === undefined || n < 1 || n > 52) return undefined;
    if (n === 1) return { daily: at, days: [wd] };
    const day = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()) / 86_400_000;
    const week0 = Math.ceil(Math.floor((day - 4) / 7) / n) * n, first = 4 + week0 * 7 + ((wd + 6) % 7);
    return { weeks: n, from: new Date((first < day ? first + n * 7 : first) * 86_400_000).toISOString().slice(0, 10), at };
  }
  const every = /^(?:(monthly)|(quarterly|(?:every|each) quarter)|(?:every|each) (?:(other|second|two|three|four|five|six|\d{1,2}) )?months?)(?: on)?(?: the)?(?: (.+))?$/.exec(words);
  const of = every ? null : /^(?:on )?(?:the |every |each )?(.+?) (?:of )?(?:the|each|every) (month|quarter)$/.exec(words);
  if (!every && !of) return undefined;
  const months = every?.[2] || of?.[2] === "quarter" ? 3 : countOf(every?.[3]), said = (every ? every[4] : of?.[1]) ?? "1st";
  if (![1, 2, 3, 6, 12].includes(months)) return undefined;
  const nth = /^(1st|2nd|3rd|4th|first|second|third|fourth|last) ([a-z]+)$/.exec(said), wd = nth ? weekday(nth[2]) : undefined, date = Number(/^(\d{1,2})(?:st|nd|rd|th)$/.exec(said)?.[1] ?? (said === "first day" ? 1 : 0));
  // A bot leaves out the months without a 31st and Recipes takes their last day, so nobody is given one for the other.
  const on = nth && wd !== undefined ? `${NTH_SAID[nth[1]] ?? nth[1]} ${FULL_DAYS[wd]}` : date >= 1 && date <= 28 ? String(date) : said === "last day" && months === 1 ? said : undefined;
  return on ? { monthly: on, ...(months > 1 ? { months, from: `${today.getFullYear()}-01-01` } : {}), at } : undefined;
}

/**
 * A schedule in words, as blueprints and bots suggest it, to the arguments Recipes takes. Undefined when it is not one of
 * the plain forms (the person can still set it up in Recipes):
 * "Weekdays 09:00" / "Weekdays at 8:30am" → `{daily, weekdays}`; "Daily 08:30", "Every day at 18:00", "8:30am" → `{daily}`;
 * "Mon 09:00", "Mon, Wed and Fri at 9", "Weekends 10:00" → `{daily, days}`; "Every 30m" → `{every: "30m"}`;
 * "Every 2 hours", "Hourly" → `{every: "2h"}` / `{every: "1h"}`; "Every 15 minutes" → `{every: 15}`.
 * With `now`, for a routine, also "Every 2 weeks on Monday" → `{weeks, from}` and "First Monday of the month at 9:00", "Quarterly"
 * → `{monthly, months, from}`, at 09:00 when they say no time. Without it these stay unread: the row that shows a bot's own schedule
 * is written as five cron fields, which cannot say them.
 * Recipes reads the same words into its sheet (`parseSchedulePreset`, apps/recipes/src/core.ts): keep the two in step.
 */
export function scheduleArgsFromHint(when: string | undefined): Exclude<ScheduleArgs, RareArgs> | undefined;
export function scheduleArgsFromHint(when: string | undefined, now: number | undefined): ScheduleArgs | undefined;
export function scheduleArgsFromHint(when: string | undefined, now?: number): ScheduleArgs | undefined {
  if (typeof when !== "string") return undefined;
  const s = when.trim().toLowerCase().replace(/\s+/g, " ").replace(/[.;]$/, "");
  if (!s || s.length > 80) return undefined;
  if (/^(hourly|every hour)$/.test(s)) return { every: "1h" };
  if (/^every minute$/.test(s)) return { every: 1 };
  let m = /^every (\d{1,4}) ?(m|min|mins|minutes?|h|hrs?|hours?)$/.exec(s);
  if (m) {
    const n = Number(m[1]);
    if (n < 1) return undefined;
    const unit = m[2];
    if (unit.startsWith("h")) return { every: `${n}h` };
    return unit === "m" ? { every: `${n}m` } : { every: n };
  }
  // "<days> [at] <time>", or a time alone ("8:30am", "at 9"): every day.
  m = /^(?:(.*?) )??(at )?(\d{1,2}(?:[:.]\d{2})?(?: ?(?:am|pm|a\.m\.|p\.m\.))?)$/.exec(s);
  const at = m ? clockOf(m[3], !!m[2]) : undefined;
  if (now !== undefined && (!m || at)) {
    const rare = rareArgs((m ? m[1] ?? "" : s).replace(/,$/, ""), at ?? "09:00", now);
    if (rare) return rare;
  }
  if (!m) return undefined;
  const head = (m[1] ?? "").trim();
  if (!at) return undefined;
  if (!head || /^(daily|every day|each day|everyday)$/.test(head)) return { daily: at };
  if (/^(weekdays|every weekday|each weekday|mon(day)?\s?-\s?fri(day)?)$/.test(head)) return { daily: at, weekdays: true };
  if (/^(weekends|every weekend)$/.test(head)) return { daily: at, days: [0, 6] };
  const parts = head.replace(/^(every|each|on) /, "").replace(/\s*(?:,|&|\band\b)\s*/g, " ").split(/\s+/).filter(Boolean);
  const days: number[] = [];
  for (const p of parts) {
    const d = DAY_NAMES.find(([re]) => re.test(p))?.[1];
    if (d === undefined) return undefined;
    if (!days.includes(d)) days.push(d);
  }
  if (!days.length) return undefined;
  days.sort((a, b) => a - b);
  return days.join(",") === "1,2,3,4,5" ? { daily: at, weekdays: true } : { daily: at, days };
}

// ---------------------------------------------------------------- schedules built in Bot Studio

/** A schedule as Bot Studio's form holds it. `at` is a time of day ("08:30", "5 pm"); `days` are 0 (Sunday) to 6. */
export type ScheduleDraft =
  | { kind: "every"; n: number; unit: "minutes" | "hours" }
  | { kind: "daily"; at: string }
  | { kind: "weekdays"; at: string }
  | { kind: "days"; at: string; days: number[] };

const DAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const listWords = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

/**
 * A form's schedule as the words to show and the arguments Recipes takes. Undefined when it is not a schedule: a count
 * that is not a whole number from 1 (at most 1440 minutes or 168 hours), a time that is not one, or no day picked.
 * The words read back to the same arguments through `scheduleArgsFromHint`.
 */
export function scheduleFromDraft(d: ScheduleDraft): { when: string; args: ScheduleArgs } | undefined {
  if (d.kind === "every") {
    const max = d.unit === "hours" ? 168 : 1440;
    if (!Number.isInteger(d.n) || d.n < 1 || d.n > max) return undefined;
    if (d.unit === "hours") return { when: d.n === 1 ? "Every hour" : `Every ${d.n} hours`, args: { every: `${d.n}h` } };
    return { when: d.n === 1 ? "Every minute" : `Every ${d.n} minutes`, args: { every: d.n } };
  }
  const at = typeof d.at === "string" ? clockOf(d.at.trim().toLowerCase(), true) : undefined;
  if (!at) return undefined;
  if (d.kind === "daily") return { when: `Daily at ${at}`, args: { daily: at } };
  if (d.kind === "weekdays") return { when: `Weekdays at ${at}`, args: { daily: at, weekdays: true } };
  const days = [...new Set((Array.isArray(d.days) ? d.days : []).filter((x) => Number.isInteger(x) && x >= 0 && x <= 6))].sort((a, b) => a - b);
  if (!days.length) return undefined;
  if (days.length === 7) return { when: `Daily at ${at}`, args: { daily: at } };
  if (days.join(",") === "1,2,3,4,5") return { when: `Weekdays at ${at}`, args: { daily: at, weekdays: true } };
  return { when: `${listWords(days.map((x) => DAY_SHORT[x]))} at ${at}`, args: { daily: at, days } };
}

/** The form's schedule for a schedule in words, or undefined when the form cannot make it ("first Monday of the month", `0 9 1 * *`). */
export function draftFromHint(when: string | undefined): ScheduleDraft | undefined {
  // a chat's schedule may be kept as cron, and "15 9 * * 1-5" is one of the form's own
  const args = scheduleArgsFromHint(when) ?? (when ? scheduleArgsFromHint(whenWords(when)) : undefined);
  if (!args) return undefined;
  if ("every" in args) return { kind: "every", n: Number.parseInt(String(args.every), 10), unit: String(args.every).endsWith("h") ? "hours" : "minutes" };
  return args.weekdays ? { kind: "weekdays", at: args.daily } : args.days ? { kind: "days", at: args.daily, days: args.days } : { kind: "daily", at: args.daily };
}

/**
 * A time in words, or as `/schedule` takes it (`every 30m`, five cron fields), as the expression a schedule's row keeps
 * (core/scheduler.ts). Undefined for one a row cannot say ("first Monday of the month") or that never comes.
 */
export function expressionOf(when: string): string | undefined {
  const said = when.trim(), args = scheduleArgsFromHint(said);
  const expression = args ? scheduleExpression(args) : said;
  try {
    nextRun(expression, Date.now());
    return expression;
  } catch {
    return undefined;
  }
}

/** A schedule's time as it is shown: a chat's `every 2h` is kept as "every 120 minutes" and its weekdays as cron, which nobody says. */
export function hintSays(hint: string | undefined): string | undefined {
  if (hint && /^\S+(?: \S+){4}$/.test(hint.trim()) && /^[\d*]/.test(hint.trim())) {
    const says = scheduleSays(hint);
    return says === "At set times" ? hint : says;
  }
  const minutes = Number(/^every (\d+) minutes$/i.exec(hint?.trim() ?? "")?.[1]);
  if (!minutes || minutes % 60) return hint;
  const [n, unit] = minutes % 1440 ? [minutes / 60, "hour"] : [minutes / 1440, "day"];
  return n === 1 ? `Every ${unit}` : `Every ${n} ${unit}s`;
}

/** An expression as a person would type it ("Every weekday at 09:00"), where that reads back to the very same; else as it is. */
export function whenWords(expression: string): string {
  const words = scheduleSays(expression).replace(/\s/g, " ");
  return expressionOf(words) === expression.trim() ? words : expression.trim();
}

/** The expression for a bot's schedule on its row: the row's own while the time is the same (`every 2h` stays that). */
export function rowExpression(t: BotTrigger, row?: ChatSchedule): string | undefined {
  const hint = (t.scheduleHint ?? t.label).trim();
  return row && scheduleTriggerOf(row).scheduleHint === hint ? row.expression : expressionOf(hint);
}

/** What a scheduled check-in says to the bot when neither a blueprint nor the bot gave a message. */
export const DEFAULT_CHECKIN_PROMPT = "Do your scheduled check-in and tell me what needs my attention.";

/** The blueprint a bot was made from, when its role and instructions are still the blueprint's. */
export function blueprintOf(c: Pick<Conversation, "botRole" | "botInstructions"> | undefined): BotBlueprint | undefined {
  if (!c) return undefined;
  return ALL_BLUEPRINTS.find((b) => b.id !== "custom" && b.role === (c.botRole ?? "").trim() && b.instructions === (c.botInstructions ?? "").trim());
}

/**
 * The first schedule to suggest for a bot that has none: the one its blueprint suggested when it was made (`fresh`), the
 * schedule the bot itself proposed (`botScheduleHint`), or its unchanged blueprint's check-in.
 */
export function scheduleSuggestion(conv: Pick<Conversation, "id" | "botRole" | "botInstructions" | "botScheduleHint">, fresh?: { convId: string; when: string; prompt: string }): { when: string; prompt: string; args?: ScheduleArgs } | undefined {
  const pick = fresh?.convId === conv.id ? { when: fresh.when, prompt: fresh.prompt }
    : typeof conv.botScheduleHint === "string" && conv.botScheduleHint.trim() ? { when: conv.botScheduleHint.trim().slice(0, 80), prompt: blueprintOf(conv)?.checkIn?.prompt ?? DEFAULT_CHECKIN_PROMPT }
      : blueprintOf(conv)?.checkIn;
  if (!pick) return undefined;
  const args = scheduleArgsFromHint(pick.when, Date.now());
  return { when: pick.when, prompt: pick.prompt, ...(args ? { args } : {}) };
}

// ---------------------------------------------------------------- responsibilities (Recipes routines)

export interface BotRoutine {
  id: string;
  label: string;
  enabled: boolean;
  /** "Every 15 minutes", "Weekdays 08:30". */
  describe?: string;
  nextAt?: number;
  lastAt?: number;
  lastStatus?: string;
  pausedReason?: string;
}

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v : undefined);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

function scheduleWords(f: unknown): string | undefined {
  if (!f || typeof f !== "object") return undefined;
  const s = f as { kind?: string; every?: number; at?: string; cron?: string; date?: string };
  if (s.kind === "minutes") return Number(s.every) === 1 ? "Every minute" : `Every ${s.every} minutes`;
  if (s.kind === "hours") return Number(s.every) === 1 ? "Every hour" : `Every ${s.every} hours`;
  if (s.kind === "daily" && s.at) return `Daily ${s.at}`;
  if (s.kind === "weekdays" && s.at) return `Weekdays ${s.at}`;
  if (s.kind === "cron" && s.cron) return `Cron ${s.cron}`;
  if (s.kind === "days" && s.at) return `Some days ${s.at}`;
  if (s.kind === "weeks" && s.at) return `${Number(s.every) === 1 ? "Every week" : `Every ${s.every} weeks`} ${s.at}`;
  if (s.kind === "monthly" && s.at) return `${(s.every ?? 1) === 1 ? "Every month" : Number(s.every) === 12 ? "Every year" : `Every ${s.every} months`} ${s.at}`;
  if (s.kind === "once" && s.at) return `Once ${s.at}`;
  return undefined;
}

/**
 * The routines that keep the chat `convId` busy, from `recipes.routine.list.v1`: heartbeats aimed at the chat
 * (`heartbeat.conversationId`, or a flat `conversationId`). Anything malformed is skipped.
 */
export function routinesFor(output: unknown, convId: string): BotRoutine[] {
  const list = output && typeof output === "object" ? (output as { routines?: unknown }).routines : undefined;
  if (!Array.isArray(list)) return [];
  const out: BotRoutine[] = [];
  for (const raw of list) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown> & { heartbeat?: { conversationId?: unknown; prompt?: unknown }; host?: Record<string, unknown> };
    const chat = str(r.conversationId) ?? str(r.heartbeat?.conversationId);
    const id = str(r.id);
    if (!id || chat !== convId) continue;
    const host = r.host && typeof r.host === "object" ? r.host : {};
    out.push({
      id,
      label: str(r.label) ?? str(r.heartbeat?.prompt) ?? "Check in",
      enabled: r.enabled !== false,
      describe: str(host.describe) ?? scheduleWords(r.schedule),
      nextAt: num(host.nextAt),
      lastAt: num(host.lastAt),
      lastStatus: str(host.lastStatus),
      pausedReason: str(r.pausedReason) ?? str(host.pausedReason),
    });
  }
  return out.sort((a, b) => Number(b.enabled) - Number(a.enabled) || (a.nextAt ?? Infinity) - (b.nextAt ?? Infinity));
}

/** A past moment as a day and a time, in the person's own format: "23 Nov, 14:05". */
export const stampText = (at: number): string => new Date(at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** When a routine runs next, in words: "in 5 min", "today 08:30", "tomorrow 08:30", "Mon 08:30". */
export function whenText(at: number | undefined, now = Date.now()): string {
  if (!at) return "";
  const d = at - now;
  if (d <= 60_000) return "any moment";
  if (d < 3_600_000) return `in ${Math.round(d / 60_000)} min`;
  const t = new Date(at);
  const hm = `${String(t.getHours()).padStart(2, "0")}:${String(t.getMinutes()).padStart(2, "0")}`;
  const day = (x: Date) => `${x.getFullYear()}-${x.getMonth()}-${x.getDate()}`;
  const n = new Date(now);
  if (day(t) === day(n)) return `today ${hm}`;
  if (day(t) === day(new Date(now + 86_400_000))) return `tomorrow ${hm}`;
  return `${t.toLocaleDateString(undefined, { weekday: "short" })} ${hm}`;
}

/** "12 quiet checks · last checked 5 min ago — Nothing new". */
export function quietLine(q: Conversation["quietChecks"], now = Date.now()): string {
  if (!q || !(q.count > 0)) return "";
  const s = Math.max(0, Math.round((now - q.lastAt) / 1000));
  const when = s < 45 ? "just now" : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86_400 ? `${Math.round(s / 3600)} h ago` : s < 172_800 ? "yesterday" : new Date(q.lastAt).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  const summary = q.lastSummary?.replace(/\s+/g, " ").trim();
  return `${q.count} quiet check${q.count === 1 ? "" : "s"} · last checked ${when}${summary ? ` — ${summary.length > 80 ? `${summary.slice(0, 79)}…` : summary}` : ""}`;
}

// ---------------------------------------------------------------- recovery (held locks, interrupted sends and deletions)

export interface BotStatus {
  convId: string;
  /** The claim on the bot's lock, as stored (a run, or a settings change, holds it while it works). */
  locked?: unknown;
  /** A deletion claim: `{deleted: true, id, started?}`. */
  deletion?: { deleted?: boolean; started?: boolean };
  /** Follow-up writes recovered runs left undone, newest first, and how each was settled (`AgentStore.listBotReconcile`). */
  reconcileLog?: ReconcileLogEntry[];
  checkedAt: number;
}

/** Reconcile records the recovery banner lists. */
export const MAX_SHOWN_RECONCILE = 5;

/**
 * What a held claim asks the person to settle before it is released (see `AgentStore.recoverBotLock`), followed through
 * a recovery that was interrupted: whether its holder sealed it, the approval requests it left pending on the host (each
 * one to confirm by id), and the follow-up writes it left undone (finished on release when `repair` is there, otherwise
 * settled by hand).
 */
export function lockChecks(locked: unknown): { sealed: boolean; requests: string[]; reconcile?: ClaimReconcile } {
  const obj = (v: unknown) => (v && typeof v === "object" ? (v as { sealed?: unknown; unresolvedRequests?: unknown; reconcile?: unknown; recovering?: unknown }) : undefined);
  const top = obj(locked);
  const requests = new Set<string>();
  let reconcile: ClaimReconcile | undefined;
  let c = top;
  for (let depth = 0; depth < 21 && c; depth++, c = obj(c.recovering)) {
    if (Array.isArray(c.unresolvedRequests)) for (const r of c.unresolvedRequests) if (typeof r === "string" && r) requests.add(r);
    if (c.reconcile && typeof c.reconcile === "object") reconcile = c.reconcile as ClaimReconcile;
  }
  return { sealed: !!top?.sealed, requests: [...requests], ...(reconcile ? { reconcile } : {}) };
}

/** One line on a follow-up a run left undone: which writes, and what releasing does about them. */
export function reconcileLine(r: ClaimReconcile): string {
  const what = r.followUp?.kind === "trigger" ? "its trigger's records" : r.followUp?.kind === "handoff" ? "a handoff's dead letter" : r.followUp?.kind === "dead_letter_retry" ? "a dead letter's retry status" : "its follow-up records";
  const parts: string[] = [];
  for (const d of r.repair?.deadLetters ?? []) parts.push(`dead letter ${d.id}`);
  if (r.repair?.idempotency) parts.push(`event key "${r.repair.idempotency.key}"`);
  if (r.repair?.retry) parts.push(`retry of ${r.repair.retry.deadLetterId}`);
  return `${what} weren't saved (${r.error})${parts.length ? `: ${parts.join(", ")}` : ""}`;
}

/** A lock younger than this may be a settings change or a run starting elsewhere: it is not shown unless something is stuck. */
export const LOCK_QUIET_MS = 15_000;

/** How long after its owner's last sign a run's hold is left to settle by itself: the wait before a run counts as cut off, twice. */
export const SETTLES_MS = 60_000;

export const lockAt = (locked: unknown): number | undefined => num((locked as { at?: unknown } | null | undefined)?.at);

/**
 * What the recovery banner shows, if anything. Healthy bots show nothing. A held lock shows when this view is not
 * the one running the bot and it has been held for a while (or a saved message is waiting on it). An interrupted
 * send (`pendingSend`) and an interrupted deletion always show.
 */
export function recoveryView(o: { status?: BotStatus; convId?: string; runningHere: boolean; pendingSend: boolean; now?: number; /** The chat's last run, not ended, and when its owner last wrote. */ run?: { id: string; beat?: number } }): { lock: boolean; send: boolean; deletion: "none" | "pending" | "started" } {
  const st = o.status && o.status.convId === o.convId ? o.status : undefined;
  const now = o.now ?? Date.now();
  const at = lockAt(st?.locked);
  // Its own run holds it, and was at work a moment ago: in another view, or in a Mini that has just been closed, where the run is
  // found cut off and goes on by itself within the minute. Nothing for the person to untangle yet.
  const settling = !!o.run?.beat && now - o.run.beat < SETTLES_MS && (st?.locked as { id?: unknown } | null | undefined)?.id === o.run.id;
  const lock = !!st?.locked && !o.runningHere && !settling && (o.pendingSend || at === undefined || now - at > LOCK_QUIET_MS);
  const deletion = st?.deletion?.deleted ? (st.deletion.started ? "started" : "pending") : "none";
  return { lock, send: o.pendingSend && !settling, deletion };
}
