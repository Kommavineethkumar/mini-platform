// Rows for Settings > Diagnostics > Widgets: paused first (they need the person), then the most expensive.
import type { WidgetUsage, WidgetUsageRow } from "@mini/types";

export function usageRows(u: WidgetUsage | undefined): WidgetUsageRow[] {
  const rank = (r: WidgetUsageRow) => (r.status === "paused" ? 0 : r.status === "error" ? 1 : r.throttled ? 2 : 3);
  return [...(u?.widgets ?? [])].sort((a, b) => rank(a) - rank(b) || b.cpuAvgMs - a.cpuAvgMs || a.title.localeCompare(b.title));
}
