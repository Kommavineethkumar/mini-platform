import type { ChatSchedule } from "./types";

function field(raw: string, min: number, max: number): Set<number> {
  const values = new Set<number>();
  for (const part of raw.split(",")) {
    const match = /^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/.exec(part);
    if (!match) throw new Error(`Invalid cron field: ${raw}`);
    const step = Number(match[2] ?? 1);
    const bounds = match[1] === "*" ? [min, max] : match[1].split("-").map(Number);
    const start = bounds[0]; const end = bounds[1] ?? (match[2] ? max : start);
    if (step < 1 || start < min || end > max || start > end) throw new Error(`Invalid cron range: ${raw}`);
    for (let n = start; n <= end; n += step) values.add(n);
  }
  return values;
}

/** The wall clock at `at`, as if it were UTC: in an IANA zone, else on this device. */
function wallClock(timeZone?: string): (at: number) => number {
  if (!timeZone) return (at) => at - new Date(at).getTimezoneOffset() * 60000;
  const formatter = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", minute: "numeric", hour: "numeric", hourCycle: "h23", day: "numeric", month: "numeric" });
  return (at) => {
    const part = Object.fromEntries(formatter.formatToParts(at).map(p => [p.type, Number(p.value)]));
    return Date.UTC(part.year, part.month - 1, part.day, part.hour, part.minute);
  };
}

/**
 * Strictly after `after`, in the device's local calendar (or an explicit bot IANA zone). On the days the clocks change, a set
 * time (no `*` hour or minute) that comes twice runs once, the first time, and one that is skipped runs as the clocks go ahead.
 */
export function nextRun(expression: string, after: number, timeZone?: string): number {
  const interval = /^every\s+(\d+)\s*([mhd])$/i.exec(expression.trim());
  if (interval) {
    const ms = Number(interval[1]) * ({ m: 60000, h: 3600000, d: 86400000 }[interval[2].toLowerCase()] ?? 0);
    if (!Number.isSafeInteger(ms) || ms < 60000) throw new Error("Invalid schedule interval");
    return after + ms;
  }
  const parts = expression.trim().split(/\s+/);
  if (parts.length !== 5) throw new Error("Expected five cron fields or every 30m, 2h, 1d");
  const [minute, hour, dom, month, dow] = [field(parts[0], 0, 59), field(parts[1], 0, 23), field(parts[2], 1, 31), field(parts[3], 1, 12), field(parts[4], 0, 7)];
  if (dow.has(7)) dow.add(0);
  const setTime = !parts[0].startsWith("*") && !parts[1].startsWith("*");
  const wall = wallClock(timeZone);
  const hourMatches = (w: Date) => {
    const d = dom.has(w.getUTCDate()), o = dow.has(w.getUTCDay());
    // Cron uses OR when both day fields are restricted.
    return month.has(w.getUTCMonth() + 1) && (parts[2] === "*" ? o : parts[4] === "*" ? d : d || o) && hour.has(w.getUTCHours());
  };
  let at = Math.floor(after / 60000) * 60000 + 60000;
  const limit = at + 366 * 24 * 60 * 60000 * 8;
  let ahead = setTime ? wall(at - 60000) - (at - 60000) : 0;
  while (at < limit) {
    const now = wall(at), here = new Date(now), m = here.getUTCMinutes();
    const was = ahead;
    ahead = now - at;
    if (setTime && ahead > was) {
      for (let skipped = at + was; skipped < now; skipped += 60000) {
        const w = new Date(skipped);
        if (minute.has(w.getUTCMinutes()) && hourMatches(w)) return at;
      }
    }
    // A wrong day or hour skips to the next hour boundary (never past a whole hour, so DST shifts cannot jump a match):
    // a sparse cron then costs hours, not minutes, to search, and the UI thread does not stall.
    if (!hourMatches(here)) { at += (60 - m) * 60000; continue; }
    if (minute.has(m) && !(setTime && [30, 60].some(back => wall(at - back * 60000) === now))) return at;
    at += 60000;
  }
  throw new Error("Cron has no occurrence in the next eight years");
}

const UNIT: Record<string, string> = { m: "minute", h: "hour", d: "day" };
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const everyN = (n: number, unit: string) => (n === 1 ? `Every ${unit}` : `Every ${n} ${unit}s`);

