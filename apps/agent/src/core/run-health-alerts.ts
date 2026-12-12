// Run health failure alerts. The planners are pure (what is new, what is throttled, which declared alert to fire: no storage, no clock,
// no host); the observer at the end reads and writes through the injected `AlertDeps`. The numbers are `THRESHOLDS.alert*`; the spec's throttle (section 5) is one per issue per 6 h,
// one per bot per hour, at most 3-5 an hour per device (4 here); "per issue" is kept per bot and kind.
import { THRESHOLDS } from "./run-health";
import { hasOpenCircuitIssue } from "./run-health-issues";
import { ALERT_DEVICE_KEY, alertBotKey, dropKey, isNewerValue } from "./run-health-records";
import { HEALTH_ALERT_EVENT } from "./run-health-sweep";
import { readHealthChecked, recordCircuitClosed, recordCircuitOpened } from "./run-health-store";
import { updateKvAtomic } from "./store";
import type { ConversationSummary, DeadLetterEntry, KvStore, Run } from "./types";

/** The only things an alert is for (spec: deterministic triggers; never a judged hit, never a foreground chat). Most urgent first. */
export type AlertKind = "circuit_opened" | "dead_letter" | "run_failed";
export const ALERT_KINDS: readonly AlertKind[] = ["circuit_opened", "dead_letter", "run_failed"];

export interface AlertCandidate { kind: AlertKind; botId: string }
/** Per bot (`rh:alert:<botId>`): what was last seen, and when each kind was last sent. Ids and times only. */
export interface BotAlertState { v: 1; circuitAt?: number; deadLetters: string[]; runs: string[]; sent: Partial<Record<AlertKind, number>>; lastSentAt?: number }
/** Per device (`rh:alert-device`): times alerts were sent in the last hour, and how many were held back since the last one went out. */
export interface DeviceAlertState { v: 1; sent: number[]; suppressed: number }
export interface BotSeen { circuitAt?: number; deadLetterIds: readonly string[]; failedRunId?: string }

export { ALERT_DEVICE_KEY, alertBotKey } from "./run-health-records";

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");

/** A valid v1 record, or `undefined` (garbage, or a newer version, which the caller can tell apart with `isNewerValue` and leaves alone). */
export function botAlertStateOf(v: unknown): BotAlertState | undefined {
  const s = v as Partial<BotAlertState> | null | undefined;
  if (!s || typeof s !== "object" || s.v !== 1 || !strings(s.deadLetters) || !strings(s.runs) || typeof s.sent !== "object" || s.sent === null) return undefined;
  if ((s.circuitAt !== undefined && !finite(s.circuitAt)) || (s.lastSentAt !== undefined && !finite(s.lastSentAt))) return undefined;
  return s as BotAlertState;
}
export function deviceAlertStateOf(v: unknown): DeviceAlertState | undefined {
  const s = v as Partial<DeviceAlertState> | null | undefined;
  return s && typeof s === "object" && s.v === 1 && Array.isArray(s.sent) && s.sent.every(finite) && finite(s.suppressed) ? (s as DeviceAlertState) : undefined;
}

/** The `triggerSource` values the worker sets when nobody asked for the run. Anything else is a person's (none, `replay:`, `deadletter:`) or unknown, and unknown stays quiet. */
const UNATTENDED_PREFIXES = ["trigger:", "event:", "mail:", "task:", "handoff:", "queued:"] as const;
const UNATTENDED_KINDS: ReadonlySet<string> = new Set(["schedule", "event", "webhook", "heartbeat", "mention", "trigger"]);

/** A bot run that failed with nobody asking for it, and was not a person's replay or retry. */
export function isUnattendedFailure(run: Pick<Run, "status" | "triggerSource" | "dryRun" | "ephemeral" | "parentRunId">): boolean {
  const s = run.triggerSource;
  return run.status === "error" && !run.dryRun && !run.ephemeral && run.parentRunId === undefined && typeof s === "string"
    && (UNATTENDED_KINDS.has(s) || UNATTENDED_PREFIXES.some((p) => s.startsWith(p) && s.length > p.length));
}

/** A dead letter that needs a person: a failed run kept for a retry, or a retry that ended without proof (nothing retries that by itself). A "Held" entry (`attempts: 0`) is not a failure. */
export function needsAPerson(d: Pick<DeadLetterEntry, "status" | "attempts" | "outcomeUnknown">): boolean {
  return (d.status === "pending" && d.attempts >= 1) || (d.status === "retrying" && d.outcomeUnknown !== undefined);
}

