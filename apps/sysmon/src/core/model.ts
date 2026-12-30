// Keep a short history and give each process group a steady colour.
import type { MetricsGroup, MetricsHistory, MetricsSnapshot } from "./types";

export interface Point { t: number; cpu: number; rss: number; g: Record<string, [number, number]> }
/** About five minutes at the host's poll hint of two seconds. */
export const HISTORY_CAP = 150;

export const pointOf = (s: MetricsSnapshot): Point => ({
  t: s.t, cpu: s.totals.cpu, rss: s.totals.rssBytes,
  g: Object.fromEntries(s.groups.map((g) => [g.id, [g.cpu, g.rssBytes] as [number, number]])),
});

/** A reading older than the last one by more than this did not come late: the computer's clock was put back in between. */
const PUT_BACK = 60_000;

/** Adds a sample. A cached answer (same time as the last one) adds nothing. What was read before the clock was put back, at times still to come, goes. */
export function append(hist: readonly Point[], s: MetricsSnapshot): Point[] {
  const last = hist[hist.length - 1];
  if (last && s.t < last.t - PUT_BACK) return [...hist.filter((p) => p.t < s.t), pointOf(s)];
  if (last && s.t <= last.t) return hist as Point[];
  return [...hist, pointOf(s)].slice(-HISTORY_CAP);
}

/** What the charts show: the minutes behind the newest sample. The host's history can begin hours ago, when somebody last looked, and those hours would squeeze the last minutes into a hair. */
export const CHART_MS = 10 * 60_000;
export function recent(hist: readonly Point[]): Point[] {
  const from = (hist[hist.length - 1]?.t ?? 0) - CHART_MS;
  return hist.filter((p) => p.t >= from);
}

/** Merges the host's own history (so a view that has just opened is not empty) under what this view has seen. */
export function merge(local: readonly Point[], host: MetricsHistory | null | undefined): Point[] {
  const byT = new Map<number, Point>();
  let before = 0;
  for (const p of host?.samples ?? []) {
    // The host gives them in the order it took them.
    if (p.t < before - PUT_BACK) for (const t of [...byT.keys()]) if (t >= p.t) byT.delete(t);
    before = p.t;
    byT.set(p.t, { t: p.t, cpu: p.cpu, rss: p.rssBytes, g: p.g });
  }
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
