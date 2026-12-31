// Widgets (CONTRACT § 3.7): "Agent runs" (what is going, for how long, and the latest that ended, with Pause and a box to ask),
// "Needs you" (what a run asks, and the way straight to it; nothing is allowed or answered from here) and "Bots" (which need a
// look). Pure: the worker reads the stores and hands the data here.
import { BOT_HUES, BOT_IDENTITY_LIMITS, type WidgetAction, type WidgetAdd, type WidgetAvatar } from "@mini/types";
import type { BotRuntimeState } from "./bot-engine";
import { botStateLine, failedRunsWait, failuresInARow } from "./bot-standing-words";
import { failureLine } from "./run-failure";
import { numbersMasked } from "./stain-number";
import type { Run, RunStatus, RunSummary, Step } from "./types";

export const APP_ID = "dev.mini.agent";
type Tint = "accent" | "agent" | "ok" | "warn" | "danger";
type Open = { app: string; view: string; params?: unknown };
export interface AgentWidget {
  kind: "list" | "empty"; title: string; updatedAt: number;
  /** The count a card leads with, and what it counts (at most 15 characters). */
  value?: number; subtitle?: string;
  items?: { id: string; title: string; subtitle?: string; badge?: string; tint?: Tint; time?: number; icon: string; avatar?: WidgetAvatar; action?: WidgetAction; open: Open }[];
  footer?: { text: string; open: Open };
  empty?: { text: string };
  actions?: WidgetAction[];
  add?: WidgetAdd;
  glance?: { text: string; icon: string; tint?: Tint };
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
 * What a row sends of a bot's look (`BotRuntimeState.look`, the one the bots list sends too): the seed, and a hue, a
 * glyph and an icon only when it has them. Never the picture. Nothing when there is no usable seed, so no row has a face without one.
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
    ...(look?.icon ? { icon: look.icon } : {}),
  };
}

const withAvatar = (a: WidgetAvatar | undefined) => (a ? { avatar: a } : {});
const clampInt = (v: unknown, def: number, min: number, max: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.floor(v))) : def);
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

/** One line of plain words: spaces joined, a card number masked as the chat masks it, cut to `max`. */
const line = (raw: unknown, max: number): string => {
  const t = numbersMasked(String(raw ?? "").replace(/\s+/g, " ").trim());
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
};
/** "under a minute", "4 min", "2 h 5 min", "3 days". */
export function howLong(ms: number): string {
  const min = Math.floor(Math.max(0, ms) / 60_000);
  if (min < 1) return "under a minute";
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 48) return min % 60 ? `${h} h ${min % 60} min` : `${h} h`;
  return `${Math.floor(h / 24)} days`;
}
const chatOf = (conversationId: string): Open => ({ app: APP_ID, view: "main", params: { conversationId } });

/** What is known of a run that is going, beside its line in the list: the run itself and the pause or resume it has not reached yet. */
export interface LiveRun { run?: Pick<Run, "steps" | "plan" | "todo" | "paused">; asked?: string }
export const LIVE_READS = 6;
export const ASK_BOX: WidgetAdd = { id: "agent.ask.v1", label: "Ask the agent", field: "prompt", placeholder: "Ask the agent", done: "The answer is in its chat" };

/** What a run is doing, in words: where it is in its plan or list, else the step it is on. */
export function doingNow(r: LiveRun["run"]): string {
  const live = r?.plan && ["approved", "executing"].includes(r.plan.status) && r.plan.steps?.length ? r.plan.steps : r?.todo;
  const at = live?.findIndex((x) => x.status === "in_progress") ?? -1;
  const now = at >= 0 ? live?.[at] : undefined;
  if (live && now) return `Step ${at + 1} of ${live.length}: ${line(now.text, 80)}`;
  const step = [...(r?.steps ?? [])].reverse().find((s) => s.status === "running" && s.kind !== "model");
  return step ? line(step.title, 80) : "Thinking";
}

