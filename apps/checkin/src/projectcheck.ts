// Prompt 34: a recurring project check with a human owner. Pure: no host, no portal, no clock of its own.
//
// One narrowly scoped runbook: once a week, gather a project's overdue test tasks and stale reviews and turn them into a
// digest for the project owner, to be published as a project update inside Mini (never mail, chat or a webhook).
//
// * The check is pinned when it is saved: its owner, org, workspace and project, the filters, and the audience (the
//   project's member list at that moment). A run reads those, never the window's current context.
// * The week is the unit: a run is keyed by the ISO week of its window in the check's IANA time zone (`periodOf`), so a
//   duplicate wake, a host retry, a daylight-saving jump or a time-zone change inside the week is the same run.
// * The first publication waits for the owner's approval, and that approval is bound to a hash of the scope
//   (`scopeHash`). A later run whose audience grew, or whose project or filters changed, waits for the owner again
//   (`held_scope`) instead of silently widening who reads it.
// * Every run leaves one durable record with what it gathered, what failed and where (`CheckRun`), and missed weeks are
//   written down as `missed` rather than disappearing.
import { doneTask, type Task } from "./core";

export const CHECK_KIND = "overdue-tests-stale-reviews";
export const RUN_ACTION = "checkin.check.run.v1";
/** Runs kept per check (a year of weeks). */
export const MAX_RUNS = 53;
/** A run still marked `running` after this long was interrupted (its worker died), and may be run again. */
export const STALE_RUN_MS = 10 * 60_000;
/** The host keeps a durable window this long; an older window is gone and only our own ledger can say it was missed. */
export const HOST_WINDOW_MS = 18 * 3600_000;
const DAY = 86_400_000;
const WEEK = 7 * DAY;

export interface Member { userId: string; name: string }
export interface CheckFilters {
  /** A task is a test task when it has one of these labels (case-insensitive). */
  testLabels: string[];
  /** A task waits for review while it sits in one of these columns, or its approval is pending. */
  reviewColumns: string[];
  /** A review is stale when the task has not changed for this many days. */
  staleDays: number;
}
export const DEFAULT_FILTERS: CheckFilters = { testLabels: ["test", "qa"], reviewColumns: ["review"], staleDays: 3 };
export interface CheckSchedule {
  /** 0 = Sunday … 6 = Saturday. */
  weekday: number;
  /** `HH:MM`, local time in `timeZone`. */
  time: string;
  /** IANA name, such as `Europe/Berlin`. */
  timeZone: string;
}
export interface CheckScope {
  account?: string;
  org: string;
  workspace: string;
  project: string;
  projectName?: string;
  /** Who can read what is published: the project's members when the scope was pinned, sorted by id. */
  audience: Member[];
  filters: CheckFilters;
}
export type PauseReason = "owner" | "owner_access_lost" | "scope_widened";
export interface ProjectCheck {
  id: string;
  kind: typeof CHECK_KIND;
  title: string;
  owner: Member;
  scope: CheckScope;
  schedule: CheckSchedule;
  status: "active" | "paused";
  pausedReason?: PauseReason;
  /** Set when the owner approved a publication: the scope that approval covers. Absent until the first approval. */
  approval?: { scopeHash: string; approvedAt: number };
  /** Delivery stays inside Mini: the project's updates. There is no other target. */
  target: "project_update";
  /** The mock provider's state, for fixtures and drills (`down` simulates an outage). */
  provider: "mock" | "mock_down";
  createdAt: number;
  updatedAt: number;
  /** When it was last resumed: weeks before that were paused, not missed. */
  activeSince?: number;
  /** Fingerprint of the last host schedule entry written, to avoid redundant schedule/set calls. */
  hostSyncKey?: string;
}

export type RunStatus =
  | "running" | "publishing" | "awaiting_approval" | "published" | "failed" | "held_scope" | "blocked_access" | "missed" | "skipped_paused";