export function planBotAlert(
  state: BotAlertState | undefined, bot: { id: string; title: string }, seen: BotSeen, now: number,
): { next: BotAlertState; candidate?: AlertCandidate } {
  // A bot seen for the first time is a baseline: what is already open is not news. A failed run is always news.
  const first = state === undefined;
  const base: BotAlertState = state ?? { v: 1, deadLetters: [], runs: [], sent: {} };
  const next: BotAlertState = { ...base, deadLetters: [...base.deadLetters], runs: [...base.runs], sent: { ...base.sent } };
  const fresh = new Set<AlertKind>();
  if (seen.circuitAt !== undefined && seen.circuitAt !== base.circuitAt) {
    if (!first) fresh.add("circuit_opened");
    next.circuitAt = seen.circuitAt;
  }
  const newIds = seen.deadLetterIds.filter((id) => !base.deadLetters.includes(id));
  if (newIds.length > 0) {
    if (!first) fresh.add("dead_letter");
    next.deadLetters = [...base.deadLetters, ...newIds].slice(-THRESHOLDS.alertDeadLettersKept);
  }
  if (seen.failedRunId !== undefined && !base.runs.includes(seen.failedRunId)) {
    fresh.add("run_failed");
    next.runs = [...base.runs, seen.failedRunId].slice(-THRESHOLDS.alertRunsKept);
  }
  const kind = ALERT_KINDS.find((k) => fresh.has(k));
  if (kind === undefined) return { next };
  const sentKind = next.sent[kind];
  // The per-bot hour never hides a circuit opening: it is the most urgent kind, and a less urgent alert 30 minutes earlier (a failed run on the way to it) must not
  // swallow it. A second circuit alert is still held by its own 6 h limit.
  const botHourHolds = kind !== "circuit_opened" && next.lastSentAt !== undefined && now - next.lastSentAt < THRESHOLDS.alertBotMs;
  const throttled = (sentKind !== undefined && now - sentKind < THRESHOLDS.alertIssueMs) || botHourHolds;
  // A suppressed alert is still recorded as seen above: it is not queued for later.
  if (throttled) return { next };
  next.sent[kind] = now;
  next.lastSentAt = now;
  return { next, candidate: { kind, botId: bot.id } };
}

export function planDevice(state: DeviceAlertState | undefined, n: number, now: number): { next: DeviceAlertState; allowed: boolean; count: number } {
  const sent = (state?.sent ?? []).filter((t) => now - t < THRESHOLDS.alertDeviceMs);
  const held = state?.suppressed ?? 0;
  if (sent.length >= THRESHOLDS.alertDeviceMax) return { next: { v: 1, sent, suppressed: held + n }, allowed: false, count: 0 };
  return { next: { v: 1, sent: [...sent, now], suppressed: 0 }, allowed: true, count: n + held };
}

// ---------------------------------------------------------------- the observer: reads, writes with compare-and-swap, never throws

export interface AlertDeps {
  kv: KvStore;
  now: () => number;
  /** The person's two switches, read fresh at each look. */
  enabled: () => Promise<{ health: boolean; alerts: boolean }>;
  /** Fires the declared top-bar activity of `key` through the host's engine, which applies do-not-disturb, mute and limits (the in-app island is not gated by do-not-disturb; the declared activity is). Resolves `true` when the host started it, `false` when it skipped it because the same alert is still on its way. Rejects when it could not. */
  fire: (key: AlertKey) => Promise<boolean>;
  /** The bot's dead letters that may need a person (pending and retrying ones). Rejects when the store cannot be read. */
  pendingDeadLetters: (botId: string) => Promise<ReadonlyArray<Pick<DeadLetterEntry, "id" | "attempts" | "status" | "outcomeUnknown">>>;
  /** Whether the bot still exists (not deleted, not being deleted). A rejection means "do not know" and keeps the record. Absent: nothing is re-checked. */
  botExists?: (id: string) => Promise<boolean>;
}
export interface Observed {
  bot: Pick<ConversationSummary, "id" | "title" | "botHealth">;
  /** The run that just ended, when the look follows one. */
  run?: Pick<Run, "id" | "status" | "triggerSource" | "dryRun" | "ephemeral" | "parentRunId">;
}
/** One read of the dead letters shared by every bot of one look: grouped by bot, pending and retrying only. A rejection is not remembered. */
export function pendingDeadLettersOf(read: () => Promise<readonly DeadLetterEntry[]>): AlertDeps["pendingDeadLetters"] {
  let once: Promise<Map<string, DeadLetterEntry[]>> | undefined;
  const group = async () => {
    const by = new Map<string, DeadLetterEntry[]>();
    for (const d of await read()) {
      if (d.status !== "pending" && d.status !== "retrying") continue;
      by.set(d.conversationId, [...(by.get(d.conversationId) ?? []), d]);
    }
    return by;
  };
  return async (botId) => {
    once ??= group().catch((e) => { once = undefined; throw e; });
    return (await once).get(botId) ?? [];
  };
}
/** "sent": handed to the host, which may still skip it (do-not-disturb, focus, a muted app); the app cannot see that. */
export type AlertOutcome = "off" | "none" | "sent" | "suppressed";

