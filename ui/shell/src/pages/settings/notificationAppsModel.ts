// Settings › Notifications › What each app may show: one row for an app out of the two places its choices are kept, the
// notifications on this computer (`notifications.apps`) and the alerts in the top bar (`topbar.alerts`). Pure, unit tested.
import { appRowLine, type AppRow } from "../../state/notificationsLogic";
import type { AppRow as AlertApp } from "../../state/proactiveModel";
import { droppedLine } from "../../state/proactiveModel";

/** An app with what it may show. `note` is left out where this Mini cannot notify; `alerts` for an app that never shows any. */
export interface NoticeApp { appId: string; name: string; category?: string; note?: AppRow; alerts?: AlertApp }

/** One row an app: those that can notify in their own order, then any that only show alerts in the top bar. */
export function noticeApps(notes: readonly AppRow[], alerts: readonly AlertApp[], categoryOf: (id: string) => string | undefined = () => undefined): NoticeApp[] {
  const byId = new Map(alerts.map((a) => [a.appId, a]));
  const both = notes.map((n): NoticeApp => ({ appId: n.appId, name: n.name, category: n.category, note: n, alerts: byId.get(n.appId) }));
  const seen = new Set(notes.map((n) => n.appId));
  return [...both, ...alerts.filter((a) => !seen.has(a.appId)).map((a) => ({ appId: a.appId, name: a.name, category: categoryOf(a.appId), alerts: a }))];
}

export const alertsOn = (a: NoticeApp): boolean => !!a.alerts && a.alerts.consent && !a.alerts.muted;
/** Something from this app may show, in either place. */
export const showsAnything = (a: NoticeApp): boolean => a.note?.enabled === true || alertsOn(a);

const alertsOff = (a: AlertApp): number => a.activities.reduce((n, x) => n + x.triggers.filter((t) => t.off).length, 0);
/** This app's alerts are not as they came, or Mini held some back: its row stays in sight in a long list. */
export const alertsChanged = (a: AlertApp): boolean => a.muted || (!a.urgent.builtIn && a.urgent.allowed) || alertsOff(a) > 0 || !!droppedLine(a.dropped);

/** What a row says under the app's name. The two switches say what is on; the line adds what they cannot. */
export function noticeLine(a: NoticeApp, on: boolean): string {
  const t = a.alerts;
  const off = t ? alertsOff(t) : 0;
  const more = !t ? "" : !t.consent ? "Top bar alerts were not allowed when you added it" : t.muted ? "" : t.live ? `${t.live} in the top bar now` : off ? `${off} top bar ${off === 1 ? "alert" : "alerts"} off` : "";
  const first = a.note ? appRowLine(a.note, on) : !t?.consent ? "" : t.muted ? "Off" : "Shows alerts in the top bar";
  return [first, more].filter(Boolean).join(" · ");
}
