// Settings › Notifications › Alerts in the top bar: pure helpers for TopbarAlerts.tsx.
import { ALERTS_KEY, alertsOf, NO_PREFS, patchApp, type ActivityRow, type AppAlerts } from "../../state/proactiveModel";

/**
 * What a trigger row is called. An activity's title is the alert's own title template ("{title} ended"), filled in from the
 * event when it shows; with a placeholder still in it, the row is named after the activity's id ("session-failed" → "Session
 * failed") so two templates that read the same stay apart.
 */
export function activityLabel(x: Pick<ActivityRow, "id" | "title">): string {
  if (x.title.trim() && !/\{[^}]*\}/.test(x.title)) return x.title;
  const words = x.id.replace(/[._-]+/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : x.title.replace(/\{[^}]*\}\s*/g, "").trim() || "Alert";
}

const every = (n: number, one: string, many: string): string => (n === 1 ? `once ${one}` : `once every ${n} ${many}`);

/**
 * The line under an alert: how often it can show at most, and its priority when it is not the ordinary one. The rule itself
 * ("when its routine … runs") names ids, so it stays in the row's tooltip.
 */
export function triggerLine(minIntervalSec: number, priority?: string): string {
  const s = Math.max(1, Math.round(minIntervalSec));
  const gap = s >= 3600 ? every(Math.round(s / 3600), "an hour", "hours") : s >= 60 ? every(Math.round(s / 60), "a minute", "minutes") : every(s, "a second", "seconds");
  return `Shows at most ${gap}${priority === "urgent" ? " · Urgent" : priority === "high" ? " · High priority" : ""}`;
}

// Several apps at once: "Turn all off" mutes them, "Turn all on" takes the mute away. What was chosen for single alerts stays.

/** The apps among `apps` that a press would change. An app you did not allow when you added it cannot be turned on here. */
export const alertsToChange = (apps: readonly { appId: string; consent: boolean; muted: boolean }[], on: boolean): string[] =>
  apps.filter((a) => a.consent && a.muted === on).map((a) => a.appId);

/** The `topbar.alerts` setting with each of `ids` muted or not, as `mutedOf` says. */
export const withMuted = (current: Record<string, AppAlerts>, ids: readonly string[], mutedOf: (id: string) => boolean): Record<string, AppAlerts> =>
  ids.reduce((all, id) => alertsOf({ [ALERTS_KEY]: patchApp(all, id, { muted: mutedOf(id) }) }), current);

/** The same setting with `ids` as they were in `was`, and every other choice made since left alone. */
export const muteBack = (current: Record<string, AppAlerts>, was: Record<string, AppAlerts>, ids: readonly string[]): Record<string, AppAlerts> =>
  withMuted(current, ids, (id) => (was[id] ?? NO_PREFS).muted);

export const alertsLine = (count: number, on: boolean): string => `Top bar alerts from ${count} ${count === 1 ? "app" : "apps"} are ${on ? "on" : "off"}.`;