/** What one look at a bot decided: its notice, if any, and whether it wrote the bot's alert record. */
interface Collected { candidate: AlertCandidate | undefined; wrote: boolean }

async function collect(kv: KvStore, o: Observed, seen: BotSeen, now: number): Promise<Collected> {
  let found: AlertCandidate | undefined;
  let wrote = false;
  try {
    await updateKvAtomic<BotAlertState>(kv, alertBotKey(o.bot.id), (cur) => {
      found = undefined; // a swap that is lost runs this again: nothing an earlier attempt decided may survive
      wrote = false;
      if (isNewerValue(cur)) return undefined;
      const before = botAlertStateOf(cur);
      const plan = planBotAlert(before, { id: o.bot.id, title: o.bot.title }, seen, now);
      found = plan.candidate;
      if (before !== undefined && JSON.stringify(plan.next) === JSON.stringify(before)) return undefined;
      wrote = true;
      return plan.next;
    });
  } catch { return { candidate: undefined, wrote: false }; } // storage that cannot swap sends nothing
  return { candidate: found, wrote };
}

/** The look wrote this bot's alert record; when the bot is being or has been deleted that record is an orphan: drop it and tell nobody. */
async function goneAfterWrite(deps: AlertDeps, id: string): Promise<boolean> {
  if (!deps.botExists) return false;
  let exists: boolean;
  try { exists = await deps.botExists(id); } catch { return false; } // "do not know" keeps the record
  if (exists) return false;
  try { await dropKey(deps.kv, alertBotKey(id)); } catch { /* the host's 30-day retention takes it */ }
  return true;
}

async function deliver(kv: KvStore, deps: Pick<AlertDeps, "fire">, candidates: AlertCandidate[], now: number): Promise<AlertOutcome> {
  if (candidates.length === 0) return "none";
  let plan: ReturnType<typeof planDevice> | undefined;
  try {
    await updateKvAtomic<DeviceAlertState>(kv, ALERT_DEVICE_KEY, (cur) => {
      plan = undefined;
      if (isNewerValue(cur)) return undefined;
      plan = planDevice(deviceAlertStateOf(cur), candidates.length, now);
      return plan.next;
    });
  } catch { return "none"; }
  if (!plan) return "none";
  if (!plan.allowed) return "suppressed";
  const extra = plan.count - candidates.length;
  // the same key says the same thing, and the host drops a second firing inside the trigger's minimum interval: a skipped one is not retried
  try { return (await deps.fire(alertKeyOf(candidates, extra))) ? "sent" : "suppressed"; } catch { return "sent"; } // a rejected schedule call is lost quietly and counts as sent against the device throttle: nothing is retried or queued (spec call 23)
}

async function forgetBots(kv: KvStore, items: readonly Observed[]): Promise<void> {
  // The device's notice record goes with the switch too, so turning it back on starts from nothing; it is dropped even when there are no bots to look at.
  const keys = [...items.map((o) => alertBotKey(o.bot.id)), ALERT_DEVICE_KEY];
  for (const key of keys) {
    try { if ((await kv.get<unknown>(key)) != null) await dropKey(kv, key); } catch { /* one key that cannot be removed does not stop the others */ }
  }
}