/** Runs that are going first (the ones that need the person on top), then the latest that ended. */
export function runsWidget(runs: RunSummary[], input: { limit?: number } | undefined, now = Date.now(), avatarOf: AvatarLookup = noAvatars, live: ReadonlyMap<string, LiveRun> = new Map()): AgentWidget {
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
  const going = (r: RunSummary | undefined) => r?.status === "running" || r?.status === "waiting";
  const rank = (r: RunSummary) => (r.status === "waiting" ? 0 : r.status === "running" ? 1 : 2);
  const list = [...runs].sort((a, b) => rank(a) - rank(b) || b.startedAt - a.startedAt);
  if (!list.length) return { kind: "empty", title: "Agent runs", updatedAt: now, empty: { text: "Nothing has run yet. Ask for something and you can follow it here." }, add: ASK_BOX, glance: { text: "Nothing running", icon: "agent" } };
  const running = list.filter((r) => r.status === "running").length, waiting = list.filter((r) => r.status === "waiting").length;
  // Pause holds a run at its next step and nothing is lost; its sub-tasks wait with it. Stopping has no way back, so it stays in the chat.
  const hold = (r: RunSummary): WidgetAction | undefined => {
    if (r.status !== "running" || (r.parentRunId && going(byId.get(r.parentRunId)))) return undefined;
    const known = live.get(r.id), task = { task: r.id };
    const pause: WidgetAction = {
      id: "agent.run.pause.v1", label: "Pause", icon: "pause", input: task, undo: { id: "agent.run.pause.v1", input: { ...task, resume: true } },
      done: r.origin === "worker" ? "Pauses at its next step. After a few minutes paused, it stops" : "Pauses at its next step",
    };
    const resume: WidgetAction = { id: "agent.run.pause.v1", label: "Resume", icon: "play", input: { ...task, resume: true }, done: "Carrying on" };
    return (known?.run?.paused ?? r.paused) || known?.asked === "pause" ? resume : pause;
  };
  const shown = list.slice(0, limit), holds = new Map(shown.flatMap((r) => { const a = hold(r); return a ? [[r.id, a] as const] : []; }));
  // One run going: its button is the widget's own, so the menu bar has it too. Several: each on its row.
  const [only] = holds.size === 1 ? [...holds.values()] : [];
  return {
    kind: "list", title: "Agent runs", updatedAt: now, value: running + waiting, subtitle: "going now",
    items: shown.map((r) => {
      const known = live.get(r.id), took = howLong((r.endedAt ?? now) - r.startedAt), paused = known?.run?.paused ?? r.paused;
      const words = r.status === "waiting" ? "Waiting for you"
        : r.status === "running" ? (paused ? "Paused" : known?.asked === "pause" ? "Pausing at its next step" : doingNow(known?.run))
        : r.status === "error" ? line(r.error && failureLine(r.error), 160) || "It did not say what went wrong" : r.status === "interrupted" ? "Cut off. Open it to carry on" : `Ran for ${took}`;
      const button = only ? undefined : holds.get(r.id);
      return {
        id: r.id, title: r.title || "Untitled run", subtitle: going(r) ? `${took} · ${words}` : words,
        ...(r.status === "running" ? {} : { badge: STATUS[r.status]?.label ?? r.status }), tint: STATUS[r.status]?.tint,
        ...(going(r) ? {} : { time: r.endedAt ?? r.startedAt }), icon: "agent", ...withAvatar(faceOf(r)), ...(button ? { action: button } : {}),
        open: r.parentRunId ? { app: APP_ID, view: "run", params: { runId: r.id } } : chatOf(r.conversationId),
      };
    }),
    ...(only ? { actions: [{ ...only, label: `${only.label} run` }] } : {}),
    add: ASK_BOX,
    footer: { text: "Open the Agent", open: { app: APP_ID, view: "main" } },
    glance: waiting ? { text: `${wgCount(waiting)} ${waiting === 1 ? "needs" : "need"} you`, icon: "hand", tint: "warn" } : running ? { text: `${wgCount(running)} running`, icon: "agent", tint: "agent" } : { text: "Nothing running", icon: "agent" },
  };
}
const wgCount = (n: number): string => (n > 99 ? "99+" : String(n));