export type FailStage = "access" | "gather" | "provider" | "publish";
export interface GatheredItem { id: string; title: string; detail: string }
export interface GatheredInputs { overdueTests: GatheredItem[]; staleReviews: GatheredItem[]; tasksRead: number; today: string }
export interface Digest { title: string; body: string; health: "on_track" | "at_risk" | "off_track" }
export interface CheckRun {
  /** The ISO week in the check's zone (`2026-W47`): the run's identity. */
  period: string;
  /** The window that started it (unix ms). */
  scheduledFor: number;
  status: RunStatus;
  trigger: "schedule" | "manual" | "approve" | "retry" | "ledger";
  startedAt: number;
  finishedAt?: number;
  attempts: number;
  /** Wakes after the first for a period that already had its run: visible, and harmless. */
  duplicateWakes: number;
  gathered?: GatheredInputs;
  audience?: Member[];
  scopeHash?: string;
  digest?: Digest;
  failure?: { stage: FailStage; message: string; retryable: boolean };
  /** Who was added to the audience since the approval (for `held_scope`). */
  widenedBy?: Member[];
  publication?: { updateId: string; publishedAt: number; created: boolean };
  note?: string;
}

// ------------------------------------------------------------------------------------------------- time zones

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = fmtCache.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" });
    fmtCache.set(timeZone, f);
  }
  return f;
}
export function isTimeZone(tz: unknown): tz is string {
  if (typeof tz !== "string" || !tz.trim() || tz.length > 64) return false;
  try { formatter(tz); return true; } catch { return false; }
}
interface Wall { y: number; m: number; d: number; hh: number; mm: number }
/** The wall clock in `timeZone` at `at`. */
export function wallClock(at: number, timeZone: string): Wall {
  const parts = formatter(timeZone).formatToParts(at);
  const n = (t: string) => Number(parts.find(x => x.type === t)?.value);
  return { y: n("year"), m: n("month"), d: n("day"), hh: n("hour") % 24, mm: n("minute") };
}
/** Minutes `timeZone` is ahead of UTC at `at`. */
export function zoneOffsetMinutes(timeZone: string, at: number): number {
  const w = wallClock(at, timeZone);
  const s = Number(formatter(timeZone).formatToParts(at).find(x => x.type === "second")?.value ?? 0);
  return Math.round((Date.UTC(w.y, w.m - 1, w.d, w.hh, w.mm, s) - Math.floor(at / 1000) * 1000) / 60_000);
}
/**
 * The instant a wall-clock time happens in `timeZone`. A time skipped by a spring-forward jump happens as the clock
 * jumps (02:30 on the jump night runs at 03:30 local, the same instant as 01:30 + 1 h). A time repeated by a fall-back
 * happens the first time.
 */
export function zonedInstant(y: number, m: number, d: number, hh: number, mm: number, timeZone: string): number {
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  // Try the offsets just before and just after: the earlier valid one wins (fall-back), none valid means skipped.
  const offsets = [zoneOffsetMinutes(timeZone, guess - 12 * 3600_000), zoneOffsetMinutes(timeZone, guess + 12 * 3600_000)];
  const candidates = [...new Set(offsets)].map(o => guess - o * 60_000).filter(t => { const w = wallClock(t, timeZone); return w.y === y && w.m === m && w.d === d && w.hh === hh && w.mm === mm; });
  if (candidates.length) return Math.min(...candidates);
  // Skipped: use the offset in force before the jump, which lands just after it.
  return guess - offsets[0]! * 60_000;
}
const pad = (n: number) => String(n).padStart(2, "0");
/** The local date `YYYY-MM-DD` in `timeZone` at `at`. */
export function localDate(at: number, timeZone: string): string { const w = wallClock(at, timeZone); return `${w.y}-${pad(w.m)}-${pad(w.d)}`; }
/** ISO 8601 week of a calendar date (Monday-based, week 1 holds the first Thursday). */
export function isoWeek(y: number, m: number, d: number): string {
  const date = new Date(Date.UTC(y, m - 1, d));
  const dow = (date.getUTCDay() + 6) % 7; // Monday = 0
  date.setUTCDate(date.getUTCDate() - dow + 3); // that week's Thursday
  const year = date.getUTCFullYear();
  const week = 1 + Math.floor((date.getTime() - Date.UTC(year, 0, 1)) / WEEK);
  return `${year}-W${pad(week)}`;
}
/** The run a window belongs to: the ISO week of its local date in the check's zone. */
export function periodOf(at: number, timeZone: string): string { const w = wallClock(at, timeZone); return isoWeek(w.y, w.m, w.d); }