/** Looks at bots (after a run, or in the sweep). Records each open circuit as an Issue and closes the Issue of a circuit that closed (run health on), and, only with failure alerts on, sends at most one coalesced notice. A locked store does nothing. Never throws. */
export async function observeBots(deps: AlertDeps, items: readonly Observed[]): Promise<AlertOutcome> {
  try {
    const on = await deps.enabled();
    // While a switch is off a bot's alert state is dropped, so turning it on again is a first look (a silent baseline): what happened while it was off is not news.
    // A bot with no state (every default install) costs a read and no write.
    if (!on.health || !on.alerts) await forgetBots(deps.kv, items);
    if (!on.health) return "off";
    // A locked or unreadable store computes nothing and sends nothing: nothing below runs unless the records can be read.
    const health = await readHealthChecked(deps.kv);
    if (!health) return "none";
    const now = deps.now();
    const candidates: AlertCandidate[] = [];
    // Every dead-letter read comes before any write: a read that fails is a store that cannot be trusted and ends the look with nothing recorded for any bot,
    // so what an earlier bot would have sent is still news at the next look (a write for bot 1 followed by a lost notice would silence it for good).
    const pendings: Awaited<ReturnType<AlertDeps["pendingDeadLetters"]>>[] = [];
    for (const o of items) pendings.push(on.alerts ? await deps.pendingDeadLetters(o.bot.id) : []);
    for (const [i, o] of items.entries()) {
      const h = o.bot.botHealth;
      const circuitAt = h?.circuitOpen === true && typeof h.circuitOpenedAt === "number" && Number.isFinite(h.circuitOpenedAt) ? h.circuitOpenedAt : undefined;
      const pending = pendings[i] ?? [];
      if (circuitAt !== undefined) await recordCircuitOpened(deps.kv, o.bot.id, circuitAt, deps.now);
      else if (hasOpenCircuitIssue(health.book, o.bot.id, now)) await recordCircuitClosed(deps.kv, o.bot.id, deps.now);
      if (!on.alerts) continue;
      const seen: BotSeen = {
        ...(circuitAt !== undefined ? { circuitAt } : {}),
        deadLetterIds: pending.filter(needsAPerson).map((d) => d.id),
        ...(o.run && isUnattendedFailure(o.run) ? { failedRunId: o.run.id } : {}),
      };
      const c = await collect(deps.kv, o, seen, now);
      if (c.wrote && (await goneAfterWrite(deps, o.bot.id))) continue;
      if (c.candidate) candidates.push(c.candidate);
    }
    return on.alerts ? await deliver(deps.kv, deps, candidates, now) : "off";
  } catch { return "none"; }
}
export const observeBot = (deps: AlertDeps, bot: Observed["bot"], run?: Observed["run"]): Promise<AlertOutcome> => observeBots(deps, [{ bot, ...(run ? { run } : {}) }]);

export type AlertKey = AlertKind | "several";
export interface AlertActivity { id: string; entry: string; title: string; subtitle: string; compact: string; body: string }

/** One declared top-bar activity per key. The manifest declares the same texts; no bot name, no count: a schedule event carries only { id, status, at }. */
export const ALERT_ACTIVITIES: Readonly<Record<AlertKey, AlertActivity>> = {
  circuit_opened: { id: "bot-circuit-opened", entry: "rh.alert.circuit_opened", title: "A bot stopped after repeated failures", subtitle: "Open Agent to see which one", compact: "A bot stopped", body: "A bot stopped itself after failing several times in a row. Its page says why." },
  dead_letter: { id: "bot-dead-letter", entry: "rh.alert.dead_letter", title: "A bot has a failed run waiting", subtitle: "Open Agent to see which one", compact: "A run is waiting", body: "A failed run is waiting for a person to retry it or drop it." },
  run_failed: { id: "bot-run-failed", entry: "rh.alert.run_failed", title: "A bot run failed", subtitle: "Open Agent to see which one", compact: "A run failed", body: "A bot ran on its own and did not finish. Its history says why." },
  several: { id: "bots-several", entry: "rh.alert.several", title: "Several things need a look", subtitle: "Open Agent to see them", compact: "Needs a look", body: "More than one bot needs a look. Open Agent to see them." },
};

/** The one key for what is being said: the candidate's own kind when it is the only thing, else "several". */
export function alertKeyOf(candidates: readonly AlertCandidate[], extra = 0): AlertKey {
  const only = candidates.length === 1 && extra === 0 ? candidates[0] : undefined;
  return only?.kind ?? "several";
}

/** The host `schedule` `set` arguments of a key's inert entry: disabled, so it never fires on its own; `run` fires it once and the worker then removes it. */
export function alertScheduleEntry(key: AlertKey): { id: string; action: "agent.bot.trigger.v1"; input: { event: typeof HEALTH_ALERT_EVENT }; label: string; enabled: false; every: 10080 } {
  const a = ALERT_ACTIVITIES[key];
  return { id: a.entry, action: "agent.bot.trigger.v1", input: { event: HEALTH_ALERT_EVENT }, label: a.compact, enabled: false, every: 10080 };
}
