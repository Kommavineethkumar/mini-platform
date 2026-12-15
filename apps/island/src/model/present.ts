// What the Island app shows, as pure functions (no DOM): which entries are visible, what a pill says, how big the dock is, which
// view mode a voice session needs. The shell has already ordered the list (priority, running before ended, earlier first).
import { DEFAULT_VISIBLE, KIND_ICON, compactText } from "@mini/sdk/activities";
import type { PresentedActivity } from "@mini/sdk/island";
import type { IslandMode } from "@mini/sdk";

/** The activity Voice keeps up for its own session; the voice surface replaces it while Voice is connected. */
export const VOICE_KEY = "dev.mini.voice/voice.session";
export const MAX_VISIBLE_LIMIT = 5;

export function clampVisible(v: unknown): number {
  const n = typeof v === "number" && Number.isFinite(v) ? Math.floor(v) : DEFAULT_VISIBLE;
  return Math.max(1, Math.min(MAX_VISIBLE_LIMIT, n));
}

export interface Split { shown: PresentedActivity[]; more: number; all: PresentedActivity[] }
/** The first `max` entries, and how many are behind "+n". With Voice connected its own entry is left out (the surface shows it). */
export function split(items: readonly PresentedActivity[], max: number, voiceUp: boolean): Split {
  const all = voiceUp ? items.filter((a) => a.key !== VOICE_KEY) : [...items];
  const n = clampVisible(max);
  return { shown: all.slice(0, n), more: Math.max(0, all.length - n), all };
}

export const iconFor = (a: PresentedActivity): string => a.compact?.icon ?? a.icon ?? KIND_ICON[a.kind];

export interface Pill { title: string; trailing: string; progress?: number; tint: string; ended: boolean; stale: boolean; live: boolean; urgent: boolean }
export function pill(a: PresentedActivity, now: number): Pill {
  const ended = a.endedAt !== undefined;
  return {
    title: a.title,
    trailing: ended || a.stale ? "" : compactText(a as never, now),
    ...(a.progress !== undefined && !ended ? { progress: a.progress } : {}),
    tint: (a.compact?.tint ?? a.tint ?? (ended ? "ok" : "agent")),
    ended, stale: a.stale, live: !ended && !a.stale, urgent: a.priority === "urgent",
  };
}

/** True when the pill's text is just its progress as a percentage, so the line drawing the same progress would say it twice. */
export const percentOnly = (p: Pill): boolean => p.progress !== undefined && p.trailing === `${Math.round(p.progress * 100)}%`;

/** The card row's end text: "Out of date", a countdown or "3 of 9"; nothing for a bare percentage (the row's bar shows it). */
export const rowEnd = (p: Pill): string => (p.stale ? "Out of date" : p.progress !== undefined && (percentOnly(p) || !p.trailing) ? "" : p.trailing);

/** How many card rows show before a "Show n more" row. */
export const CARD_ROWS = 6;
/** The card's rows: the first `CARD_ROWS` unless the person asked for all, and how many are left behind "Show n more". */
export function cardRows<T>(all: readonly T[], showAll: boolean): { rows: T[]; hidden: number } {
  if (showAll) return { rows: [...all], hidden: 0 };
  return { rows: all.slice(0, CARD_ROWS), hidden: Math.max(0, all.length - CARD_ROWS) };
}

/** Text for screen readers: what it is, who owns it, how far along. */
export function describe(a: PresentedActivity, now: number): string {
  const p = pill(a, now);
  return [a.appName, p.title, a.subtitle, p.progress !== undefined ? `${Math.round(p.progress * 100)} percent` : "", p.trailing, a.stale ? "out of date" : "", p.ended ? "finished" : ""].filter(Boolean).join(", ");
}

/** True when something on screen changes with the clock (a countdown, an elapsed time), so a one-second tick is worth it. */
export const needsTick = (items: readonly PresentedActivity[]): boolean => items.some((a) => !a.endedAt && !a.stale && (a.endsAt !== undefined || ((a.kind === "timer" || a.kind === "recording" || a.kind === "call") && a.startedAt !== undefined)));

export const DOCK = { minW: 140, maxW: 560, pillH: 30, cardW: 420, maxH: 440 } as const;
/** The size to ask the shell for: the measured content, within what the shell allows. 0×0 when there is nothing to show. */
export function dockSize(w: number, h: number): { w: number; h: number } {
  if (!(w > 0) || !(h > 0)) return { w: 0, h: 0 };
  return { w: Math.max(DOCK.minW, Math.min(DOCK.maxW, Math.ceil(w))), h: Math.min(DOCK.maxH, Math.ceil(h)) };
}

/**
 * The mode a voice session needs now, or null to leave it. A session opens the bar; the stage, once the person chose it, stays until
 * they fold it back or the session ends. Without Voice connected the island is at rest.
 */
export function wantedMode(current: IslandMode, sessionOpen: boolean, voiceUp: boolean): IslandMode | null {
  if (voiceUp && sessionOpen) return current === "rest" ? "bar" : null;
  return current === "rest" ? null : "rest";
}

/** What Esc does while the shell hands it over: fold the stage back first, then end the session. */
export function escapeAction(mode: IslandMode, sessionOpen: boolean): "fold" | "end" | null {
  if (mode === "stage") return "fold";
  return sessionOpen ? "end" : null;
}
