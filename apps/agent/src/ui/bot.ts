// Bot Studio, the UI side: the bot fields a conversation may carry, the blueprints a new bot can start from, the routines
// ("responsibilities") that keep it busy, and when its recovery banner shows. Pure, so it is tested without a DOM.
//
// The bot fields (`botMode`, `botModel`, `botAllowedActions`, `quietChecks`) are persisted by the agent core. They are
// typed here as optional extras so this UI compiles on its own and picks the core's fields up unchanged once they exist.
import type { Conversation, ConversationSummary } from "../core/types";

export type BotMode = "read" | "ask" | "full";
export interface QuietChecks {
  /** Routine checks that found nothing worth a message. */
  count: number;
  /** When the last one ran (ms). */
  lastAt: number;
  /** Its one-line result ("Nothing new"). */
  lastSummary?: string;
}
export interface BotExtras {
  /** The most a run of this bot may do; the person's agent mode and rules still decide (never looser). */
  botMode?: BotMode;
  /** The model key (`provider::model`, as the composer stores it) the bot runs with instead of the composer's model. */
  botModel?: string;
  /** Action patterns (`notes.*`) the bot may use; empty or absent: any action the Agent may use. */
  botAllowedActions?: string[];
  quietChecks?: QuietChecks;
}
export type BotConversation = Conversation & BotExtras;
export type BotSummary = ConversationSummary & BotExtras;

/** The bot fields of a conversation, read without widening the core types. */
export const botFields = (c: Conversation | ConversationSummary | undefined): BotExtras => (c ?? {}) as BotExtras;

/** What a person sets when making or editing a bot. */
export interface BotConfig {
  role: string;
  instructions: string;
  mode: BotMode;
  /** Empty: the composer's model. */
  model: string;
  scopes: string[];
}

/** The scopes the Studio offers. Each is a family of actions; a bot with none ticked may use any action the Agent may. */
export const BOT_SCOPES: readonly { id: string; label: string; sub: string; icon: string }[] = [
  { id: "notes.*", label: "Notes", sub: "Read and write notes", icon: "note" },
  { id: "teamboard.*", label: "Team Board", sub: "Cards, owners and priorities", icon: "kanban" },
  { id: "files.*", label: "Files", sub: "Files in your workspace", icon: "folder" },
  { id: "browser.*", label: "Browser", sub: "Pages and tabs", icon: "globe" },
];

export const MODE_CHOICES: readonly { value: BotMode; label: string; sub: string }[] = [
  { value: "read", label: "Read only", sub: "Looks and reports; never changes anything." },
  { value: "ask", label: "Ask before acting", sub: "Asks you in Requests before it changes anything." },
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
  mode: BotMode;
  scopes: string[];
  /** A first responsibility to suggest once the bot exists. */
  checkIn?: { when: string; prompt: string };
}

export const BLUEPRINTS: readonly BotBlueprint[] = [
  {
    id: "morning", name: "Morning Briefing", title: "Morning Briefing", icon: "cal", mode: "read", scopes: ["notes.*", "teamboard.*"],
    blurb: "Summarizes Tasks, Notes and Team Board updates.",
    role: "Daily briefing writer",
    instructions: "Each morning, read what changed since the last briefing in my tasks, notes and the Team Board. Write a short briefing: what is due today, what changed, what needs me. Lead with anything urgent. If nothing changed, say so in one line.",
    checkIn: { when: "Weekdays at 08:30", prompt: "Write this morning's briefing." },
  },
  {
    id: "triage", name: "Board Triage", title: "Board Triage", icon: "kanban", mode: "ask", scopes: ["teamboard.*"],
    blurb: "Reviews unassigned Team Board cards and suggests priorities.",
    role: "Team Board triager",
    instructions: "Review Team Board cards that have no owner or no priority. For each, suggest an owner and a priority with a one-line reason. Ask before changing any card. Group the suggestions by urgency.",
    checkIn: { when: "Every 2 hours", prompt: "Triage new unassigned Team Board cards." },
  },
  {
    id: "watcher", name: "Repo & Build Watcher", title: "Repo & Build Watcher", icon: "term", mode: "read", scopes: ["files.*"],
    blurb: "Checks workspace changes, terminal output and MCP status.",
    role: "Workspace watcher",
    instructions: "Check what changed in the workspace files, the last terminal output and the status of connected MCP servers. Report failures, new errors and anything that stopped working, with where to look. Stay quiet when everything is fine.",
    checkIn: { when: "Every hour", prompt: "Check the workspace, the terminal and MCP status." },
  },
  {
    id: "research", name: "Research Digest", title: "Research Digest", icon: "book", mode: "read", scopes: ["browser.*", "notes.*"],
    blurb: "Tracks topics and writes structured briefs.",
    role: "Research analyst",
    instructions: "Track the topics I give you. For each, find what is new, read the sources and write a structured brief: summary, key points, sources with links, open questions. Keep briefs in my notes and say what changed since the last one.",
    checkIn: { when: "Daily at 17:00", prompt: "Write today's digest for my topics." },
  },
  {
    id: "custom", name: "", title: "Custom Bot", icon: "agent", mode: "ask", scopes: [],
    blurb: "Start from scratch: your name, role and instructions.",
    role: "Assistant",
    instructions: "",
  },
];

