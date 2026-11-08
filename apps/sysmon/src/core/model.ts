// What System Monitor does with host.metrics answers: keep a short history, give each process group a steady colour, and shape
// the sidebar rows. Pure (no DOM, no host): the view, the worker and the tests all use it.
import type { MetricsGroup, MetricsHistory, MetricsSnapshot, SidebarEntry } from "./types";
import { bytes, cpu as fmtCpu, plural } from "./format";
import { niceMax } from "./chart";

export interface Point { t: number; cpu: number; rss: number; g: Record<string, [number, number]> }
/** About five minutes at the host's poll hint of two seconds. */
export const HISTORY_CAP = 150;

export const pointOf = (s: MetricsSnapshot): Point => ({
  t: s.t, cpu: s.totals.cpu, rss: s.totals.rssBytes,
  g: Object.fromEntries(s.groups.map((g) => [g.id, [g.cpu, g.rssBytes] as [number, number]])),
});

/** Adds a sample. A cached answer (same time as the last one) adds nothing. */
export function append(hist: readonly Point[], s: MetricsSnapshot): Point[] {
  const last = hist[hist.length - 1];
  if (last && s.t <= last.t) return hist as Point[];
  return [...hist, pointOf(s)].slice(-HISTORY_CAP);
}

/** Merges the host's own history (so a view that has just opened is not empty) under what this view has seen. */
export function merge(local: readonly Point[], host: MetricsHistory | null | undefined): Point[] {
  const byT = new Map<number, Point>();
  for (const p of host?.samples ?? []) byT.set(p.t, { t: p.t, cpu: p.cpu, rss: p.rssBytes, g: p.g });
  for (const p of local) byT.set(p.t, p);
  return [...byT.values()].sort((a, b) => a.t - b.t).slice(-HISTORY_CAP);
}

// ---------------------------------------------------------------- colours

/** The categorical slots of the data-viz palette, by the order groups first appear. A group keeps its slot while the view lives. */
export const SLOT_COUNT = 5;
export class ColorMap {
  private slots = new Map<string, number>();
  /** 0 to SLOT_COUNT-1, or -1 when the group is folded into "Everything else". */
  slot(id: string): number {
    let s = this.slots.get(id);
    if (s === undefined) { s = this.slots.size < SLOT_COUNT ? this.slots.size : -1; this.slots.set(id, s); }
    return s;
  }
}

export interface Series { id: string; name: string; slot: number; values: (number | null)[]; current: number }

/**
 * Per-group series over the shared time axis. Groups get a colour slot in the order they appear (the host first); at most
 * SLOT_COUNT are drawn and the rest are summed into one grey "Everything else".
 */
export function seriesFor(hist: readonly Point[], snap: MetricsSnapshot, colors: ColorMap, metric: 0 | 1, name: (g: MetricsGroup) => string): Series[] {
  const order = [...snap.groups].sort((a, b) => (a.kind === "host" ? -1 : b.kind === "host" ? 1 : 0));
  const drawn: Series[] = [];
  const rest: (number | null)[] = hist.map(() => 0);
  let restNow = 0, restAny = false;
  for (const g of order) {
    const slot = colors.slot(g.id);
    const values = hist.map((p) => p.g[g.id]?.[metric] ?? null);
    const current = metric === 0 ? g.cpu : g.rssBytes;
    if (slot >= 0) { drawn.push({ id: g.id, name: name(g), slot, values, current }); continue; }
    restAny = true; restNow += current;
    values.forEach((v, i) => { rest[i] = (rest[i] ?? 0) + (v ?? 0); });
  }
  drawn.sort((a, b) => a.slot - b.slot);
  if (restAny) drawn.push({ id: "rest", name: "Everything else", slot: -1, values: rest, current: restNow });
  return drawn;
}

// ---------------------------------------------------------------- sidebar rows (CONTRACT § 3.4)

const SPARK_POINTS = 30;
/** Rows are kept in the same order as their `order`; ids never change, so a new publish updates them in place. */
export function sidebarEntries(snap: MetricsSnapshot, hist: readonly Point[], now: number): SidebarEntry[] {
  const tail = hist.slice(-SPARK_POINTS);
  const peak = (f: (p: Point) => number) => tail.reduce((m, p) => Math.max(m, f(p)), 0);
  const spark = (values: number[], max: number, tint: "accent" | "warn", label: string) => (values.length >= 2 ? { spark: { values, max, tint, label } } : {});
  const at = `Updated ${new Date(now).toLocaleTimeString()}. Numbers are fresh while a System Monitor view is open.`;
  const cores = snap.host.cores;
  return [
    {
      id: "cpu", kind: "item", title: `CPU ${fmtCpu(snap.totals.cpu)}`, order: 0, lastActiveAt: snap.t,
      subtitle: `Mini uses ${fmtCpu(snap.totals.cpu)} of one processor core (${plural(cores, "core")} in all). ${at}`,
      ...spark(tail.map((p) => p.cpu), niceMax(peak((p) => p.cpu) * 1.1, 10), snap.totals.cpu >= 80 ? "warn" : "accent", "Mini's processor use, last minute"),
    },
    {
      id: "memory", kind: "item", title: `Memory ${bytes(snap.totals.rssBytes)}`, order: 1, lastActiveAt: snap.t,
      subtitle: `Mini's ${plural(snap.totals.processes, "process", "processes")} hold ${bytes(snap.totals.rssBytes)} of memory. ${at}`,
      ...spark(tail.map((p) => p.rss), Math.max(peak((p) => p.rss) * 1.15, 1), "accent", "Mini's memory use, last minute"),
    },
    {
      id: "disk", kind: "item", title: `Disk ${snap.disk.scannedAt ? bytes(snap.disk.totalBytes) : "measuring"}`, order: 2, lastActiveAt: snap.t,
      subtitle: snap.disk.scannedAt ? `Mini's own folders take ${bytes(snap.disk.totalBytes)} on disk.${snap.disk.partial ? " Counted partly: there are very many files." : ""}` : "Mini is adding up its folders.",
    },
  ];
}

export const groupName = (g: Pick<MetricsGroup, "id" | "label" | "appId" | "kind">, appName: (id: string | null | undefined) => string): string => {
  switch (g.kind) {
    case "host": return "Mini";
    case "webview": return g.appId ? `${appName(g.appId)} pages` : "Web pages";
    case "engine": return appName(g.appId);
    case "service": return `${appName(g.appId)} helper (${g.label})`;
    case "terminal": return "Terminals";
    default: return "Helper programs";
  }
};
