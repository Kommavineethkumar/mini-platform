// Dashboard widgets (CONTRACT § 3.7): "Agent runs" (the latest runs), "Needs you" (steps of runs waiting for a decision
// in Requests) and "Bot fleet" (bot health and dead letters). Pure: the worker reads the stores and hands the data here.
import { BOT_HUES, BOT_IDENTITY_LIMITS, type WidgetAvatar } from "@mini/types";
import type { BotRuntimeState } from "./bot-engine";
import { botStateLine, failedRunsWait, failuresInARow } from "./bot-standing-words";
import type { Mode, Run, RunStatus, RunSummary } from "./types";

export const APP_ID = "dev.mini.agent";
type Tint = "accent" | "agent" | "ok" | "warn" | "danger";
type Open = { app: string; view: string; params?: unknown };
export interface AgentWidget {
  kind: "list" | "empty"; title: string; updatedAt: number;
  items?: { id: string; title: string; subtitle?: string; badge?: string; tint?: Tint; time?: number; icon: string; avatar?: WidgetAvatar; open: Open }[];
  footer?: { text: string; open: Open };
  empty?: { text: string };
}

const STATUS: Record<RunStatus, { label: string; tint: Tint }> = {
  running: { label: "Running", tint: "agent" },
  waiting: { label: "Needs you", tint: "warn" },
  interrupted: { label: "Interrupted", tint: "warn" },
  done: { label: "Done", tint: "ok" },
  stopped: { label: "Stopped", tint: "accent" },
  error: { label: "Failed", tint: "danger" },
};
/** The face of the bot a chat is, by chat id; nothing for an ordinary chat or a bot since deleted. */
export type AvatarLookup = (chatId: string) => WidgetAvatar | undefined;
const noAvatars: AvatarLookup = () => undefined;
const GLYPH_MAX = 16;

/**
 * What a row sends of a bot's look (`BotRuntimeState.look`, the one the bots list sends too): the seed, and a hue and a
 * glyph only when it has them. Never the picture. Nothing when there is no usable seed, so no row has a face without one.
 */
export function avatarOfLook(look: BotRuntimeState["look"], fallbackSeed: string): WidgetAvatar | undefined {
  const seed = look?.seed || fallbackSeed;
  if (!seed || seed.length > BOT_IDENTITY_LIMITS.lookSeed) return undefined;
  const hue = look?.hue;
  const glyph = look?.glyph;
  return {
    seed,
    ...(typeof hue === "number" && Number.isInteger(hue) && hue >= 0 && hue < BOT_HUES ? { hue } : {}),
    ...(glyph && Array.from(glyph).length <= GLYPH_MAX ? { glyph } : {}),
  };
}

const withAvatar = (a: WidgetAvatar | undefined) => (a ? { avatar: a } : {});
const clampInt = (v: unknown, def: number, min: number, max: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.floor(v))) : def);
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

/** The latest runs, newest first, with their status. */
export function runsWidget(runs: RunSummary[], input: { limit?: number } | undefined, now = Date.now(), avatarOf: AvatarLookup = noAvatars): AgentWidget {
  const limit = clampInt(input?.limit, 5, 1, 20);
  // A sub-task runs in a chat of its own; it belongs to the bot of the run that started it.
  const byId = new Map(runs.map((r) => [r.id, r]));
  const faceOf = (r: RunSummary): WidgetAvatar | undefined => {
    for (let at: RunSummary | undefined = r, hops = 0; at && hops < 8; at = at.parentRunId ? byId.get(at.parentRunId) : undefined, hops++) {
      const face = avatarOf(at.conversationId);
      if (face) return face;
    }
    return undefined;
  };
  const list = [...runs].sort((a, b) => b.startedAt - a.startedAt);
  if (!list.length) return { kind: "empty", title: "Agent runs", updatedAt: now, empty: { text: "No runs yet. Ask the agent something to start one." } };
  const live = list.filter((r) => r.status === "running" || r.status === "waiting").length;
  return {
    kind: "list", title: "Agent runs", updatedAt: now,
    items: list.slice(0, limit).map((r) => ({
      id: r.id, title: r.title || "Untitled run", subtitle: [plural(r.steps, "step"), r.origin === "worker" ? "headless" : ""].filter(Boolean).join(" · "),
      badge: STATUS[r.status]?.label ?? r.status, tint: STATUS[r.status]?.tint, time: r.endedAt ?? r.startedAt, icon: "agent", ...withAvatar(faceOf(r)),
      open: { app: APP_ID, view: "run", params: { runId: r.id } },
    })),
    footer: { text: live ? `${live} active · ${plural(list.length, "run")}` : plural(list.length, "run"), open: { app: APP_ID, view: "main" } },
  };
}