export const blueprintById = (id: string): BotBlueprint => BLUEPRINTS.find((b) => b.id === id) ?? BLUEPRINTS[BLUEPRINTS.length - 1]!;

/** A bot's saved settings as the Studio edits them. */
export function configOf(c: Conversation | undefined): BotConfig {
  const x = botFields(c);
  return {
    role: c?.botRole ?? "Assistant",
    instructions: c?.botInstructions ?? "",
    mode: x.botMode === "read" || x.botMode === "full" ? x.botMode : "ask",
    model: typeof x.botModel === "string" ? x.botModel : "",
    scopes: Array.isArray(x.botAllowedActions) ? x.botAllowedActions.filter((s): s is string => typeof s === "string") : [],
  };
}

/** Plain words for what a bot may do. */
export function accessLine(cfg: Pick<BotConfig, "mode" | "scopes">): string {
  const mode = cfg.mode === "read" ? "Read only" : cfg.mode === "full" ? "Full access" : "Asks before acting";
  const scopes = cfg.scopes.length ? cfg.scopes.map((s) => BOT_SCOPES.find((x) => x.id === s)?.label ?? s.replace(/\.\*$/, "")).join(", ") : "any app";
  return `${mode} · ${scopes}`;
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
  const s = f as { kind?: string; every?: number; at?: string; cron?: string };
  if (s.kind === "minutes") return Number(s.every) === 1 ? "Every minute" : `Every ${s.every} minutes`;
  if (s.kind === "hours") return Number(s.every) === 1 ? "Every hour" : `Every ${s.every} hours`;
  if (s.kind === "daily" && s.at) return `Daily ${s.at}`;
  if (s.kind === "weekdays" && s.at) return `Weekdays ${s.at}`;
  if (s.kind === "cron" && s.cron) return `Cron ${s.cron}`;
  if (s.kind === "days" && s.at) return `Some days ${s.at}`;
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
export function quietLine(q: QuietChecks | undefined, now = Date.now()): string {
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
  checkedAt: number;
}

/** A lock younger than this may be a settings change or a run starting elsewhere: it is not shown unless something is stuck. */
export const LOCK_QUIET_MS = 15_000;

export const lockAt = (locked: unknown): number | undefined => num((locked as { at?: unknown } | null | undefined)?.at);

/**
 * What the recovery banner shows, if anything. Healthy bots show nothing. A held lock shows when this view is not
 * the one running the bot and it has been held for a while (or a saved message is waiting on it). An interrupted
 * send (`pendingSend`) and an interrupted deletion always show.
 */
export function recoveryView(o: { status?: BotStatus; convId?: string; runningHere: boolean; pendingSend: boolean; now?: number }): { lock: boolean; send: boolean; deletion: "none" | "pending" | "started" } {
  const st = o.status && o.status.convId === o.convId ? o.status : undefined;
  const now = o.now ?? Date.now();
  const at = lockAt(st?.locked);
  const lock = !!st?.locked && !o.runningHere && (o.pendingSend || at === undefined || now - at > LOCK_QUIET_MS);
  const deletion = st?.deletion?.deleted ? (st.deletion.started ? "started" : "pending") : "none";
  return { lock, send: o.pendingSend, deletion };
}
