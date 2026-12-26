// The "Recent activity" widget the Dashboard offers to other places (AK8): real rows from the host's activity log, as WidgetData.
// The worker reads them with `activity.read`; core/recent.ts picks and words them. Other apps may ask for this one, so it names no
// note, task or page: the Dashboard's own Recent activity does. Placed in the sidebar (the Dashboard has its own, built-in one).
import { parseActivity, type ActivityRow } from "../client";
import { recentRows } from "./recent";
import type { WidgetData } from "./types";

/** `rows` is whatever `activity.read` list returned (an array, or `{items}` / `{events}`). */
export function activityWidget(rows: unknown, limit = 5, now = Date.now()): WidgetData {
  const list = Array.isArray(rows) ? rows : (rows as { items?: unknown; events?: unknown } | null)?.items ?? (rows as { events?: unknown } | null)?.events ?? [];
  return activityData(parseActivity(list), limit, now);
}

/** The same from rows that were read already (startPublisher.ts). A press opens the row in Activity: the ids it holds are not handed on. */
export function activityData(rows: readonly ActivityRow[], limit = 5, now = Date.now()): WidgetData {
  const items = recentRows(rows, [], new Map(), now).slice(0, Math.max(1, Math.min(20, limit)));
  if (!items.length) return { kind: "empty", title: "Recent activity", updatedAt: now, empty: { text: "Nothing has happened yet.", icon: "history" } };
  // How many rows there are says nothing ("5 latest"): no figure, and words only when something went wrong today.
  const midnight = new Date(now).setHours(0, 0, 0, 0), failed = rows.filter((r) => r.kind !== "heartbeat" && r.result === "error" && r.at >= midnight).length;
  return {
    kind: "list", title: "Recent activity", updatedAt: now, value: "", ...(failed ? { subtitle: `${failed} failed today` } : {}),
    items: items.map((r) => ({ id: r.id, title: r.title, subtitle: r.what, time: r.at, icon: r.bad ? "warn" : "history", ...(r.bad ? { tint: "warn" as const } : {}), private: true, open: { app: "core", view: "activity", params: { id: r.id } } })),
    footer: { text: "All activity", open: { app: "core", view: "activity" } },
  };
}
