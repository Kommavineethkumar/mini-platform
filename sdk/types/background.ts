// The `background` manifest block (docs/design/app-kinds.md § 9.1; AK11): services and an app's background work. Pure functions,
// no imports besides the event allowlist.
//
// Mirror of crates/mini-contract/src/background.rs: same limits, same rules, same messages. Both run the one shared fixture,
// sdk/js/contract/background.cases.json. Change the Rust side, this file and the fixture together.

import { checkEventType, eventSpec, eventTriggerType } from "./eventsAllowlist";

export const BACKGROUND_TRIGGERS_MAX = 16;
export const BACKGROUND_INTERVAL_MIN_SEC = 60;
export const BACKGROUND_INTERVAL_MAX_SEC = 24 * 60 * 60;
export const BACKGROUND_EVENT_MIN_INTERVAL_SEC = 1;
export const BACKGROUND_EVENT_DEFAULT_INTERVAL_SEC = 10;
export const BACKGROUND_EVENT_MAX_INTERVAL_SEC = 24 * 60 * 60;
export const BACKGROUND_INPUT_MAX_BYTES = 16 * 1024;
export const OVERLAP_SKIP = "skip";

/** Per-run budget limits and defaults (same numbers as `background::budget` in Rust). */
export const BACKGROUND_BUDGET = {
  timeMs: { default: 30_000, min: 1_000, max: 600_000 },
  cpuMs: { default: 2_000, min: 10, max: 60_000 },
  memoryMb: { default: 32, min: 1, max: 64 },
} as const;

/** The schedule keys of CONTRACT § 3.3 `set`. */
export interface BackgroundSchedule { every?: string | number; daily?: string; days?: number[]; weekdays?: boolean; cron?: string; tzOffsetMinutes?: number }

export interface BackgroundTrigger {
  id: string;
  /** `startup`, `schedule`, `interval` or `event:<type>` (an event on the host allowlist, `./eventsAllowlist`). */
  on: string;
  /** One of the package's own worker actions. */
  action: string;
  input?: Record<string, unknown>;
  /** `schedule` triggers. */
  schedule?: BackgroundSchedule;
  /** `interval` triggers: seconds between runs (60 to 86400). */
  everySec?: number;
  /** `event` triggers: the least gap between two runs, in seconds. */
  minIntervalSec?: number;
}

export interface BackgroundBlock {
  triggers: BackgroundTrigger[];
  /** Only `skip`: a run that is still going makes the next one skip. */
  concurrency?: { overlap?: "skip" };
  /** Per-run limits the host measures; overruns slow the work down, then pause it with a reason. */
  budget?: { timeMs?: number; cpuMs?: number; memoryMb?: number };
  /** The capabilities background runs may use (each also declared by the package). Absent: all of the package's own. */
  capabilities?: string[];
  /** First-party packages only: start switched on (default true). Everyone else starts off. */
  autoStart?: boolean;
}

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const idOk = (s: unknown): s is string => typeof s === "string" && /^[a-z0-9._-]{1,40}$/.test(s);

function everyMinutes(v: unknown): number | undefined {
  let m: number | undefined;
  if (typeof v === "number") m = Number.isInteger(v) ? v : undefined;
  else if (typeof v === "string") {
    const s = v.trim().toLowerCase();
    const mm = /^(\d+)\s*([a-z]*)$/.exec(s);
    if (!mm) return undefined;
    const n = Number(mm[1]);
    const unit = mm[2]!;
    if (["", "m", "min", "mins", "minute", "minutes"].includes(unit)) m = n;
    else if (["h", "hour", "hours"].includes(unit)) m = n * 60;
    else if (["d", "day", "days"].includes(unit)) m = n * 24 * 60;
    else return undefined;
  } else if (isObj(v)) m = (typeof v.minutes === "number" ? v.minutes : 0) + (typeof v.hours === "number" ? v.hours : 0) * 60;
  return m !== undefined && m >= 1 && m <= 7 * 24 * 60 ? m : undefined;
}

const hhmmOk = (s: unknown): boolean => {
  if (typeof s !== "string") return false;
  const mm = /^\s*(\d+):(\d+)\s*$/.exec(s);
  return !!mm && Number(mm[1]) <= 23 && Number(mm[2]) <= 59;
};

