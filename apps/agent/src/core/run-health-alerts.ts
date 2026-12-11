// Run health failure alerts, the pure part: what is new, what is throttled, what the text says.
// No storage, no clock, no host. The numbers are `THRESHOLDS.alert*`; the spec's throttle (section 5) is one per issue per 6 h,
// one per bot per hour, at most 3-5 an hour per device (4 here); "per issue" is kept per bot and kind.
import { THRESHOLDS } from "./run-health";
import type { DeadLetterEntry, Run } from "./types";

/** The only things an alert is for (spec: deterministic triggers; never a judged hit, never a foreground chat). Most urgent first. */
export type AlertKind = "circuit_opened" | "dead_letter" | "run_failed";
export const ALERT_KINDS: readonly AlertKind[] = ["circuit_opened", "dead_letter", "run_failed"];

export interface AlertCandidate { kind: AlertKind; botId: string; botTitle: string }
/** Per bot (`rh:alert:<botId>`): what was last seen, and when each kind was last sent. Ids and times only. */
export interface BotAlertState { v: 1; circuitAt?: number; deadLetters: string[]; runs: string[]; sent: Partial<Record<AlertKind, number>>; lastSentAt?: number }
/** Per device (`rh:alert-device`): times alerts were sent in the last hour, and how many were held back since the last one went out. */
export interface DeviceAlertState { v: 1; sent: number[]; suppressed: number }
export interface BotSeen { circuitAt?: number; deadLetterIds: readonly string[]; failedRunId?: string }

export const alertBotKey = (botId: string) => `rh:alert:${botId}`;
export const ALERT_DEVICE_KEY = "rh:alert-device";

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
  const throttled = (sentKind !== undefined && now - sentKind < THRESHOLDS.alertIssueMs) || (next.lastSentAt !== undefined && now - next.lastSentAt < THRESHOLDS.alertBotMs);
  // A suppressed alert is still recorded as seen above: it is not queued for later.
  if (throttled) return { next };
  next.sent[kind] = now;
  next.lastSentAt = now;
  return { next, candidate: { kind, botId: bot.id, botTitle: bot.title } };
}

export function planDevice(state: DeviceAlertState | undefined, n: number, now: number): { next: DeviceAlertState; allowed: boolean; count: number } {
  const sent = (state?.sent ?? []).filter((t) => now - t < THRESHOLDS.alertDeviceMs);
  const held = state?.suppressed ?? 0;
  if (sent.length >= THRESHOLDS.alertDeviceMax) return { next: { v: 1, sent, suppressed: held + n }, allowed: false, count: 0 };
  return { next: { v: 1, sent: [...sent, now], suppressed: 0 }, allowed: true, count: n + held };
}

const clip = (title: string): string | undefined => {
  const t = title.replace(/\s+/g, " ").trim();
  return t === "" ? undefined : t.length > THRESHOLDS.alertTitleChars ? `${t.slice(0, THRESHOLDS.alertTitleChars - 1)}…` : t;
};
/** Closed templates. The only free text is the bot's own title, clipped; never a run's text, an error or a reason. `extra`: alerts held back earlier. */
export function alertText(candidates: readonly AlertCandidate[], extra = 0): string {
  const total = candidates.length + extra;
  const only = candidates[0];
  if (total === 1 && only) {
    const title = clip(only.botTitle);
    return only.kind === "circuit_opened" ? `${title ?? "A bot"} stopped itself after repeated failures.`
      : only.kind === "dead_letter" ? `${title ?? "A bot"} has a failed run waiting for a retry.`
      : title ? `A run of ${title} failed.` : "A bot run failed.";
  }
  return `${total} things need a look in Agent.`;
}