function hhmm(time: string): [number, number] {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time);
  if (!m) throw new Error("Time must be HH:MM (24-hour).");
  return [Number(m[1]), Number(m[2])];
}
/** The check's window on the local date `y-m-d` (which must be its weekday). */
function windowOn(y: number, m: number, d: number, s: CheckSchedule): number { const [hh, mm] = hhmm(s.time); return zonedInstant(y, m, d, hh, mm, s.timeZone); }
/** The first window strictly after `after`. */
export function nextWindow(s: CheckSchedule, after: number): number {
  const w = wallClock(after, s.timeZone);
  for (let i = 0; i <= 8; i++) {
    const day = new Date(Date.UTC(w.y, w.m - 1, w.d + i));
    if (day.getUTCDay() !== s.weekday) continue;
    const at = windowOn(day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), s);
    if (at > after) return at;
  }
  throw new Error("No window found.");
}
/** The last window at or before `at`. */
export function previousWindow(s: CheckSchedule, at: number): number {
  const w = wallClock(at, s.timeZone);
  for (let i = 0; i <= 8; i++) {
    const day = new Date(Date.UTC(w.y, w.m - 1, w.d - i));
    if (day.getUTCDay() !== s.weekday) continue;
    const t = windowOn(day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), s);
    if (t <= at) return t;
  }
  throw new Error("No window found.");
}

/**
 * The host schedule entry for a check (`schedule/set`, docs/CONTRACT.md § 3.3). The host keeps a fixed UTC offset, so the
 * entry is written for the offset in force at the *next* window and set again after every run and every open: a
 * daylight-saving change or a new zone moves the host's clock before it fires at the wrong hour. `missed: "once"` makes
 * the host run the newest window it missed (within 18 hours); older missed weeks are found in the ledger (`missedPeriods`).
 */
export function hostEntry(c: ProjectCheck, now: number) {
  const at = nextWindow(c.schedule, now);
  const offset = zoneOffsetMinutes(c.schedule.timeZone, at);
  const local = new Date(at + offset * 60_000);
  return {
    id: `pc.${c.id}`.slice(0, 64),
    action: RUN_ACTION,
    input: { checkId: c.id },
    label: c.title,
    enabled: c.status === "active",
    daily: `${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}`,
    days: [local.getUTCDay()],
    tzOffsetMinutes: offset,
    missed: "once" as const,
  };
}

/** Plain words for when it runs next, in the owner's zone and in UTC. */
export function describeSchedule(c: ProjectCheck, now: number): { rule: string; next: string | null; nextAt: number | null } {
  const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const rule = `Every ${days[c.schedule.weekday]} at ${c.schedule.time} (${c.schedule.timeZone})`;
  if (c.status !== "active") return { rule, next: null, nextAt: null };
  const at = nextWindow(c.schedule, now);
  const local = new Intl.DateTimeFormat("en-GB", { timeZone: c.schedule.timeZone, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZoneName: "short" }).format(at);
  return { rule, next: `${local} · ${new Date(at).toISOString().slice(0, 16).replace("T", " ")} UTC`, nextAt: at };
}

// ------------------------------------------------------------------------------------------------- scope

