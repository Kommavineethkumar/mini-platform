// Settings › Notifications › Alerts in the top bar: pure helpers for TopbarAlerts.tsx.
import type { ActivityRow } from "../../state/proactiveModel";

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
