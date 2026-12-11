// Account quota of an agent provider, as Settings › Models shows it: what a meter says for one window, which
// reading a registration has, and when that reading is worth refreshing unasked. Pure; QuotaMeters.tsx draws it.
import type { AcpRegistration, ProviderQuotaWindow } from "../../api/client";

/** A reading older than this is "stale". */
export const QUOTA_STALE_MS = 15 * 60_000;
/** The least time between automatic attempts for one registration. */
export const QUOTA_RETRY_MS = 5 * 60_000;
/** The time to wait after an attempt that produced no fresh reading. */
export const QUOTA_BACKOFF_MS = 30 * 60_000;
/** A reading older than this is not shown. The host stops carrying a reading forward at the same age. */
export const QUOTA_KEEP_MS = 24 * 60 * 60_000;

export type QuotaTone = "ok" | "warn" | "danger";
export interface QuotaMeterView {
  label: string;
  /** Clamped to 0..100. */
  usedPercent: number;
  leftPercent: number;
  /** `danger` from 90 used, `warn` from 70. */
  tone: QuotaTone;
  /** "resets in 4h 12m"; null when the reset time is unknown or has passed. */
  countdown: string | null;
  resetPassed: boolean;
  /** Against spending the window evenly; null when it cannot be told. */
  pace: "ahead" | "within" | null;
}
export interface QuotaReading { windows: ProviderQuotaWindow[]; at: number; stale: boolean }

const MINUTE_MS = 60_000;

const windowLabel = (window: ProviderQuotaWindow): string =>
  window.label ?? (window.durationMinutes ? `${window.durationMinutes} min window` : "Quota window");

/** Minutes until the window resets; null when the provider gave no reset time. */
const minutesLeft = (window: ProviderQuotaWindow, now: number): number | null =>
  window.resetsAt === null ? null : (window.resetsAt * 1000 - now) / MINUTE_MS;

/** Whether more is used than an even spend over the window would have used by now. Null without a duration or a reset ahead. */
function pace(window: ProviderQuotaWindow, usedPercent: number, remainingMinutes: number | null): "ahead" | "within" | null {
  if (remainingMinutes === null || remainingMinutes <= 0 || !window.durationMinutes) return null;
  return usedPercent > 100 * (1 - Math.min(1, remainingMinutes / window.durationMinutes)) ? "ahead" : "within";
}

/** The time left as its two largest units: "2d 3h", "4h 12m", "59m"; under a minute says so. The caller handles a passed reset. */
export function formatCountdown(msLeft: number): string {
  const minutes = Math.floor(msLeft / MINUTE_MS);
  if (!(minutes >= 1)) return "under a minute";
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const parts = days ? [`${days}d`, hours && `${hours}h`] : hours ? [`${hours}h`, minutes % 60 && `${minutes % 60}m`] : [`${minutes}m`];
  return parts.filter(Boolean).join(" ");
}

export function meterView(window: ProviderQuotaWindow, now: number): QuotaMeterView {
  const usedPercent = Number.isFinite(window.usedPercent) ? Math.max(0, Math.min(100, window.usedPercent)) : 0;
  const remainingMinutes = minutesLeft(window, now);
  const resetPassed = remainingMinutes !== null && remainingMinutes <= 0;
  return {
    label: windowLabel(window),
    usedPercent,
    leftPercent: 100 - usedPercent,
    tone: usedPercent >= 90 ? "danger" : usedPercent >= 70 ? "warn" : "ok",
    countdown: remainingMinutes === null || resetPassed ? null : `resets in ${formatCountdown(remainingMinutes * MINUTE_MS)}`,
    resetPassed,
    pace: pace(window, usedPercent, remainingMinutes),
  };
}

/**
 * The registration's quota: a non-empty `status.usage`, read at `usageAt` (rows written before that field: at the check),
 * unless that is more than QUOTA_KEEP_MS ago. History samples are not a fallback: the host is the one place that carries
 * a reading forward, so a reading it has cleared stays cleared.
 */
export function quotaReading(row: AcpRegistration, now: number): QuotaReading | null {
  const stored = storedQuota(row, now);
  return !stored || quotaExpired(row, now) ? null : stored;
}

/** The row's reading whatever its age: what the host last stored, before the QUOTA_KEEP_MS cut. */
function storedQuota(row: AcpRegistration, now: number): QuotaReading | null {
  const status = row.status;
  if (!status?.usage?.length) return null;
  const at = status.usageAt ?? status.checkedAt;
  return { windows: status.usage, at, stale: now - at > QUOTA_STALE_MS };
}

/**
 * True when the row still holds a reading that is too old to show. Nothing has checked the provider since it was taken
 * (a check would have replaced or cleared it), so it is the one "no reading" state a refresh is known to be worth.
 */
export function quotaExpired(row: AcpRegistration, now: number): boolean {
  const stored = storedQuota(row, now);
  return !!stored && now - stored.at > QUOTA_KEEP_MS;
}

/**
 * Whether to refresh this registration's quota without being asked. True when all hold:
 * - it has a reading (a runtime that never gave one is not started for it). One too old to show counts: it is the
 *   oldest there is, and leaving it alone would leave the page with no meters until the person pressed Check;
 * - the reading is stale, or one of its windows has reset since it was taken;
 * - the last attempt is old enough. That is the later of `lastAttempt` and the row's own `status.checkedAt`: the row
 *   keeps the bound across a remount and a second window, and `lastAttempt` covers quiet failures, which write nothing
 *   to the row. An attempt newer than the reading brought no fresh one, so it waits QUOTA_BACKOFF_MS, else QUOTA_RETRY_MS.
 */
export function needsQuotaRefresh(row: AcpRegistration, now: number, lastAttempt: number | undefined): boolean {
  const reading = storedQuota(row, now);
  if (!reading || !row.status) return false;
  // A reset that had already passed when the reading was taken would stay passed after every refresh.
  const resetSince = reading.windows.some((window) => window.resetsAt !== null && reading.at < window.resetsAt * 1000 && window.resetsAt * 1000 <= now);
  if (!reading.stale && !resetSince) return false;
  const attempt = Math.max(lastAttempt ?? 0, row.status.checkedAt);
  return now - attempt >= (attempt > reading.at ? QUOTA_BACKOFF_MS : QUOTA_RETRY_MS);
}

/** One window on one line, for the "Recent usage" list: `now` is when the sample was taken. */
export function quotaText(window: ProviderQuotaWindow, now = Date.now()): string {
  const left = 100 - window.usedPercent;
  const remainingMinutes = minutesLeft(window, now);
  const reset = window.resetsAt === null ? "" : remainingMinutes !== null && remainingMinutes <= 0
    ? " · reset passed, refresh quota" : ` · resets ${new Date(window.resetsAt * 1000).toLocaleString()}`;
  const paced = pace(window, window.usedPercent, remainingMinutes);
  return `${windowLabel(window)} · ${left.toFixed(1)}% left${reset}${paced ? ` · ${paced === "ahead" ? "Ahead of" : "Within"} even pace` : ""}`;
}

/** How long ago a reading was taken: "just now", "12 min ago", "3 h ago", and the date from a day on. */
export function ageText(at: number, now: number): string {
  const minutes = Math.floor((now - at) / MINUTE_MS);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)} h ago`;
  return new Date(at).toLocaleString();
}