/** Every step of a waiting run that is waiting for a decision; a click opens that request in Requests. */
export function needsYouWidget(waiting: Run[], input: { limit?: number } | undefined, now = Date.now(), avatarOf: AvatarLookup = noAvatars): AgentWidget {
  const limit = clampInt(input?.limit, 5, 1, 20);
  const asks = waiting
    .filter((r) => r.status === "waiting")
    .flatMap((r) => r.steps.filter((s) => s.status === "waiting" && s.request && (!s.requestExpiresAt || s.requestExpiresAt > now)).map((s) => ({ r, s })))
    .sort((a, b) => b.s.startedAt - a.s.startedAt);
  if (!asks.length) return { kind: "empty", title: "Needs you", updatedAt: now, empty: { text: "Nothing is waiting for you." } };
  return {
    kind: "list", title: "Needs you", updatedAt: now,
    items: asks.slice(0, limit).map(({ r, s }) => ({
      id: s.request ?? s.id, title: s.title, subtitle: r.title || "Agent run", badge: "Decide", tint: "warn" as const, time: s.startedAt, icon: "hand", ...withAvatar((r.rootConversationId && avatarOf(r.rootConversationId)) || avatarOf(r.conversationId)),
      open: { app: "core", view: "requests", params: { id: s.request } },
    })),
    footer: { text: `${plural(asks.length, "request")} waiting`, open: { app: "core", view: "requests" } },
  };
}

/** What the Bot fleet widget needs of a bot (see `BotRuntimeState` in `bot-engine.ts`). */
export type FleetBot = Pick<BotRuntimeState, "id" | "title" | "role" | "mode" | "enabled" | "paused" | "circuitState" | "consecutiveFailures" | "deadLetterCount" | "triggerCount" | "lastStatus" | "updatedAt"> & Partial<Pick<BotRuntimeState, "look">>;

const MODE_LABEL: Record<Mode, string> = { read: "Read only", ask: "Asks first", full: "Full access" };

/**
 * Where a bot stands in the fleet, most urgent first: 0 circuit open, 1 holding dead letters or failing (both need
 * attention), 2 runs by itself, 3 paused or archived.
 */
function fleetRank(b: FleetBot): 0 | 1 | 2 | 3 {
  if (b.circuitState === "open") return 0;
  if (b.circuitState === "half_open" || b.deadLetterCount > 0) return 1;
  return b.enabled && !b.paused ? 2 : 3;
}
const needsAttention = (b: FleetBot) => fleetRank(b) <= 1;

function fleetLook(b: FleetBot): { badge: string; tint: Tint } {
  if (b.circuitState === "open") return { badge: botStateLine({ why: "circuit" }), tint: "danger" };
  if (b.deadLetterCount > 0) return { badge: failedRunsWait(b.deadLetterCount), tint: "warn" };
  if (b.circuitState === "half_open") return { badge: failuresInARow(b.consecutiveFailures), tint: "warn" };
  if (!b.enabled) return { badge: "Archived", tint: "accent" };
  if (b.paused) return { badge: "Paused", tint: "accent" };
  if (b.lastStatus === "running" || b.lastStatus === "waiting") return { badge: STATUS[b.lastStatus].label, tint: "agent" };
  return { badge: "Active", tint: "ok" };
}

/**
 * Bots that need attention first (circuit open, then failing or holding dead letters), then those running by
 * themselves, then paused and archived ones; most recently updated first within each. A click opens the bot.
 */
export function botsWidget(bots: readonly FleetBot[], input: { limit?: number } | undefined, now = Date.now()): AgentWidget {
  const limit = clampInt(input?.limit, 5, 1, 20);
  if (!bots.length) return { kind: "empty", title: "Bot fleet", updatedAt: now, empty: { text: "No bots yet. Open Bot Studio to create one." } };
  const list = [...bots].sort((a, b) => fleetRank(a) - fleetRank(b) || b.updatedAt - a.updatedAt);
  const attention = list.filter(needsAttention).length;
  const active = list.filter((b) => b.enabled && !b.paused).length;
  return {
    kind: "list", title: "Bot fleet", updatedAt: now,
    items: list.slice(0, limit).map((b) => ({
      id: b.id, title: b.title || "Untitled bot",
      subtitle: [b.role.slice(0, 60), MODE_LABEL[b.mode] ?? b.mode, b.triggerCount ? plural(b.triggerCount, "trigger") : ""].filter(Boolean).join(" · "),
      ...fleetLook(b), time: b.updatedAt, icon: "agent", ...withAvatar(avatarOfLook(b.look, b.id)),
      open: { app: APP_ID, view: "main", params: { conversationId: b.id } },
    })),
    footer: { text: attention ? `${active} active · ${attention} need${attention === 1 ? "s" : ""} attention` : `${active} active ${active === 1 ? "bot" : "bots"}`, open: { app: APP_ID, view: "main" } },
  };
}
