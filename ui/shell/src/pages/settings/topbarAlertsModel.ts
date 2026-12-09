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