export function validateSchedule(s: Partial<CheckSchedule>): CheckSchedule {
  if (!Number.isInteger(s.weekday) || s.weekday! < 0 || s.weekday! > 6) throw new Error("Choose a weekday.");
  hhmm(s.time ?? "");
  if (!isTimeZone(s.timeZone)) throw new Error("Time zone must be an IANA name such as Europe/Berlin.");
  return { weekday: s.weekday!, time: s.time!, timeZone: s.timeZone!.trim() };
}
export function normalizeFilters(f: Partial<CheckFilters> = {}): CheckFilters {
  const list = (v: unknown, d: string[]) => Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string").map(x => x.trim().toLowerCase()).filter(Boolean))].sort().slice(0, 8) : d;
  const staleDays = Number.isInteger(f.staleDays) && f.staleDays! >= 1 && f.staleDays! <= 60 ? f.staleDays! : DEFAULT_FILTERS.staleDays;
  const testLabels = list(f.testLabels, DEFAULT_FILTERS.testLabels), reviewColumns = list(f.reviewColumns, DEFAULT_FILTERS.reviewColumns);
  return { testLabels: testLabels.length ? testLabels : DEFAULT_FILTERS.testLabels, reviewColumns: reviewColumns.length ? reviewColumns : DEFAULT_FILTERS.reviewColumns, staleDays };
}
export const sortMembers = (ms: Member[]) => [...new Map(ms.map(m => [m.userId, m])).values()].sort((a, b) => a.userId.localeCompare(b.userId));
/** What an approval covers: the pinned project, who can read the result, and what is gathered. Stable across devices. */
export function scopeHash(s: Pick<CheckScope, "org" | "workspace" | "project" | "audience" | "filters">): string {
  const text = JSON.stringify([s.org, s.workspace, s.project, sortMembers(s.audience).map(m => m.userId), normalizeFilters(s.filters)]);
  let h1 = 0x811c9dc5, h2 = 0x2166136a;
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0; h2 = Math.imul(h2 ^ c, 0x01000193) >>> 0; }
  return h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0");
}
/** People in `current` who were not in `approved`: reading the result would reach them for the first time. */
export function widenedBy(approved: Member[], current: Member[]): Member[] {
  const had = new Set(approved.map(m => m.userId));
  return sortMembers(current).filter(m => !had.has(m.userId));
}
/** The key the portal publishes under (unique per project and period): the same on every device of the owner. */
export const checkKey = (c: ProjectCheck) => `${CHECK_KIND}:${c.owner.userId}`.slice(0, 120);

// ------------------------------------------------------------------------------------------------- gathering

const labelsOf = (t: Task) => (t.labels ?? []).map(l => l.toLowerCase());
/** Overdue test tasks and stale reviews, as of `now` in the check's zone. Done tasks never count. */
export function gatherInputs(tasks: Task[], doneColumn: string, now: number, timeZone: string, filters: CheckFilters): GatheredInputs {
  const today = localDate(now, timeZone);
  const open = tasks.filter(t => !doneTask(t, doneColumn));
  const overdueTests = open
    .filter(t => labelsOf(t).some(l => filters.testLabels.includes(l)) && !!t.due && t.due.slice(0, 10) < today)
    .map(t => ({ id: t.id, title: t.title, detail: `due ${t.due!.slice(0, 10)}` }));
  const staleBefore = now - filters.staleDays * DAY;
  const staleReviews = open
    .filter(t => filters.reviewColumns.includes((t.columnId ?? t.column ?? "").toLowerCase()) || t.approvalStatus === "pending")
    .filter(t => typeof t.updatedAt === "number" && t.updatedAt < staleBefore)
    .map(t => ({ id: t.id, title: t.title, detail: `waiting ${Math.floor((now - t.updatedAt!) / DAY)} days` }));
  return { overdueTests, staleReviews, tasksRead: tasks.length, today };
}

// ------------------------------------------------------------------------------------------------- provider

