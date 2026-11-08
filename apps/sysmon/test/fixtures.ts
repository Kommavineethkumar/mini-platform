import type { MetricsSnapshot } from "../src/core/types";

/** A snapshot shaped like the host's answer, with every kind of group. */
export function snapshot(over: Partial<MetricsSnapshot> = {}): MetricsSnapshot {
  const proc = (pid: number | null, name: string, role: string, cpu: number, rssBytes: number) => ({ pid, name, role, cpu, rssBytes });
  return {
    t: 1_700_000_000_000, cached: false, intervalMs: 2000, minIntervalMs: 1000, uptimeMs: 2 * 3_600_000 + 5 * 60_000,
    totals: { cpu: 12.4, rssBytes: 640 * 1024 * 1024, processes: 7 },
    groups: [
      { id: "host", kind: "host", label: "Mini", appId: null, processes: 1, cpu: 3.1, rssBytes: 60 * 1024 * 1024, procs: [proc(100, "mini", "main", 3.1, 60 * 1024 * 1024)] },
      { id: "webview", kind: "webview", label: "Web pages", appId: null, processes: 2, cpu: 5.5, rssBytes: 180 * 1024 * 1024, procs: [proc(101, "WebKitWebProcess", "page", 5, 150 * 1024 * 1024), proc(102, "WebKitNetworkProcess", "network", 0.5, 30 * 1024 * 1024)] },
      { id: "engine:dev.mini.engine.chromium", kind: "engine", label: "Browser engine", appId: "dev.mini.engine.chromium", processes: 2, cpu: 2.8, rssBytes: 350 * 1024 * 1024, procs: [proc(200, "chrome", "main", 2, 200 * 1024 * 1024), proc(201, "chrome", "child", 0.8, 150 * 1024 * 1024)] },
      { id: "terminal", kind: "terminal", label: "Terminals", appId: "dev.mini.terminal", processes: 2, cpu: 1, rssBytes: 50 * 1024 * 1024, procs: [proc(400, "zsh", "shell", 0, 5 * 1024 * 1024), proc(null, "1 program run in the shells", "children", 1, 45 * 1024 * 1024)] },
    ],
    host: { version: "0.1.0", os: "linux", arch: "x86_64", osVersion: "Linux (Ubuntu 24.04)", kernel: "6.8.0", cores: 8, totalMemoryBytes: 16 * 1024 ** 3, role: "desktop", pid: 100 },
    health: { eventLoopLagMs: 0.12, eventLoopLagMaxMs: 0.8, websockets: { events: 2, terminals: 1, helpers: 0 }, inflightRequests: 0, pendingApprovals: 1 },
    disk: {
      scanning: false, scannedAt: 1_699_999_990_000, partial: false, totalBytes: 2 * 1024 ** 3 + 300 * 1024 * 1024,
      categories: [
        { id: "data", label: "Mini data", bytes: 20 * 1024 * 1024, files: 12, clearable: false, clearableBytes: 0 },
        { id: "browser", label: "Browser data", bytes: 90 * 1024 * 1024, files: 400, clearable: false, clearableBytes: 0 },
        { id: "caches", label: "Caches", bytes: 400 * 1024 * 1024, files: 3000, clearable: true, clearableBytes: 380 * 1024 * 1024 },
        { id: "engines", label: "Engine packs", bytes: 1800 * 1024 * 1024, files: 900, clearable: false, clearableBytes: 0 },
        { id: "apps", label: "App packages", bytes: 5 * 1024 * 1024, files: 14, clearable: false, clearableBytes: 0 },
        { id: "services", label: "App helpers", bytes: 0, files: 0, clearable: false, clearableBytes: 0 },
        { id: "logs", label: "Logs", bytes: 0, files: 0, clearable: false, clearableBytes: 0 },
      ],
    },
    notes: [],
    ...over,
  };
}

/** A fake `host.metrics` + sidebar + clock for `Live`. */
export function fakeDeps(snaps: MetricsSnapshot[] | ((n: number) => MetricsSnapshot | Error), settings = { sidebarStatus: true, refreshMs: 2000 }) {
  const calls: { op: string; args: unknown }[] = [];
  const sidebar = { sets: [] as unknown[][], removes: [] as string[][] };
  const timers: { fn: () => void; ms: number; id: number; live: boolean }[] = [];
  let n = 0, tid = 0, clock = 1_700_000_000_000;
  const deps = {
    async cap<T>(op: string, args?: unknown): Promise<T> {
      calls.push({ op, args });
      if (op === "history") return { intervalMs: 2000, capacity: 150, samples: [] } as T;
      const r = typeof snaps === "function" ? snaps(n++) : snaps[Math.min(n++, snaps.length - 1)]!;
      if (r instanceof Error) throw r;
      return r as T;
    },
    sidebar: {
      async set(e: unknown[]) { sidebar.sets.push(e); },
      async remove(ids: string[]) { sidebar.removes.push(ids); },
    },
    settings: () => settings,
    now: () => clock,
    setTimer(fn: () => void, ms: number) { const t = { fn, ms, id: ++tid, live: true }; timers.push(t); return t.id; },
    clearTimer(id: unknown) { const t = timers.find((x) => x.id === id); if (t) t.live = false; },
  };
  return {
    deps, calls, sidebar, timers, settings,
    pending: () => timers.filter((t) => t.live),
    /** Fire the newest live timer and let promises settle. */
    async fire(advance = 0) { clock += advance; const t = timers.filter((x) => x.live).pop(); if (!t) throw new Error("no timer"); t.live = false; t.fn(); await settle(); },
    advance(ms: number) { clock += ms; },
  };
}

export const settle = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
