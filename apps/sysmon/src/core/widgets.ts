// The Dashboard widgets (CONTRACT § 3.7). Pure functions from host.metrics answers to WidgetData; the worker only fetches.
import type { MetricsHistory, MetricsSnapshot, WidgetData } from "./types";
import { appName, bytes, clock, cpu as pct } from "./format";
import { groupName } from "./model";

const OPEN = { app: "dev.mini.sysmon", view: "diagnostics" };

/** CPU over the last minutes as an area chart; memory and disk in the subtitle (one axis only: they have other units). */
export function summaryWidget(snap: MetricsSnapshot, hist: MetricsHistory): WidgetData {
  const points = hist.samples.slice(-60).map((p) => [clock(p.t), p.cpu] as [string, number]);
  return {
    kind: "chart", chart: "area", title: "System use", updatedAt: snap.t,
    // What the top bar shows when this widget is placed there (AK8): one short string, never a guess at anything private.
    glance: { text: `CPU ${pct(snap.totals.cpu)}`, icon: "cpu" },
    subtitle: `Mini: ${pct(snap.totals.cpu)} CPU · ${bytes(snap.totals.rssBytes)} memory · ${snap.disk.scannedAt ? `${bytes(snap.disk.totalBytes)} on disk` : "disk measuring"}`,
    series: [{ name: "Processor use (% of one core)", points: points.length >= 2 ? points : [[clock(snap.t), snap.totals.cpu], [clock(snap.t + 1), snap.totals.cpu]] }],
    footer: { text: "Open diagnostics", open: OPEN },
  };
}

/** The parts of Mini that hold the most memory. */
export function groupsWidget(snap: MetricsSnapshot): WidgetData {
  const top = [...snap.groups].sort((a, b) => b.rssBytes - a.rssBytes).slice(0, 5);
  return {
    kind: "list", title: "Biggest users", subtitle: `${bytes(snap.totals.rssBytes)} of memory in all`, updatedAt: snap.t,
    items: top.map((g) => ({ id: g.id, title: groupName(g, appName), subtitle: `${pct(g.cpu)} CPU · ${g.processes} ${g.processes === 1 ? "process" : "processes"}`, badge: bytes(g.rssBytes), open: OPEN })),
    footer: { text: "Open diagnostics", open: OPEN },
  };
}