/** How often a schedule runs, in words: "Every 30 minutes", "Every weekday at 08:30". Timing with no short name is "At set times". */
export function scheduleSays(expression: string): string {
  const interval = /^every\s+(\d+)\s*([mhd])$/i.exec(expression.trim());
  if (interval) return everyN(Number(interval[1]), UNIT[(interval[2] ?? "").toLowerCase()] ?? "");
  const [minute = "", hour = "", dom, month, dow = ""] = expression.trim().split(/\s+/);
  const other = "At set times";
  if (dom !== "*" || month !== "*") return other;
  const fixed = (x: string) => /^\d+$/.test(x);
  /** The step of a field that repeats evenly over the whole hour or day. */
  const step = (x: string, whole: number) => { const n = x === "*" ? 1 : Number(/^\*\/(\d+)$/.exec(x)?.[1]); return n > 0 && whole % n === 0 ? n : undefined; };
  if (dow === "*" && hour === "*") { const n = step(minute, 60); if (n) return n === 60 ? "Every hour" : everyN(n, "minute"); }
  if (!fixed(minute)) return other;
  if (!fixed(hour)) { const n = dow === "*" ? step(hour, 24) : undefined; return !n ? other : n === 24 ? "Every day" : everyN(n, "hour"); }
  const day = dow === "*" ? "day" : dow === "1-5" ? "weekday" : fixed(dow) ? DAYS[Number(dow)] : undefined;
  return day ? `Every ${day} at ${new Date(2000, 0, 1, Number(hour), Number(minute)).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}` : other;
}

export type ScheduleCommand = { kind: "list" } | { kind: "delete"; id: string } | { kind: "create"; expression: string; prompt: string };
export function parseScheduleCommand(text: string): ScheduleCommand | undefined {
  const match = /^\/schedule(?:\s+([\s\S]*))?$/i.exec(text.trim());
  if (!match) return undefined;
  const arg = (match[1] ?? "").trim();
  if (arg === "list" || !arg) return { kind: "list" };
  const del = /^delete\s+(\S+)$/.exec(arg);
  if (del) return { kind: "delete", id: del[1] };
  const create = /^(every\s+\d+\s*[mhd]|\S+\s+\S+\s+\S+\s+\S+\s+\S+)\s+([\s\S]+)$/i.exec(arg);
  if (!create) throw new Error("Use /schedule <five cron fields|every 30m> <prompt>, list, or delete <id>");
  nextRun(create[1], Date.now());
  return { kind: "create", expression: create[1], prompt: create[2] };
}

export interface SchedulerHost {
  list(): Promise<ChatSchedule[]>;
  save(schedule: ChatSchedule, expectedNextRunAt?: number): Promise<void | boolean>;
  busy(chatId: string): boolean | Promise<boolean>;
  run(schedule: ChatSchedule): Promise<void>;
  error(error: unknown): void;
}

/**
 * A chat's `/schedule`s while the Agent view is open. Persist the next fire before starting work, so restart catches up once.
 * A bot's schedules are not fired here: they are Mini's host schedules (core/bot-schedules.ts), which fire with no window open,
 * catch up after a restart and wait out a pause; the rows here only show them.
 */
export class Scheduler {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private stopped = true;
  private ticking = false;
  private active = new Set<string>();
  constructor(private readonly host: SchedulerHost) {}
  start() { this.stopped = false; void this.tick(); }
  stop() { this.stopped = true; clearTimeout(this.timer); }
  async tick() {
    if (this.stopped || this.ticking) return;
    clearTimeout(this.timer);
    this.ticking = true;
    let delay = Infinity;
    try {
      const schedules = await this.host.list();
      const now = Date.now();
      for (const s of schedules) {
        if (!s.enabled || s.bot) continue;
        // One that cannot be looked at or saved now must not hold up the others; it is tried again.
        try { delay = Math.min(delay, await this.due(s, now)); }
        catch (e) { delay = Math.min(delay, 60000); this.host.error(e); }
      }
    } catch (e) {
      // A temporary read or claim failure must not stop polling for due schedules.
      delay = Math.min(delay, 60000);
      this.host.error(e);
    }
    finally { this.ticking = false; if (!this.stopped && Number.isFinite(delay)) this.timer = setTimeout(() => void this.tick(), Math.min(60000, Math.max(1, delay))); }
  }
  /** Start it if it is due; how long until it is worth another look. */
  private async due(s: ChatSchedule, now: number): Promise<number> {
    if (s.nextRunAt > now) return s.nextRunAt - now;
    const status = this.active.has(s.chatId) || await this.host.busy(s.chatId) ? "skipped" : "started";
    const next = { ...s, nextRunAt: nextRun(s.expression, now, s.timeZone), lastRunAt: now, lastStatus: status } satisfies ChatSchedule;
    if (await this.host.save(next, s.nextRunAt) === false) return 60000;
    if (status === "started" && !this.stopped) {
      this.active.add(s.chatId);
      void this.host.run(s).catch(e => this.host.error(e)).finally(() => this.active.delete(s.chatId));
    }
    return next.nextRunAt - now;
  }
}

export function scheduleExpression(args: Record<string, unknown>): string {
  if (typeof args.every === "number") return `every ${args.every}m`;
  if (typeof args.every === "string") return `every ${args.every}`;
  if (typeof args.daily === "string") {
    const [hour, minute] = args.daily.split(":").map(Number);
    const days = Array.isArray(args.days) && args.days.every(d => typeof d === "number") ? args.days.join(",") : args.weekdays ? "1-5" : "*";
    return `${minute} ${hour} * * ${days}`;
  }
  if (typeof args.cron === "string") return args.cron;
  throw new Error("Unsupported bot schedule");
}
