// When a snoozed tab comes back: the presets ("Tonight", "Tomorrow" and "Next week", in the person's local time), a time they picked,
// and a rule for a page that comes back again and again (@mini/types/snoozeRepeat). Pure.
//
// What brings a tab back is a time and nothing else here. A tab that waits for its page to change has a time too, the latest it stays
// away; what brings it back sooner is in core/snoozeChange.ts.
import { dayOf, momentOf, nextRepeat, sameRepeat, type SnoozeRepeat } from "@mini/types/snoozeRepeat";
import type { SnoozeChange } from "./snoozeChange";
import type { Tab } from "./types";

/** "When it changes": how the choice and a tab that waits are named, everywhere. */
export const WHEN_CHANGED = "When it changes";

export type SnoozePreset = "tonight" | "tomorrow" | "nextweek";

export const SNOOZE_PRESETS: { id: SnoozePreset; label: string }[] = [
  { id: "tonight", label: "Tonight" },
  { id: "tomorrow", label: "Tomorrow" },
  { id: "nextweek", label: "Next week" },
];

const at = (base: Date, dayOffset: number, hour: number, minute = 0) => {
  const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() + dayOffset, hour, minute, 0, 0);
  return d.getTime();
};

/**
 * When a snoozed tab comes back.
 * - tonight: 19:00 today; from 17:00 on, three hours from now; past 21:00 it means tomorrow 09:00 (there is no "tonight" left).
 * - tomorrow: 09:00 the next day.
 * - nextweek: 09:00 the coming Monday (a Monday asks for the Monday after).
 */
export function snoozeTime(preset: SnoozePreset, now = Date.now()): number {
  const d = new Date(now);
  switch (preset) {
    case "tonight": {
      const evening = at(d, 0, 19);
      if (now < at(d, 0, 17)) return evening;
      const later = now + 3 * 3_600_000;
      return later <= at(d, 0, 23, 30) && now < at(d, 0, 21) ? Math.max(later, evening) : at(d, 1, 9);
    }
    case "tomorrow":
      return at(d, 1, 9);
    case "nextweek": {
      const dow = d.getDay(); // 0 = Sunday
      const ahead = ((8 - dow) % 7) || 7;
      return at(d, ahead, 9);
    }
  }
}

export const isPreset = (v: unknown): v is SnoozePreset => v === "tonight" || v === "tomorrow" || v === "nextweek";

/** A snooze time the sidebar sent: a finite ms timestamp, in the future, within a year. */
export function validSnoozeUntil(until: unknown, now = Date.now()): number | null {
  if (typeof until !== "number" || !Number.isFinite(until)) return null;
  if (until <= now + 1000 || until > now + 366 * 86_400_000) return null;
  return Math.round(until);
}

/** "Tonight 7:00 PM", "Tomorrow 9:00 AM", "Mon 9:00 AM", "Nov 20 9:00 AM": short label for when a tab returns. */
export function snoozeLabel(until: number, now = Date.now()): string {
  const d = new Date(until), n = new Date(now);
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const days = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() - new Date(n.getFullYear(), n.getMonth(), n.getDate()).getTime()) / 86_400_000);
  if (days <= 0) return d.getHours() >= 17 ? `Tonight ${time}` : `Today ${time}`;
  if (days === 1) return `Tomorrow ${time}`;
  if (days < 7) return `${d.toLocaleDateString([], { weekday: "short" })} ${time}`;
  return `${d.toLocaleDateString([], { month: "short", day: "numeric" })} ${time}`;
}

// ---------------------------------------------------------------- a snooze on a tab, and one that repeats

/** What a snooze puts on a tab. */
export interface SnoozeState { snoozedUntil: number | null; snoozeRepeat?: SnoozeRepeat; snoozeDay?: string; snoozeChange?: SnoozeChange }

export const snoozeStateOf = (t: Pick<Tab, "snoozedUntil" | "snoozeRepeat" | "snoozeDay" | "snoozeChange">): SnoozeState =>
  ({ snoozedUntil: t.snoozedUntil ?? null, snoozeRepeat: t.snoozeRepeat ?? undefined, snoozeDay: t.snoozeDay, snoozeChange: t.snoozeChange });

export const sameSnoozeState = (a: SnoozeState, b: SnoozeState): boolean =>
  a.snoozedUntil === b.snoozedUntil && a.snoozeDay === b.snoozeDay && a.snoozeChange?.since === b.snoozeChange?.since && sameRepeat(a.snoozeRepeat, b.snoozeRepeat);

/**
 * A tab's snooze until `until`. `repeat` is a new rule or null for none; left out, the tab keeps the one it has, so a page that comes
 * back every weekday and is put off until tonight is there again tomorrow. A private tab never repeats. The day is kept beside a
 * return at the rule's own time, so that it can be worked out again where the person is by then.
 */
export function snoozeStateFor(t: Pick<Tab, "private" | "snoozeRepeat" | "snoozeDay">, until: number, repeat?: SnoozeRepeat | null): SnoozeState {
  const rule = t.private ? undefined : (repeat === undefined ? t.snoozeRepeat : repeat) ?? undefined;
  if (!rule && !t.snoozeRepeat && !t.snoozeDay) return { snoozedUntil: until };
  const day = dayOf(until);
  return { snoozedUntil: until, snoozeRepeat: rule, snoozeDay: rule && momentOf(day, rule.at) === until ? day : undefined };
}

/** The fields of a snooze that go when the tab is back, for any reason. */
export const awake = (t: Pick<Tab, "snoozeDay" | "snoozeChange">): Pick<Tab, "snoozedUntil" | "snoozeDay" | "snoozeChange"> =>
  ({ snoozedUntil: null, ...(t.snoozeDay ? { snoozeDay: undefined } : {}), ...(t.snoozeChange ? { snoozeChange: undefined } : {}) });

/** When a snoozed tab comes back by the clock where the person is now; null when it is not snoozed. */
export function returnsAt(t: Pick<Tab, "snoozedUntil" | "snoozeRepeat" | "snoozeDay">): number | null {
  if (!t.snoozedUntil) return null;
  return (t.snoozeRepeat && t.snoozeDay ? momentOf(t.snoozeDay, t.snoozeRepeat.at) : null) ?? t.snoozedUntil;
}

/** When an open tab that repeats comes back once it is closed; null for any other, which closes for good. */
export const nextReturn = (t: Pick<Tab, "private" | "agent" | "peek" | "snoozedUntil" | "snoozeRepeat">, now: number): number | null =>
  t.snoozeRepeat && !t.snoozedUntil && !t.private && !t.agent && !t.peek ? nextRepeat(t.snoozeRepeat, now) : null;

/** Tabs that closing many at once leaves alone: they have a time to come back at. */
export const keepsTime = (t: Pick<Tab, "snoozedUntil" | "snoozeRepeat">): boolean => !!t.snoozedUntil || !!t.snoozeRepeat;

/** One line for every tab that came back together: "News is back", "News and 2 more tabs are back". */
export function backWords(names: readonly string[]): string {
  const first = (names[0] ?? "").slice(0, 40), more = names.length - 1;
  return more > 0 ? `${first} and ${more} more ${more === 1 ? "tab" : "tabs"} are back` : `${first} is back`;
}