function cronFieldOk(s: string, lo: number, hi: number): boolean {
  return s.split(",").every((part) => {
    let range = part;
    let step = 1;
    const slash = part.indexOf("/");
    if (slash >= 0) {
      range = part.slice(0, slash);
      const st = part.slice(slash + 1);
      if (!/^\d+$/.test(st) || Number(st) < 1) return false;
      step = Number(st);
    }
    let a: number;
    let b: number;
    if (range === "*") { a = lo; b = hi; }
    else if (range.includes("-")) {
      const [x, y] = range.split("-");
      if (!/^\d+$/.test(x ?? "") || !/^\d+$/.test(y ?? "") || range.split("-").length !== 2) return false;
      a = Number(x); b = Number(y);
    } else {
      if (!/^\d+$/.test(range)) return false;
      a = Number(range); b = step > 1 ? hi : a;
    }
    return a >= lo && b <= hi && a <= b;
  });
}

const cronOk = (expr: unknown): boolean => {
  if (typeof expr !== "string") return false;
  const f = expr.trim().split(/\s+/);
  return f.length === 5 && cronFieldOk(f[0]!, 0, 59) && cronFieldOk(f[1]!, 0, 23) && cronFieldOk(f[2]!, 1, 31) && cronFieldOk(f[3]!, 1, 12) && cronFieldOk(f[4]!, 0, 7);
};

/** A sentence when `schedule` is not a valid CONTRACT § 3.3 spec (exactly one of every, daily [+ days | weekdays], cron). */
export function scheduleProblem(s: unknown): string | undefined {
  if (!isObj(s)) return 'must be an object like {"every": "1h"}';
  const given = (k: string) => s[k] !== undefined && s[k] !== null;
  if (["every", "daily", "cron"].filter(given).length !== 1) return "give exactly one of every, daily or cron";
  if (given("every") && everyMinutes(s.every) === undefined) return "every must be between 1 minute and 7 days, like 15m, 2h or 1d";
  if (given("daily")) {
    if (!hhmmOk(s.daily)) return "daily must be a time like 08:30";
    if (given("days")) {
      const ok = Array.isArray(s.days) && s.days.every((d) => Number.isInteger(d) && (d as number) >= 0 && (d as number) <= 7);
      if (!ok) return "days are 0 (Sunday) to 6 (Saturday)";
    }
  }
  if (given("cron") && !cronOk(s.cron)) return "cron needs five valid fields: minute hour day-of-month month day-of-week";
  if (given("tzOffsetMinutes") && !(Number.isInteger(s.tzOffsetMinutes) && (s.tzOffsetMinutes as number) >= -840 && (s.tzOffsetMinutes as number) <= 840)) return "tzOffsetMinutes is -840 to 840";
  return undefined;
}

/** `startup`, `schedule`, `interval`, `event`, or "" for something else. */
export function triggerType(on: string): "startup" | "schedule" | "interval" | "event" | "" {
  if (on === "startup" || on === "schedule" || on === "interval") return on;
  return eventTriggerType(on) !== undefined ? "event" : "";
}

/** The limits in force for a block: its own numbers over the defaults (memory in bytes). */
export function backgroundLimits(b: BackgroundBlock): { timeMs: number; cpuMs: number; memoryBytes: number } {
  return {
    timeMs: b.budget?.timeMs ?? BACKGROUND_BUDGET.timeMs.default,
    cpuMs: b.budget?.cpuMs ?? BACKGROUND_BUDGET.cpuMs.default,
    memoryBytes: (b.budget?.memoryMb ?? BACKGROUND_BUDGET.memoryMb.default) * 1024 * 1024,
  };
}

/**
 * The install problems of a manifest's `background` block, the first one only (the same one `Manifest::validate` reports).
 * Empty when there is none or the block is fine.
 */
