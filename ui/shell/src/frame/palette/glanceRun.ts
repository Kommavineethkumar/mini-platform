// What Return does on a row of the launcher's answer about the days ahead that is not a found thing (palette/glance.ts): opens
// Schedule on that day or a date in its own app, or joins the call. A reminder's row is reminders.ts's. Written against a few callbacks, so the palette in
// the window and the floating one share it.
import { SCHEDULE_APP, dayKey } from "../../state/dayGlance";
import type { CrossHit } from "../../state/crossSearch";
import type { GlanceData } from "./glance";

export interface GlanceRunDeps {
  open: (appId: string, params: Record<string, unknown>) => void;
  join: (h: CrossHit) => void;
}

export function runGlance(d: GlanceData, deps: GlanceRunDeps, now = Date.now()): void {
  switch (d.glance) {
    // Schedule reads the day only when it was asked for just now, since a restored window brings its old question back.
    case "sum": case "gap": if (d.open) deps.open(d.open.appId, d.open.day !== null && d.open.appId === SCHEDULE_APP ? { day: dayKey(d.open.day), at: now } : {}); return;
    case "date": deps.open(d.open.appId, d.open.params); return;
    case "join": deps.join(d.join); return;
    case "reminder": return;
  }
}
