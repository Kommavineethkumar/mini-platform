// A bot's schedules are host schedules the Agent owns (docs/design/company-and-federation.md § 2, "Schedules on the person's
// host"). Mini's host keeps them (the `schedule` capability, its own store), fires `agent.bot.trigger.v1` at each due window as
// the Agent with no window open, writes each window down before it runs, makes up what was missed while Mini was closed or
// background work was paused as the trigger's policy says, and survives restarts. The Agent only says which there are:
// `syncBotSchedules` reconciles every bot's schedule triggers with the host's entries, and is safe to run any number of times
// (an unchanged entry is not written, one whose bot or trigger is gone is removed). Nothing of it reaches the portal.
import { hostScheduleOf } from "./bot-engine";
import type { BotTrigger, ChatSchedule, Conversation } from "./types";

export const TRIGGER_ACTION = "agent.bot.trigger.v1";
/** Every host entry of a bot schedule has an id with this prefix (the Agent's other schedules, if any, are left alone). */
export const BOT_SCHEDULE_PREFIX = "bt.";
export const DEFAULT_MISSED_CAP = 10;

/** FNV-1a over UTF-16 units with a seed: stable across runtimes, no crypto needed. */
function fnv(s: string, seed: number): string {
  let h = seed >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

/**
 * The host entry's id for one bot's trigger: the same for the same (bot, trigger) on every device and run, short enough for the
 * host (64 characters), and different for two bots that use the same trigger id (a pack's `daily-scan`).
 */
export const botScheduleId = (botId: string, triggerId: string): string => {
  const k = `${botId}\n${triggerId}`;
  return `${BOT_SCHEDULE_PREFIX}${fnv(k, 0x811c9dc5)}${fnv(k, 0x2166136a)}`;
};

/** Minutes a time zone is ahead of UTC at `at`. `fallback` when the zone cannot be read. */
export function zoneOffsetMinutes(timeZone: string, at = Date.now(), fallback = -new Date(at).getTimezoneOffset()): number {
  try {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" }).formatToParts(at);
    const n = (t: string) => Number(parts.find((x) => x.type === t)?.value);
    const local = Date.UTC(n("year"), n("month") - 1, n("day"), n("hour"), n("minute"), n("second"));
    const off = Math.round((local - Math.floor(at / 1000) * 1000) / 60000);
    return Number.isFinite(off) ? off : fallback;
  } catch {
    return fallback;
  }
}

/**
 * What the last registration went by, so a change of the clocks is seen with no window open: whether the device's offset is this
 * computer's own (else the person's view is somewhere else, and only a view can say), and the offset each named zone had.
 */
export const BOT_CLOCKS_KEY = "bot-clocks";
export interface BotClocks { here: boolean; zones: Record<string, number>; /** An entry still has to be moved (`SyncResult.later`). */ later?: true }

export function botClocksOf(raw: unknown): BotClocks | undefined {
  const c = raw as Partial<BotClocks> | null | undefined;
  return c && typeof c === "object" && typeof c.here === "boolean" && c.zones && typeof c.zones === "object" ? { here: c.here, zones: c.zones, ...(c.later ? { later: true } : {}) } : undefined;
}

export function zonesOf(bots: readonly Conversation[], now = Date.now()): Record<string, number> {
  const zones = bots.flatMap((b) => (b.botTriggers ?? []).flatMap((t) => (t.kind === "schedule" && t.timeZone ? [t.timeZone] : [])));
  return Object.fromEntries([...new Set(zones)].sort().map((z) => [z, zoneOffsetMinutes(z, now)]));
}

/**
 * A `/schedule` typed in a bot's chat (`every 30m`, `every 2h`, `every 1d`, or five cron fields) as one of the bot's schedule
 * triggers, under the same id, so the host fires it like any other (an interval as minutes, which the host keeps exactly).
 */
export function scheduleTriggerOf(s: Pick<ChatSchedule, "id" | "expression" | "prompt" | "enabled" | "timeZone">): BotTrigger {
  const every = /^every\s+(\d+)\s*([mhd])$/i.exec(s.expression.trim());
  const minutes = every ? Number(every[1]) * ({ m: 1, h: 60, d: 1440 }[every[2].toLowerCase() as "m" | "h" | "d"]) : undefined;
  const hint = minutes !== undefined ? `every ${minutes} minute${minutes === 1 ? "" : "s"}` : s.expression.trim();
  return { id: s.id, kind: "schedule", label: `/schedule ${s.expression.trim()}`.slice(0, 120), enabled: s.enabled, scheduleHint: hint, prompt: s.prompt, ...(s.timeZone ? { timeZone: s.timeZone } : {}) };
}

/** What the host does with firings missed while Mini was closed or background work was paused (default: the newest, once). */
export function missedOf(t: Pick<BotTrigger, "missedPolicy" | "missedCap">): { missed: "skip" | "once" | "each"; missedCap?: number } {
  switch (t.missedPolicy) {
    case "skip":
      return { missed: "skip" };
    case "each":
      return { missed: "each", missedCap: Math.max(1, Math.min(100, Math.floor(t.missedCap ?? DEFAULT_MISSED_CAP))) };
    default:
      return { missed: "once" };
  }
}

/** One host entry as the Agent wants it (the `schedule` capability's `set` arguments). */
export interface HostScheduleArgs {
  id: string;
  action: typeof TRIGGER_ACTION;
  input: { conversationId: string; triggerId: string };
  label: string;
  enabled: boolean;
  tzOffsetMinutes: number;
  missed: "skip" | "once" | "each";
  missedCap?: number;
  every?: number;
  cron?: string;
}

/**
 * The host entries every bot's schedule triggers ask for. A trigger whose words are not a schedule the host can keep is left
 * out (Bot Studio shows it has no next run). Times are read in the trigger's zone, else the device's offset.
 */
export function desiredSchedules(bots: readonly Conversation[], deviceOffset: number, now = Date.now()): HostScheduleArgs[] {
  const out: HostScheduleArgs[] = [];
  for (const bot of bots) {
    if (!bot.bot) continue;
    for (const t of bot.botTriggers ?? []) {
      if (t.kind !== "schedule") continue;
      const when = hostScheduleOf(t.scheduleHint ?? t.label);
      if (!when) continue;
      out.push({
        id: botScheduleId(bot.id, t.id),
        action: TRIGGER_ACTION,
        input: { conversationId: bot.id, triggerId: t.id },
        label: `${bot.title} · ${t.label}`.slice(0, 120),
        enabled: t.enabled && !bot.archived,
        tzOffsetMinutes: Math.max(-840, Math.min(840, t.timeZone ? zoneOffsetMinutes(t.timeZone, now, deviceOffset) : deviceOffset)),
        ...missedOf(t),
        ...when,
      });
    }
  }
  return out;
}

/** A host entry as `schedule/list` gives it (the parts compared here). */
export interface HostEntry {
  id: string;
  action?: string;
  input?: { conversationId?: string; triggerId?: string };
  label?: string;
  enabled?: boolean;
  tzOffsetMinutes?: number;
  missed?: string;
  missedCap?: number;
  spec?: { kind?: string; minutes?: number; expr?: string };
  nextAt?: number | null;
  queued?: number[];
  lastAt?: number | null;
  lastStatus?: string | null;
}

const normalCron = (expr: string) => expr.trim().split(/\s+/).join(" ");

/** Whether the host's entry already says what `want` says (so nothing is written). */
export function sameSchedule(have: HostEntry, want: HostScheduleArgs): boolean {
  const spec = want.every !== undefined ? have.spec?.kind === "every" && have.spec.minutes === want.every : have.spec?.kind === "cron" && normalCron(have.spec.expr ?? "") === normalCron(want.cron ?? "");
  return spec
    && have.action === want.action
    && have.input?.conversationId === want.input.conversationId
    && have.input?.triggerId === want.input.triggerId
    && (have.label ?? "") === want.label
    && !!have.enabled === want.enabled
    && (have.tzOffsetMinutes ?? 0) === want.tzOffsetMinutes
    && have.missed === want.missed
    && (want.missed !== "each" || have.missedCap === want.missedCap);
}

export type ScheduleCap = (op: "list" | "set" | "remove", args: Record<string, unknown>) => Promise<unknown>;

export interface SyncResult { set: string[]; removed: string[]; kept: number; entries: HostEntry[]; failed: { id: string; error: string }[]; /** An entry is moved to the new clock after its next run. */ later?: true }

/**
 * The clocks went forward and the entry's next run, at the old clock, is still ahead, while the same time by the new clock is
 * already past (or was skipped): moved now, that day would have no run. It stays as it is until it has run, up to an hour late.
 */
function runsBeforeMove(have: HostEntry, want: HostScheduleArgs, now: number): boolean {
  const ahead = (want.tzOffsetMinutes - (have.tzOffsetMinutes ?? 0)) * 60_000;
  return ahead > 0 && ahead <= 7_200_000 && want.enabled && /^\d+ \d+ /.test(want.cron ?? "") && typeof have.nextAt === "number"
    && have.nextAt > now && have.nextAt - ahead <= now && sameSchedule({ ...have, tzOffsetMinutes: want.tzOffsetMinutes }, want);
}

/**
 * Make the host's bot schedules match the bots' triggers: set what is new or changed, remove what no bot asks for any more,
 * leave the rest untouched (the host keeps an unchanged entry's next run and what it has queued either way). Idempotent: a
 * second run with nothing changed writes nothing. The host's entries are listed before the bots are read (`bots` may be a
 * function, called after the list): an entry another reconcile set for a bot made meanwhile is not in the list, so it is
 * never taken for one no bot asks for. `unread` (asked after the bots were read): bots that are here but could not be read just
 * now, whose entries are left as they are.
 */
export async function syncBotSchedules(cap: ScheduleCap, bots: readonly Conversation[] | (() => Promise<readonly Conversation[]>), deviceOffset: number, now = Date.now(), o: { extra?: (bots: readonly Conversation[]) => Promise<HostScheduleArgs[]>; unread?: () => ReadonlySet<string> } = {}): Promise<SyncResult> {
  const listed = (await cap("list", {})) as { schedules?: HostEntry[] } | undefined;
  const have = new Map((listed?.schedules ?? []).filter((e) => typeof e?.id === "string" && e.id.startsWith(BOT_SCHEDULE_PREFIX)).map((e) => [e.id, e]));
  const list = typeof bots === "function" ? await bots() : bots;
  // `extra`: entries kept beside the bots' triggers (Labs: the wake-ups a bot set itself, core/bot-wakes.ts)
  const want = [...desiredSchedules(list, deviceOffset, now), ...(o.extra ? await o.extra(list) : [])];
  const out: SyncResult = { set: [], removed: [], kept: 0, entries: [], failed: [] };
  const fail = (id: string, e: unknown) => out.failed.push({ id, error: (e instanceof Error ? e.message : String(e)).slice(0, 300) });
  // what no bot asks for goes first, so it makes room (the host keeps at most 50 per app and workspace)
  const wanted = new Set(want.map((w) => w.id)), unread = o.unread?.();
  for (const [id, entry] of [...have].filter(([id]) => !wanted.has(id))) {
    if (unread?.has(entry.input?.conversationId ?? "")) {
      out.entries.push(entry);
      continue;
    }
    try {
      await cap("remove", { id });
      out.removed.push(id);
    } catch (e) { fail(id, e); }
    have.delete(id);
  }
  // one the host refuses (too many, a schedule it cannot keep) does not stop the others
  for (const w of want) {
    const cur = have.get(w.id);
    const later = !!cur && runsBeforeMove(cur, w, now);
    if (later) out.later = true;
    if (cur && (later || sameSchedule(cur, w))) {
      out.kept++;
      out.entries.push(cur);
      continue;
    }
    try {
      const r = (await cap("set", { ...w })) as { schedule?: HostEntry } | undefined;
      out.set.push(w.id);
      if (r?.schedule) out.entries.push(r.schedule);
    } catch (e) { fail(w.id, e); }
  }
  return out;
}
