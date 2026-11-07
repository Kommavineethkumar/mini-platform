// Snooze presets. "Tonight", "Tomorrow" and "Next week" are computed in the person's local time.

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