export function backgroundProblems(manifest: unknown): string[] {
  const m: Json = isObj(manifest) ? manifest : {};
  if (m.background === undefined || m.background === null) return [];
  const b = m.background;
  if (!isObj(b)) return ["background must be an object"];
  const entry = isObj(m.entry) ? m.entry : {};
  if (entry.worker === undefined || entry.worker === null) return ["background: the triggers run worker actions, so entry.worker is required"];
  const triggers = Array.isArray(b.triggers) ? b.triggers : [];
  if (triggers.length === 0) return ["background.triggers: list at least one trigger"];
  if (triggers.length > BACKGROUND_TRIGGERS_MAX) return [`background.triggers: at most ${BACKGROUND_TRIGGERS_MAX} triggers`];
  const actions = Array.isArray(m.actions) ? m.actions.filter(isObj) : [];
  const seen = new Set<string>();
  for (const [i, raw] of triggers.entries()) {
    const t: Json = isObj(raw) ? raw : {};
    const at = `background.triggers[${i}]`;
    const id = typeof t.id === "string" ? t.id : "";
    if (!idOk(id)) return [`${at}.id must be 1 to 40 characters of a-z, 0-9, . _ -`];
    if (seen.has(id)) return [`${at}.id: \`${id}\` is declared twice`];
    seen.add(id);
    const action = typeof t.action === "string" ? t.action : "";
    const def = actions.find((a) => a.id === action);
    if (!def) return [`${at}.action names \`${action}\`, which is not one of this package's actions`];
    if (def.handler === "ui") return [`${at}.action \`${action}\` runs in a view; background work runs worker actions only`];
    if (t.input !== undefined && t.input !== null) {
      if (!isObj(t.input)) return [`${at}.input must be an object`];
      if (new TextEncoder().encode(JSON.stringify(t.input)).length > BACKGROUND_INPUT_MAX_BYTES) return [`${at}.input must be at most ${BACKGROUND_INPUT_MAX_BYTES / 1024} KB`];
    }
    const on = typeof t.on === "string" ? t.on : "";
    const kind = triggerType(on);
    if (!kind) return [`${at}.on \`${on}\` is not a trigger. Use startup, schedule, interval or event:<type> (an allowed event, for example event:schedule.fired)`];
    const present = (k: string) => t[k] !== undefined && t[k] !== null;
    for (const [name, belongs] of [["schedule", "schedule"], ["everySec", "interval"], ["minIntervalSec", "event"]] as const) {
      if (present(name) && kind !== belongs) return [`${at}.${name} belongs to ${belongs} triggers, not ${kind} triggers`];
    }
    if (kind === "schedule") {
      if (!present("schedule")) return [`${at}.schedule is required for a schedule trigger, for example {"every": "1h"}`];
      const p = scheduleProblem(t.schedule);
      if (p) return [`${at}.schedule ${p}`];
    } else if (kind === "interval") {
      if (!present("everySec")) return [`${at}.everySec is required for an interval trigger`];
      const n = t.everySec;
      if (!(typeof n === "number" && Number.isInteger(n) && n >= BACKGROUND_INTERVAL_MIN_SEC && n <= BACKGROUND_INTERVAL_MAX_SEC)) {
        return [`${at}.everySec must be between ${BACKGROUND_INTERVAL_MIN_SEC} and ${BACKGROUND_INTERVAL_MAX_SEC} seconds`];
      }
    } else if (kind === "event") {
      const bad = checkEventType(`${at}.on`, eventTriggerType(on) ?? "");
      if (bad) return [bad];
      if (present("minIntervalSec")) {
        const n = t.minIntervalSec;
        if (!(typeof n === "number" && Number.isInteger(n) && n >= BACKGROUND_EVENT_MIN_INTERVAL_SEC && n <= BACKGROUND_EVENT_MAX_INTERVAL_SEC)) {
          return [`${at}.minIntervalSec must be between ${BACKGROUND_EVENT_MIN_INTERVAL_SEC} and ${BACKGROUND_EVENT_MAX_INTERVAL_SEC} seconds`];
        }
      }
    }
  }
  if (isObj(b.concurrency) && b.concurrency.overlap !== undefined && b.concurrency.overlap !== null && b.concurrency.overlap !== OVERLAP_SKIP) {
    return ['background.concurrency.overlap: only "skip" exists. A run that is still going makes the next one skip.'];
  }
  if (isObj(b.budget)) {
    for (const [name, lim, unit] of [["timeMs", BACKGROUND_BUDGET.timeMs, "ms"], ["cpuMs", BACKGROUND_BUDGET.cpuMs, "ms"], ["memoryMb", BACKGROUND_BUDGET.memoryMb, "MB"]] as const) {
      const v = b.budget[name];
      if (v !== undefined && v !== null && !(typeof v === "number" && Number.isInteger(v) && v >= lim.min && v <= lim.max)) {
        return [`background.budget.${name} must be between ${lim.min} and ${lim.max} ${unit}`];
      }
    }
  }
  if (Array.isArray(b.capabilities)) {
    const declared = Array.isArray(m.capabilities) ? m.capabilities.filter(isObj).map((c) => c.id) : [];
    const once = new Set<string>();
    for (const [i, c] of b.capabilities.entries()) {
      if (!declared.includes(c)) return [`background.capabilities[${i}]: \`${String(c)}\` is not declared in capabilities. Background work can use fewer capabilities than the package, never more`];
      if (once.has(String(c))) return [`background.capabilities[${i}]: \`${String(c)}\` is listed twice`];
      once.add(String(c));
    }
  }
  return [];
}

