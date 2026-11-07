// Dashboard widgets (CONTRACT § 3.7): "Agent runs" (the latest runs) and "Needs you" (steps of runs waiting for a
// decision in Requests). Pure: the worker reads the run store and hands the runs here.
import type { Run, RunStatus, RunSummary } from "./types";

export const APP_ID = "dev.mini.agent";
type Tint = "accent" | "agent" | "ok" | "warn" | "danger";
type Open = { app: string; view: string; params?: unknown };
export interface AgentWidget {
  kind: "list" | "empty"; title: string; updatedAt: number;
  items?: { id: string; title: string; subtitle?: string; badge?: string; tint?: Tint; time?: number; icon: string; open: Open }[];
  footer?: { text: string; open: Open };
  empty?: { text: string };
}

const STATUS: Record<RunStatus, { label: string; tint: Tint }> = {
  running: { label: "Running", tint: "agent" },
  waiting: { label: "Needs you", tint: "warn" },
  done: { label: "Done", tint: "ok" },
  stopped: { label: "Stopped", tint: "accent" },
  error: { label: "Failed", tint: "danger" },
};
const clampInt = (v: unknown, def: number, min: number, max: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.floor(v))) : def);
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

/** The latest runs, newest first, with their status. */
export function runsWidget(runs: RunSummary[], input: { limit?: number } | undefined, now = Date.now()): AgentWidget {
  const limit = clampInt(input?.limit, 5, 1, 20);
  const list = [...runs].sort((a, b) => b.startedAt - a.startedAt);
  if (!list.length) return { kind: "empty", title: "Agent runs", updatedAt: now, empty: { text: "No runs yet. Ask the agent something to start one." } };
  const live = list.filter((r) => r.status === "running" || r.status === "waiting").length;
  return {
    kind: "list", title: "Agent runs", updatedAt: now,
    items: list.slice(0, limit).map((r) => ({
      id: r.id, title: r.title || "Untitled run", subtitle: [plural(r.steps, "step"), r.origin === "worker" ? "headless" : ""].filter(Boolean).join(" · "),
      badge: STATUS[r.status]?.label ?? r.status, tint: STATUS[r.status]?.tint, time: r.endedAt ?? r.startedAt, icon: "agent",
      open: { app: APP_ID, view: "run", params: { runId: r.id } },
    })),
    footer: { text: live ? `${live} active · ${plural(list.length, "run")}` : plural(list.length, "run"), open: { app: APP_ID, view: "main" } },
  };
}

/** Every step of a waiting run that is waiting for a decision; a click opens that request in Requests. */
export function needsYouWidget(waiting: Run[], input: { limit?: number } | undefined, now = Date.now()): AgentWidget {
  const limit = clampInt(input?.limit, 5, 1, 20);
  const asks = waiting
    .filter((r) => r.status === "waiting")
    .flatMap((r) => r.steps.filter((s) => s.status === "waiting" && s.request && (!s.requestExpiresAt || s.requestExpiresAt > now)).map((s) => ({ r, s })))
    .sort((a, b) => b.s.startedAt - a.s.startedAt);
  if (!asks.length) return { kind: "empty", title: "Needs you", updatedAt: now, empty: { text: "Nothing is waiting for you." } };
  return {
    kind: "list", title: "Needs you", updatedAt: now,
    items: asks.slice(0, limit).map(({ r, s }) => ({
      id: s.request!, title: s.title, subtitle: r.title || "Agent run", badge: "Decide", tint: "warn" as const, time: s.startedAt, icon: "hand",
      open: { app: "core", view: "requests", params: { id: s.request } },
    })),
    footer: { text: `${plural(asks.length, "request")} waiting`, open: { app: "core", view: "requests" } },
  };
}
