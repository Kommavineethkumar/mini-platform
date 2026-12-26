// Turning the notifications of several apps on or off at once, and putting them back (pure, unit tested): Settings › Notifications.
import { appsPatch, type AppChoice, type AppRow } from "../../state/notificationsLogic";

/** The apps among `rows` that a press on "Turn all on" or "Turn all off" would change. */
export const toChange = (rows: readonly AppRow[], on: boolean): string[] => rows.filter((r) => r.enabled !== on).map((r) => r.appId);

/** The `notifications.apps` object with `ids` switched on or off. What was chosen for their details stays. */
export const switchApps = (current: Record<string, AppChoice>, ids: readonly string[], on: boolean): Record<string, AppChoice> =>
  ids.reduce((all, id) => appsPatch(all, id, { enabled: on }), current);

/** The same object with `ids` as they were in `was`, and every other choice made since left alone. */
export const switchBack = (current: Record<string, AppChoice>, was: Record<string, AppChoice>, ids: readonly string[]): Record<string, AppChoice> =>
  ids.reduce((all, id) => appsPatch(all, id, { enabled: was[id]?.enabled }), current);

export const switchedLine = (count: number, on: boolean): string => `Notifications from ${count} ${count === 1 ? "app" : "apps"} are ${on ? "on" : "off"}.`;
