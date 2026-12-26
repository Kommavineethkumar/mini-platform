// Chrome on demand (labs.chromeond; shell.html#chrome-on-demand): the decisions and words, with no signals and no DOM. After a
// while of sustained typing or reading in the focused pane the top band settles into a thin seam; the window's own buttons
// stay in a corner tab. How soon is each pane's own setting (Never until the person sets one), kept on this device.
// The store (chromeOnDemand.ts) feeds it activity and focus; the seam (frame/ChromeSeam.tsx) draws the result.
import { CHROME_TICK_MS } from "@mini/types/shellKeys";

/** Seconds of sustained activity before the band steps aside; 0 is Never. */
export const SETTLE_CHOICES = [0, 8, 20, 60] as const;
export type SettleAfter = (typeof SETTLE_CHOICES)[number];
export const isSettleAfter = (v: unknown): v is SettleAfter => typeof v === "number" && (SETTLE_CHOICES as readonly number[]).includes(v);

/** "Never", "After 8 s", "After 20 s", "After 1 min". */
export function settleLabel(s: SettleAfter): string {
  if (s === 0) return "Never";
  return s < 60 ? `After ${s} s` : `After ${s / 60} min`;
}
/** The same as a phrase inside a sentence: "never", "after 8 s of work". */
export function settlePhrase(s: SettleAfter): string {
  return s === 0 ? "never" : `${settleLabel(s).toLowerCase()} of typing or reading`;
}

/** What the store hears: typing or reading in a pane. One message is one second of it (`CHROME_TICK_MS`). */
export type BusyKind = "type" | "read";

/**
 * The longest pause that still counts as the same stretch of work. Typing pauses briefly; reading pauses for as long as a
 * screen takes to read, so it gets more room. A longer pause starts the count again.
 */
export const BREAK_MS: Record<BusyKind, number> = { type: 5_000, read: 15_000 };

/** The current stretch of work in the focused pane. */
export interface BusyRun { pane: string; start: number; last: number }

/** The run after one more second of activity in `pane` at `at`: the same run if it is the same pane and the pause was short. */
export function stepRun(run: BusyRun | null, pane: string, kind: BusyKind, at: number): BusyRun {
  if (run && run.pane === pane && at >= run.last && at - run.last <= BREAK_MS[kind]) return { pane, start: run.start, last: at };
  return { pane, start: at, last: at };
}

/** How long the run has been going, in ms: the first second counts as a second. */
export const runMs = (run: BusyRun | null): number => (run ? run.last - run.start + CHROME_TICK_MS : 0);

/** Whether a run is long enough for the band to step aside at the pane's pace. Never (0) never settles. */
export const shouldSettle = (run: BusyRun | null, after: SettleAfter): boolean => after > 0 && runMs(run) >= after * 1000;

/** The share of the way to settling, 0 to 1 (0 for Never). */
export const settleProgress = (run: BusyRun | null, after: SettleAfter): number => (after > 0 ? Math.min(1, runMs(run) / (after * 1000)) : 0);

// ---------------------------------------------------------------- the ways back

/** What brought the band back. Every way but the pointer at the top edge works with no hover. */
export type BackHow = "grip" | "swipe" | "top" | "f6" | "alt" | "focus" | "never" | "needs" | "command" | "off";

/** How far a pointer drags down on the grip before it counts as a swipe, in CSS px. */
export const SWIPE_PX = 14;
/** How close to the window's top edge the pointer brings the band back, in CSS px (the seam's own height). */
export const TOP_EDGE_PX = 6;

// ---------------------------------------------------------------- the per-pane setting, on this device

export const PREFS_KEY = "mini.chromeond.v1";
/** The most panes remembered; the ones set longest ago go first. */
export const PREFS_MAX = 200;

/** Each pane's choice and when it was set (for the cap). A pane with no entry is Never. */
export interface ChromePrefs { panes: Record<string, { after: SettleAfter; at: number }> }
export const emptyPrefs: ChromePrefs = { panes: {} };

/** Read what was stored; anything that is not a choice is left out, so a bad value never makes the band jumpy. */
export function parsePrefs(raw: string | null): ChromePrefs {
  if (!raw) return emptyPrefs;
  let v: unknown;
  try { v = JSON.parse(raw); } catch { return emptyPrefs; }
  const panes = (v as { panes?: unknown } | null)?.panes;
  if (!panes || typeof panes !== "object" || Array.isArray(panes)) return emptyPrefs;
  const out: ChromePrefs["panes"] = {};
  for (const [id, e] of Object.entries(panes as Record<string, unknown>)) {
    const after = (e as { after?: unknown } | null)?.after;
    const at = (e as { at?: unknown } | null)?.at;
    if (id && isSettleAfter(after) && after > 0) out[id] = { after, at: typeof at === "number" && Number.isFinite(at) ? at : 0 };
  }
  return { panes: out };
}

/** A pane's choice. */
export const afterFor = (prefs: ChromePrefs, pane: string | null | undefined): SettleAfter => (pane ? prefs.panes[pane]?.after ?? 0 : 0);

/** The prefs with one pane's choice set; Never takes the entry out. Capped at `PREFS_MAX`, dropping the oldest. */
export function withChoice(prefs: ChromePrefs, pane: string, after: SettleAfter, at: number): ChromePrefs {
  const panes = { ...prefs.panes };
  delete panes[pane];
  if (after > 0) panes[pane] = { after, at };
  const ids = Object.keys(panes);
  if (ids.length > PREFS_MAX) {
    ids.sort((a, b) => (panes[a]?.at ?? 0) - (panes[b]?.at ?? 0));
    for (const id of ids.slice(0, ids.length - PREFS_MAX)) delete panes[id];
  }
  return { panes };
}

/** What the person reads after setting a pane. */
export function choiceWords(paneName: string, after: SettleAfter): string {
  return after === 0
    ? `${paneName}: the top bar stays.`
    : `${paneName}: the top bar hides ${settlePhrase(after)}. The window's buttons stay.`;
}
