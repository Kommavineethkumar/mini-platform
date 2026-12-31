// The Dashboard widgets (CONTRACT § 3.7). Pure functions from host.metrics answers to WidgetData; the worker only fetches.
import type { MetricsHistory, MetricsSnapshot, WidgetData } from "./types";
import { ago, appName, bytes, cpu as pct } from "./format";
import { CHART_MS, groupName } from "./model";
import { loadStatus } from "./status";
import { SHOW_CACHES } from "./showCaches";

const OPEN = { app: "dev.mini.sysmon", view: "diagnostics" };
/** Less than this is not worth a person's time: the caches fill again as they browse. */
export const CACHES_WORTH = 200 * 1024 * 1024;

/**
 * How Mini is doing, in words, over the processor's last minutes as an area chart; memory and disk in the subtitle (one axis only:
 * they have other units). When the caches have grown, the last line opens Diagnostics on its own question about clearing them:
 * nothing is deleted from the widget, because what was freed, and what a running browser kept, is only known afterwards.
 */
export function summaryWidget(snap: MetricsSnapshot, hist: MetricsHistory): WidgetData {
  // How long ago, not the time of day: the worker that writes this does not know the reader's clock.
  const when = (t: number) => (t >= snap.t ? "now" : ago(t, snap.t));
  // The host's history can begin hours ago, when somebody last looked: those readings are not the last minutes this chart is about.
  const points = hist.samples.filter((p) => p.t > snap.t - CHART_MS).slice(-60).map((p) => [when(p.t), p.cpu] as [string, number]);
  const status = loadStatus(snap);
  const free = snap.disk.scannedAt ? snap.disk.categories.find((c) => c.id === "caches" && c.clearable)?.clearableBytes ?? 0 : 0;
  return {
    kind: "chart", chart: "area", title: "System use", updatedAt: snap.t,
    // What the top bar shows when this widget is placed there (AK8): one short string, never a guess at anything private.
    glance: { text: `${status.busy ? "Busy, " : ""}CPU ${pct(snap.totals.cpu)}`, icon: "cpu", ...(status.busy ? { tint: "warn" as const } : {}) },
    subtitle: `${status.label} · ${bytes(snap.totals.rssBytes)} memory · ${snap.disk.scannedAt ? `${bytes(snap.disk.totalBytes)} on disk` : "disk measuring"}`,
    value: Math.round(snap.totals.cpu * 10) / 10, unit: "%", caption: status.busy ? status.why : status.label,
    series: [{ name: "Processor use", points: points.length >= 2 ? points : [["just now", snap.totals.cpu], ["now", snap.totals.cpu]] }],
    footer: free >= CACHES_WORTH ? { text: `Free up ${bytes(free)} of disk`, open: { ...OPEN, params: SHOW_CACHES } } : { text: "Open diagnostics", open: OPEN },
  };
}

/** The parts of Mini that hold the most memory. */
export function groupsWidget(snap: MetricsSnapshot): WidgetData {
  const top = [...snap.groups].sort((a, b) => b.rssBytes - a.rssBytes).slice(0, 5);
  // "316 MB": the figure and its unit stand apart, so the card leads with the memory and not with how many parts are listed.
  const [total = "0", unit = ""] = bytes(snap.totals.rssBytes).split(" ");
  return {
    kind: "list", title: "Memory use", value: total, unit: `${unit} in use`, updatedAt: snap.t,
    items: top.map((g) => ({ id: g.id, title: groupName(g, appName), subtitle: `${pct(g.cpu)} processor`, badge: bytes(g.rssBytes), icon: "cpu", open: OPEN })),
    footer: { text: "Open diagnostics", open: OPEN },
  };
}