/** Plain-words install-review lines for the block (the Rust `background_review_lines`). Empty when there is none. */
export function backgroundReviewLines(manifest: unknown, firstParty: boolean): string[] {
  const m: Json = isObj(manifest) ? manifest : {};
  if (!isObj(m.background)) return [];
  const b = m.background as unknown as BackgroundBlock;
  const out = ["Runs in the background while Mini is running (even with no window open when you keep Mini in the background)."];
  const seen = new Set<string>();
  for (const t of Array.isArray(b.triggers) ? b.triggers : []) {
    const on = typeof t?.on === "string" ? t.on : "";
    let line: string | undefined;
    switch (triggerType(on)) {
      case "startup": line = "Starts its work each time Mini starts."; break;
      case "schedule": line = "Runs on a schedule."; break;
      case "interval": line = "Runs again and again while Mini is running."; break;
      case "event": { const e = eventSpec(eventTriggerType(on) ?? ""); if (e && e.review) line = `Wakes up ${e.review}.`; break; }
    }
    if (line && !seen.has(line)) { seen.add(line); out.push(line); }
  }
  const declared = (Array.isArray(m.capabilities) ? m.capabilities : []).map((c) => (isObj(c) ? c.id : undefined));
  if ((Array.isArray(b.capabilities) ? b.capabilities : declared).includes("actions.invoke")) out.push("May read from other apps while it works in the background, with the actions you allowed it.");
  if (!(firstParty && b.autoStart !== false)) out.push("Does nothing until you turn it on in Settings › Advanced › Background tasks.");
  return out;
}

// ---------------------------------------------------------------- Settings, Running (GET /api/v1/running)

export type RunningState = "running" | "enabled" | "paused" | "error" | "off" | "blocked" | "waiting";

/** One trigger of a service as the Running page shows it. */
export interface RunningTrigger {
  id: string; on: string; type: "startup" | "schedule" | "interval" | "event"; action: string; describe: string;
  nextAt: number | null; lastAt: number | null; lastStatus: string | null; lastMs: number | null;
  runs: number; skipped: number; dropped: number; running: boolean;
}

/** One service or background task (`GET /api/v1/running` -> `items`). Times are unix ms. */
export interface RunningRow {
  id: string; kind: "service" | "app"; appId: string; name: string; icon?: string; publisher: string; firstParty: boolean;
  state: RunningState; stateText: string; enabled: boolean; defaultEnabled: boolean; blocked: boolean; appOff: boolean;
  pausedBy: "person" | "budget" | "failures" | null; pausedReason: string | null; pausedDetail: string | null;
  lastAt: number | null; lastStatus: string | null; lastError: string | null; lastTrigger: string | null; lastMs: number | null;
  nextAt: number | null; runs: number; skipped: number; consecutiveFailures: number;
  triggers: RunningTrigger[];
  usage: {
    cpuLastMs: number; cpuAvgMs: number; cpuMaxMs: number; heapBytes: number; heapMaxBytes: number; timeLastMs: number;
    overruns: number; totalOverruns: number; throttled: boolean; overrunReason: string | null;
    limits: { timeMs: number; cpuMs: number; memoryBytes: number };
  };
  review: string[];
}

export interface RunningList {
  items: RunningRow[];
  pausedUntil: number | null;
  policy: { allowThirdParty: boolean };
  limits: { failuresPause: number; pauseAfterOverruns: number; throttledRefreshSec: number };
}

/** What the page offers for a row. Off and blocked rows can only be turned on (or not); a paused row resumes. */
export function runningActions(r: Pick<RunningRow, "state" | "enabled" | "blocked" | "appOff">, globalPause: boolean): { enable: boolean; disable: boolean; pause: boolean; resume: boolean; run: boolean } {
  const on = r.enabled && !r.blocked && !r.appOff;
  return {
    enable: !r.enabled && !r.blocked && !r.appOff,
    disable: r.enabled,
    pause: on && r.state !== "paused",
    resume: on && r.state === "paused" && !globalPause,
    run: on && !globalPause && r.state !== "running",
  };
}