/** Said beside an ask that will lapse within the hour, so what runs out first is answered first. */
function lapses(s: Step, now: number): string {
  const left = (s.requestExpiresAt ?? 0) - now;
  return s.requestExpiresAt && left < 3_600_000 ? `Runs out in ${howLong(left)}` : "";
}

/**
 * Everything a waiting run waits for: a question, an action to allow, or something in its chat (a budget to agree to). What runs
 * out first is on top, then the longest wait. A row leads to where the whole request is shown; nothing is decided here.
 */
/** Something a bot brought its person by itself, still open (core/bot-updates.ts). */
export interface BroughtRow { botId: string; bot: string; id: string; title: string; at: number }

export function needsYouWidget(waiting: Run[], input: { limit?: number } | undefined, now = Date.now(), avatarOf: AvatarLookup = noAvatars, brought: readonly BroughtRow[] = []): AgentWidget {
  const limit = clampInt(input?.limit, 5, 1, 20);
  const face = (r: Run) => withAvatar((r.rootConversationId && avatarOf(r.rootConversationId)) || avatarOf(r.conversationId));
  const rows = waiting.filter((r) => r.status === "waiting").flatMap((r) => {
    const name = r.title || "Agent run";
    const steps = r.steps.filter((s) => s.status === "waiting");
    const live = steps.filter((s) => (s.request || s.ask) && (!s.requestExpiresAt || s.requestExpiresAt > now));
    // Waiting, but for nothing a step names: its chat says what (a budget, a choice of plan).
    if (!steps.length) return [{ until: Infinity, at: r.startedAt, item: { id: r.id, title: line(name, 140), subtitle: "Waits for you in its chat", badge: "Open", tint: "warn" as const, icon: "hand", ...face(r), open: chatOf(r.conversationId) } }];
    return live.map((s) => ({
      until: s.requestExpiresAt ?? Infinity, at: s.startedAt,
      item: {
        id: s.request ?? s.id, title: line(s.ask?.prompt || s.title, 140), subtitle: [lapses(s, now), line(name, 60)].filter(Boolean).join(" · "), badge: s.ask ? "Answer" : "Decide",
        // No time beside the badge: a small card needs that room for the question.
        tint: "warn" as const, icon: "hand", ...face(r),
        open: s.request ? { app: "core", view: "requests", params: { id: s.request } } : chatOf(r.conversationId),
      },
    }));
  }).sort((a, b) => (a.until === b.until ? a.at - b.at : a.until - b.until));
  // what a bot found comes after what stands still without an answer, newest first; it opens where it can be read whole
  rows.push(...[...brought].sort((a, b) => b.at - a.at).map((u) => ({
    until: Infinity, at: u.at,
    item: { id: u.id, title: line(u.title, 140), subtitle: line(`${u.bot} found this`, 80), badge: "Read", tint: "warn" as const, icon: "agent", ...withAvatar(avatarOf(u.botId)), open: chatOf(u.botId) },
  })));
  if (!rows.length) return { kind: "empty", title: "Needs you", updatedAt: now, empty: { text: "Nothing is waiting for you." }, glance: { text: "Nothing waiting", icon: "check" } };
  return {
    kind: "list", title: "Needs you", updatedAt: now, value: rows.length, subtitle: "waiting",
    items: rows.slice(0, limit).map((x) => x.item),
    footer: { text: "Open Requests", open: { app: "core", view: "requests" } },
    glance: { text: `${wgCount(rows.length)} waiting for you`, icon: "hand", tint: "warn" },
  };
}