/** Writes the digest from what was gathered. The only provider today is a mock; a real model would sit behind this. */
export interface DigestProvider { name: string; write(input: { check: ProjectCheck; period: string; gathered: GatheredInputs }): Promise<Digest> }
export class ProviderDown extends Error { constructor() { super("The digest provider is not answering."); this.name = "ProviderDown"; } }
export function mockProvider(state: ProjectCheck["provider"] = "mock"): DigestProvider {
  return {
    name: state,
    async write({ check, period, gathered }) {
      if (state === "mock_down") throw new ProviderDown();
      const lines = (xs: GatheredItem[]) => xs.length ? xs.map(x => `- ${x.title} (${x.detail})`).join("\n") : "None";
      const n = gathered.overdueTests.length + gathered.staleReviews.length;
      const body = `## Overdue test tasks\n${lines(gathered.overdueTests)}\n\n## Stale reviews (no change in ${check.scope.filters.staleDays}+ days)\n${lines(gathered.staleReviews)}\n\n_Weekly check ${period} for ${check.owner.name}. ${gathered.tasksRead} tasks read on ${gathered.today}._`;
      return { title: `Weekly check ${period}: ${n ? `${n} need attention` : "all clear"}`, body, health: gathered.overdueTests.length ? "at_risk" : n ? "at_risk" : "on_track" };
    },
  };
}

// ------------------------------------------------------------------------------------------------- the ledger

/** Who may change the check or approve a publication: the person, or the app's own view acting for them, never an agent or another app. */
export const CHECKIN_APP_ID = "dev.mini.checkin";
export const isPerson = (a: { kind: string; appId?: string } | undefined) => a?.kind === "user" || (a?.kind === "app" && a.appId === CHECKIN_APP_ID);
/** A run that is finished for its period: another wake does nothing but count. */
export const settled = (r: CheckRun) => ["published", "awaiting_approval", "held_scope", "blocked_access", "missed", "skipped_paused"].includes(r.status);
/** May this period be run (again) now? */
export function canRun(r: CheckRun | undefined, now: number, trigger: CheckRun["trigger"] = "schedule"): "new" | "retry" | "duplicate" {
  if (!r) return "new";
  // The owner asking again ("Run this week now", Retry) re-runs a week that was stopped, skipped or missed, never a
  // published one or one that waits for them.
  if ((trigger === "manual" || trigger === "retry") && ["blocked_access", "skipped_paused", "missed"].includes(r.status)) return "retry";
  if (r.status === "failed") return "retry";
  if (r.status === "running" && now - r.startedAt > STALE_RUN_MS) return "retry";
  // `publishing` resumes: the portal publishes a period at most once, so finishing it again cannot post twice.
  if (r.status === "publishing") return "retry";
  return "duplicate";
}
/** Puts a run in its period's place (newest first), bounded. */
export function upsertRun(runs: CheckRun[], run: CheckRun): CheckRun[] {
  return [run, ...runs.filter(r => r.period !== run.period)].sort((a, b) => b.scheduledFor - a.scheduledFor).slice(0, MAX_RUNS);
}
/**
 * Weeks whose window passed with no run, between the newer of the check's creation (or resumption) and its last recorded
 * run, and `now`. A window counts as missed once a later one came, or once the host no longer keeps it (18 h): before
 * that, the host may still deliver it (Mini was closed, the Mac slept).
 */
export function missedPeriods(c: ProjectCheck, runs: CheckRun[], since: number, now: number, excluding?: string): { period: string; scheduledFor: number }[] {
  const have = new Set(runs.map(r => r.period));
  const out: { period: string; scheduledFor: number }[] = [];
  const latest = runs.reduce((m, r) => Math.max(m, r.scheduledFor), 0);
  let at = nextWindow(c.schedule, Math.max(since, latest));
  for (let i = 0; i < MAX_RUNS && at <= now; i++) {
    const period = periodOf(at, c.schedule.timeZone);
    const later = nextWindow(c.schedule, at);
    const gone = later <= now || now - at > HOST_WINDOW_MS;
    if (gone && !have.has(period) && period !== excluding) out.push({ period, scheduledFor: at });
    at = later;
  }
  return out;
}
