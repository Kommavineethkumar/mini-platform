// How long an access is allowed for, and what an app really used lately, in words (docs/CONTRACT.md § 3.22). No DOM, no host.
import { signal } from "@preact/signals";
import type { AppAccessUse } from "../../api/client";

/** "Choose for how long…" on an app's ask: its page opens with Allow up for this. Set by the shell only and taken once; it is no param of
 *  the page, so no app can open Allow by a link. */
export const howLongAsked = signal<{ appId: string; id: string } | null>(null);

export type HowLong = "once" | "hour" | "day" | "week" | "always";
const HOUR = 3_600_000, DAY = 24 * HOUR;
const MS: Partial<Record<HowLong, number>> = { hour: HOUR, day: DAY, week: 7 * DAY };
/** What can be allowed for one call. The host's list (access.rs `ONCE`) decides; this one only offers. */
const ONCE = new Set(["host.fs", "host.git", "net.fetch", "host.metrics", "system.read", "activity.read", "web.pdf"]);
/** Alerts are one answer, with no end. */
const ONLY_ALWAYS = new Set(["topbar.activities"]);

export const howLongChoices = (id: string): { id: HowLong; label: string }[] => ONLY_ALWAYS.has(id) ? [{ id: "always", label: "Until I take it back" }] : [
  ...(ONCE.has(id) ? [{ id: "once" as const, label: "Next time only" }] : []),
  { id: "hour", label: "1 hour" }, { id: "day", label: "1 day" }, { id: "week", label: "1 week" }, { id: "always", label: "Until I take it back" },
];
/** What the host is sent for a choice. */
export const allowedFor = (how: HowLong): { forMs?: number; once?: true } => how === "once" ? { once: true } : MS[how] ? { forMs: MS[how] } : {};

export function howLongLine(how: HowLong, full = false, now = Date.now()): string {
  if (how === "always") return "It stays allowed until you take it back.";
  if (how === "once") return full ? "Its next use goes through, then it is off again. The yes waits 10 minutes." : "for its next use";
  const at = new Date(now + (MS[how] ?? 0)), time = at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const when = how === "hour" ? time : `${at.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" })}, ${time}`;
  return full ? `It ends by itself: ${when}.` : `until ${when}`;
}

/** "just now", "12 min ago", "3 h ago", "yesterday", "5 days ago". */
export function agoWords(at: number, now = Date.now()): string {
  const min = Math.max(0, Math.floor((now - at) / 60_000));
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  if (min < 24 * 60) return `${Math.floor(min / 60)} h ago`;
  const days = Math.floor(min / (24 * 60));
  return days === 1 ? "yesterday" : `${days} days ago`;
}
export const timesWords = (n: number): string => (n === 1 ? "once" : n === 2 ? "twice" : `${n.toLocaleString()} times`);

/** The most used first, only of what the app's page lists. */
export const usedFirst = (uses: readonly AppAccessUse[], asks: readonly string[]): AppAccessUse[] =>
  uses.filter((u) => asks.includes(u.capability) && u.month > 0).sort((a, b) => b.last - a.last);
