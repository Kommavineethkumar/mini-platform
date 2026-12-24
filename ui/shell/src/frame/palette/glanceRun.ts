// What Return does on a row of the launcher's answer about the days ahead that is not a found thing (palette/glance.ts): opens
// Schedule on that day, joins the call, or offers to take a reminder off. Written against a few callbacks, so the palette in the
// window and the floating one share it.
import { SCHEDULE_APP, dayKey } from "../../state/dayGlance";
import type { CrossHit } from "../../state/crossSearch";
import type { Place } from "../picker/Place";
import type { GlanceData } from "./glance";

export const REMINDER_REMOVE = "platform.reminder.remove.v1";
export interface GlanceRunDeps {
  open: (appId: string, params: Record<string, unknown>) => void;
  join: (h: CrossHit) => void;
  push: (p: Place) => void;
  /** Run an app's action as the person; `said` is what the toast says then. */
  invoke: (action: string, input: Record<string, unknown>, said: string) => void;
}

export function runGlance(d: GlanceData, deps: GlanceRunDeps, now = Date.now()): void {
  switch (d.glance) {
    // Schedule reads the day only when it was asked for just now, since a restored window brings its old question back.
    case "sum": case "gap": if (d.open) deps.open(d.open.appId, d.open.day !== null && d.open.appId === SCHEDULE_APP ? { day: dayKey(d.open.day), at: now } : {}); return;
    case "join": deps.join(d.join); return;
    case "reminder": deps.push({ kind: "ask", title: "Reminder", icon: "bell", sentence: d.sentence, submit: "Take it off", done: () => deps.invoke(REMINDER_REMOVE, { id: d.ref }, "Took the reminder off.") });
  }
}
