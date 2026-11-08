// Headless actions: the sidebar status line reads its text here, the Agent (or the command line) can ask how Mini is doing with every view closed, the Dashboard reads its
// widgets here, and the Diagnostics view runs its two cache actions here so the host checks them like any other action.
import { defineWorker } from "@mini/sdk/worker";
import type { MetricsHistory, MetricsSnapshot, WidgetData } from "./core/types";
import { buildReport } from "./core/report";
import { groupsWidget, summaryWidget } from "./core/widgets";
import { statusLine, type StatusData } from "./core/status";
import { appName, bytes } from "./core/format";
import { groupName } from "./core/model";
import manifest from "../manifest.json";

export type Actions = {
  "sysmon.snapshot.v1": { input: Record<string, never>; output: { cpuPercent: number; memoryBytes: number; diskBytes: number; processes: number; uptimeMs: number; groups: { name: string; cpuPercent: number; memoryBytes: number; processes: number }[]; health: MetricsSnapshot["health"]; note: string } };
  "sysmon.report.v1": { input: Record<string, never>; output: { report: string } };
  "sysmon.cache.open.v1": { input: Record<string, never>; output: { opened: boolean } };
  "sysmon.cache.clear.v1": { input: Record<string, never>; output: { freedBytes: number; folders: number; skippedRunning: string[] } };
  "sysmon.status.v1": { input: Record<string, never>; output: StatusData };
  "sysmon.widget.summary.v1": { input: Record<string, never>; output: WidgetData };
  "sysmon.widget.groups.v1": { input: Record<string, never>; output: WidgetData };
};

export default defineWorker<Actions>({
  async "sysmon.snapshot.v1"(_input, ctx) {
    const s = await ctx.cap<MetricsSnapshot>("host.metrics", "snapshot", {});
    return {
      cpuPercent: s.totals.cpu, memoryBytes: s.totals.rssBytes, diskBytes: s.disk.totalBytes, processes: s.totals.processes, uptimeMs: s.uptimeMs,
      groups: s.groups.map((g) => ({ name: groupName(g, appName), cpuPercent: g.cpu, memoryBytes: g.rssBytes, processes: g.processes })),
      health: s.health,
      note: `CPU is a percent of one core. Mini holds ${bytes(s.totals.rssBytes)} of memory and ${bytes(s.disk.totalBytes)} on disk.`,
    };
  },

  async "sysmon.report.v1"(_input, ctx) {
    const snapshot = await ctx.cap<MetricsSnapshot>("host.metrics", "snapshot", { wait: true });
    return { report: buildReport({ snapshot, appVersion: manifest.version, now: Date.now() }) };
  },

  async "sysmon.cache.open.v1"(_input, ctx) {
    await ctx.cap("host.metrics", "reveal", { category: "caches" });
    return { opened: true };
  },

  async "sysmon.cache.clear.v1"(_input, ctx) {
    const r = await ctx.cap<{ freedBytes: number; folders: number; skippedRunning: string[] }>("host.metrics", "clearCache", { category: "caches" });
    ctx.log("caches cleared", r.folders);
    return { freedBytes: r.freedBytes, folders: r.folders, skippedRunning: r.skippedRunning };
  },

  // The sidebar-footer status surface. It runs under that surface's claim, which lists only host.metrics.
  async "sysmon.status.v1"(_input, ctx) {
    return statusLine(await ctx.cap<MetricsSnapshot>("host.metrics", "snapshot", {}));
  },

  async "sysmon.widget.summary.v1"(_input, ctx) {
    const [snap, hist] = [await ctx.cap<MetricsSnapshot>("host.metrics", "snapshot", {}), await ctx.cap<MetricsHistory>("host.metrics", "history", {})];
    return summaryWidget(snap, hist);
  },

  async "sysmon.widget.groups.v1"(_input, ctx) {
    return groupsWidget(await ctx.cap<MetricsSnapshot>("host.metrics", "snapshot", {}));
  },
});
