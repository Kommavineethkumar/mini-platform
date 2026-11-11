import { Avatar, Icon } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect, useState } from "preact/hooks";
import type { Task } from "./core";

export function AssigneeMark({ task, size = 20 }: { task: Pick<Task, "assignee">; size?: number }) {
  const a = task.assignee;
  if (!a) return <span class="no-assignee" style={{ width: size, height: size }} title="Unassigned" aria-label="Unassigned" />;
  if (a.kind === "agent") return <span class="agent-av" style={{ width: size, height: size }} title={`Agent: ${a.name}`} aria-hidden="true"><Icon name="agent" size={Math.round(size * 0.6)} /></span>;
  return <Avatar name={a.name} size={size} />;
}

/** Ref callback that focuses an element when it appears. (The `autofocus` attribute is blocked inside the app's sandboxed frame.) */
export const focusOnMount = (el: HTMLElement | null): void => { if (el) el.focus({ preventScroll: false }); };

export function botRunLabel(status: string): string {
  return status === "waiting" ? "Needs approval" : status === "running" ? "Working" : status === "done" ? "Done" : status;
}

type RunSnap = { id: string; status: string };
const RUNS_TTL_MS = 2_000;
let runsCache: { at: number; promise: Promise<RunSnap[]> } | null = null;
const botRunListeners = new Map<string, Set<() => void>>();

function listAgentRuns(force = false): Promise<RunSnap[]> {
  const now = Date.now();
  if (!force && runsCache && now - runsCache.at < RUNS_TTL_MS) return runsCache.promise;
  const promise = Promise.resolve(mini.call("agent.runs.list.v1", { limit: 100 }) as Promise<{ runs?: RunSnap[] }>)
    .then((r) => r?.runs ?? [])
    .catch((e) => { runsCache = null; throw e; });
  runsCache = { at: now, promise };
  return promise;
}

export function notifyBotRun(taskId: string): void {
  runsCache = null;
  botRunListeners.get(taskId)?.forEach((fn) => fn());
}

export function BotRun({ taskId }: { taskId: string }) {
  const [run, setRun] = useState<RunSnap | null>(null);
  useEffect(() => {
    let live = true;
    let timer = 0;
    const load = async (force = false) => {
      window.clearTimeout(timer);
      try {
        const saved = await mini.kv.get(`bot-run:${taskId}`) as { runId?: string } | null;
        if (!saved?.runId) { if (live) setRun(null); return; }
        const runs = await listAgentRuns(force);
        const next = runs.find((r) => r.id === saved.runId) ?? { id: saved.runId, status: "unknown" };
        if (!live) return;
        setRun(next);
        if (next.status === "running" || next.status === "waiting") timer = window.setTimeout(() => void load(true), 10_000);
      } catch { /* Agent may be unavailable. */ }
    };
    const wake = () => void load(true);
    let set = botRunListeners.get(taskId);
    if (!set) { set = new Set(); botRunListeners.set(taskId, set); }
    set.add(wake);
    void load();
    return () => {
      live = false;
      window.clearTimeout(timer);
      set?.delete(wake);
      if (set && !set.size) botRunListeners.delete(taskId);
    };
  }, [taskId]);
  if (!run) return null;
  const label = botRunLabel(run.status);
  return <button type="button" class="bot-run" aria-label={`View Bot Run: ${label}`} onClick={(e) => { e.stopPropagation(); mini.ui.openView({ app: "dev.mini.agent", view: "run", params: { runId: run.id } }); }}>Bot · {label} · View Bot Run</button>;
}
