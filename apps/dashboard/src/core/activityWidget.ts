// The "Recent activity" widget the Dashboard offers to other places (AK8): real rows from the host's activity log, as WidgetData.
// The worker reads them with `activity.read`; this file only shapes them. Placed in the sidebar (the Dashboard has its own, built-in one).
import { activityTitle, parseActivity } from "../client";
import type { WidgetData } from "./types";

/** `rows` is whatever `activity.read` list returned (an array, or `{items}` / `{events}`). */
export function activityWidget(rows: unknown, limit = 5, now = Date.now()): WidgetData {
  const list = Array.isArray(rows) ? rows : (rows as { items?: unknown; events?: unknown } | null)?.items ?? (rows as { events?: unknown } | null)?.events ?? [];
  const all = parseActivity(list).filter((r) => r.kind !== "heartbeat"), items = all.slice(0, Math.max(1, Math.min(20, limit)));
  if (!items.length) return { kind: "empty", title: "Recent activity", updatedAt: now, empty: { text: "Nothing has happened yet.", icon: "history" } };
  // How many rows there are says nothing ("5 latest"): no figure, and words only when something went wrong today.
  const midnight = new Date(now).setHours(0, 0, 0, 0), failed = all.filter((r) => r.result === "error" && r.at >= midnight).length;
  return {
    kind: "list", title: "Recent activity", updatedAt: now, value: "", ...(failed ? { subtitle: `${failed} failed today` } : {}),
    items: items.map((r) => ({ id: r.id, title: activityTitle(r), time: r.at, icon: r.result === "ok" ? "history" : "warn", ...(r.result === "ok" ? {} : { tint: "warn" as const }), private: true, open: { app: "core", view: "activity", params: { id: r.id } } })),
    footer: { text: "All activity", open: { app: "core", view: "activity" } },
  };
}
