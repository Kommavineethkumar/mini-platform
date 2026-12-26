// Headless actions serve the Agent, widgets, and Diagnostics cache controls.
import { defineWorker } from "@mini/sdk/worker";
import type { MetricsHistory, MetricsSnapshot, WidgetData } from "./core/types";
import { buildReport } from "./core/report";
import { checkMini, type CheckInput, type CheckResult } from "./core/check";
import { groupsWidget, summaryWidget } from "./core/widgets";
import { appName, bytes } from "./core/format";
import { groupName } from "./core/model";
import { type LimitActions, seeLimits, setLimits } from "./alerts/actions";
import { lookBack, recordLook, type TimelineActions } from "./timeline/actions";

export type Actions = TimelineActions & LimitActions & {
  "sysmon.snapshot.v1": { input: Record<string, never>; output: { cpuPercent: number; memoryBytes: number; diskBytes: number; processes: number; uptimeMs: number; groups: { name: string; cpuPercent: number; memoryBytes: number; processes: number }[]; health: MetricsSnapshot["health"]; note: string } };
  "sysmon.report.v1": { input: Record<string, never>; output: { report: string } };
  "sysmon.check.v1": { input: CheckInput | undefined; output: CheckResult };
  "sysmon.cache.open.v1": { input: Record<string, never>; output: { opened: boolean } };
  "sysmon.cache.clear.v1": { input: { kinds?: string[] } | undefined; output: { freedBytes: number; folders: number; skippedRunning: string[] } };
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
    // The version of the package that runs. The manifest beside this file only says where the count starts (tools/app-version.mjs).
    const { app } = ctx as typeof ctx & { app: { version: string } };
    return { report: buildReport({ snapshot, appVersion: app.version, now: Date.now() }) };
  },

  async "sysmon.check.v1"(input, ctx) {
    return checkMini(await ctx.cap<MetricsSnapshot>("host.metrics", "snapshot", { wait: true }), input ?? {});
  },

  "sysmon.record.v1": (_input, ctx) => recordLook(ctx),
  "sysmon.history.v1": (input, ctx) => lookBack(input, ctx),
  "sysmon.limits.v1": (_input, ctx) => seeLimits(ctx),
  "sysmon.limits.set.v1": (input, ctx) => setLimits(input, ctx),

  async "sysmon.cache.open.v1"(_input, ctx) {
    await ctx.cap("host.metrics", "reveal", { category: "caches" });
    return { opened: true };
  },

  async "sysmon.cache.clear.v1"(input, ctx) {
    const r = await ctx.cap<{ freedBytes: number; folders: number; skippedRunning: string[] }>("host.metrics", "clearCache", { category: "caches", ...(input?.kinds ? { kinds: input.kinds } : {}) });
    ctx.log("caches cleared", r.folders);
    return { freedBytes: r.freedBytes, folders: r.folders, skippedRunning: r.skippedRunning };
  },

  async "sysmon.widget.summary.v1"(_input, ctx) {
    const [snap, hist] = await Promise.all([
      ctx.cap<MetricsSnapshot>("host.metrics", "snapshot", {}),
      ctx.cap<MetricsHistory>("host.metrics", "history", {}),
    ]);
    return summaryWidget(snap, hist);
  },

  async "sysmon.widget.groups.v1"(_input, ctx) {
    return groupsWidget(await ctx.cap<MetricsSnapshot>("host.metrics", "snapshot", {}));
  },
});
