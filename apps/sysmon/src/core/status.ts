// The sidebar-footer status line (surface `status`, CONTRACT § 3.14): one short line from a host.metrics snapshot. Pure.
// The host checks the answer (text at most 24 characters, progress 0 to 1, a few menu items that open the app's own views).
import type { MetricsSnapshot } from "./types";
import { bytes, cpu as pct } from "./format";

export interface StatusData {
  text: string;
  icon?: string;
  tooltip?: string;
  progress?: number;
  tint?: "accent" | "ok" | "warn" | "danger";
  menu?: { id: string; label: string; view: string }[];
}

/** CPU is a percent of one core, so a busy Mini can read above 100%: the bar fills at one full core. */
export function statusLine(snap: MetricsSnapshot): StatusData {
  const c = Number.isFinite(snap.totals.cpu) ? Math.max(0, snap.totals.cpu) : 0;
  const text = `CPU ${pct(c)} · ${bytes(snap.totals.rssBytes)}`.slice(0, 24);
  return {
    text, icon: "cpu",
    tooltip: `Mini is using ${pct(c)} of one processor core and ${bytes(snap.totals.rssBytes)} of memory. Only Mini is measured, never your other programs.`,
    progress: Math.min(1, c / 100),
    tint: c >= 150 ? "danger" : c >= 80 ? "warn" : undefined,
    menu: [{ id: "diagnostics", label: "Open Diagnostics", view: "diagnostics" }],
  };
}