/** What the Bots widget needs of a bot (see `BotRuntimeState` in `bot-engine.ts`). */
export type FleetBot = Pick<BotRuntimeState, "id" | "title" | "role" | "mode" | "enabled" | "paused" | "circuitState" | "consecutiveFailures" | "deadLetterCount" | "triggerCount" | "lastStatus" | "updatedAt"> & Partial<Pick<BotRuntimeState, "look">>;

/**
 * Where a bot stands, most urgent first: 0 stopped after failures, 1 a failed run waits or it is failing, 2 it waits for an
 * answer, 3 at work, 4 ready, 5 paused, 6 archived.
 */
function botRank(b: FleetBot): number {
  if (b.circuitState === "open") return 0;
  if (b.circuitState === "half_open" || b.deadLetterCount > 0) return 1;
  if (!b.enabled) return 6;
  if (b.lastStatus === "waiting") return 2;
  if (b.lastStatus === "running") return 3;
  return b.paused ? 5 : 4;
}
const needsAttention = (b: FleetBot) => botRank(b) <= 2;

/** One short word for its state, and what that means (or what the bot does, when it is well). */
function botWords(b: FleetBot): { badge: string; tint: Tint; subtitle: string } {
  const role = line(b.role, 60), does = [role, b.triggerCount ? "Runs by itself" : "Runs when you ask"].filter(Boolean).join(" · ");
  if (b.circuitState === "open") return { badge: "Stopped", tint: "danger", subtitle: botStateLine({ why: "circuit" }) };
  if (b.deadLetterCount > 0) return { badge: "Failed", tint: "warn", subtitle: failedRunsWait(b.deadLetterCount) };
  if (b.circuitState === "half_open") return { badge: "Failing", tint: "warn", subtitle: failuresInARow(b.consecutiveFailures) };
  if (!b.enabled) return { badge: "Archived", tint: "accent", subtitle: role };
  if (b.lastStatus === "waiting") return { badge: "Needs you", tint: "warn", subtitle: does };
  if (b.lastStatus === "running") return { badge: "Working", tint: "agent", subtitle: does };
  if (b.paused) return { badge: "Paused", tint: "accent", subtitle: [role, "Its triggers are off"].filter(Boolean).join(" · ") };
  return { badge: "Ready", tint: "ok", subtitle: does };
}

/** The bots, those that need a look first; most recently updated first within each. A click opens the bot. */
export function botsWidget(bots: readonly FleetBot[], input: { limit?: number } | undefined, now = Date.now()): AgentWidget {
  const limit = clampInt(input?.limit, 5, 1, 20);
  const agent = { app: APP_ID, view: "main" };
  if (!bots.length) return { kind: "empty", title: "Bots", updatedAt: now, empty: { text: "No bots yet. A bot does a job for you by itself. Make one in Bots." }, footer: { text: "Open the Agent", open: agent }, glance: { text: "No bots yet", icon: "agent" } };
  const list = [...bots].sort((a, b) => botRank(a) - botRank(b) || b.updatedAt - a.updatedAt);
  const attention = list.filter(needsAttention).length;
  const active = list.filter((b) => b.enabled && !b.paused).length;
  const look = `${wgCount(attention)} ${attention === 1 ? "needs" : "need"} a look`;
  return {
    kind: "list", title: "Bots", updatedAt: now, ...(attention ? { value: attention, subtitle: attention === 1 ? "needs a look" : "need a look" } : { value: active, subtitle: active === 1 ? "bot on" : "bots on" }),
    items: list.slice(0, limit).map((b) => {
      const { subtitle, ...state } = botWords(b);
      return { id: b.id, title: b.title || "Untitled bot", ...(subtitle ? { subtitle } : {}), ...state, icon: "agent", ...withAvatar(avatarOfLook(b.look, b.id)), open: chatOf(b.id) };
    }),
    footer: { text: "Open the Agent", open: agent },
    glance: attention ? { text: look, icon: "agent", tint: list.some((b) => b.circuitState === "open") ? "danger" : "warn" } : { text: `${plural(active, "bot")} on`, icon: "agent" },
  };
}
