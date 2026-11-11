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

export function BotRun({ taskId }: { taskId: string }) {
  const [run, setRun] = useState<{ id: string; status: string } | null>(null);
  useEffect(() => {
    let live = true;
    const load = async () => {
      try {
        const saved = await mini.kv.get(`bot-run:${taskId}`) as { runId?: string } | null;
        if (!saved?.runId) { if (live) setRun(null); return; }
        const result = await mini.call("agent.runs.list.v1", { limit: 100 }) as { runs?: { id: string; status: string }[] };
        if (live) setRun(result.runs?.find((r) => r.id === saved.runId) ?? { id: saved.runId, status: "unknown" });
      } catch { /* Agent may be unavailable. */ }
    };
    void load(); const timer = window.setInterval(load, 10000);
    return () => { live = false; window.clearInterval(timer); };
  }, [taskId]);
  if (!run) return null;
  const label = botRunLabel(run.status);
  return <button type="button" class="bot-run" aria-label={`View Bot Run: ${label}`} onClick={(e) => { e.stopPropagation(); mini.ui.openView({ app: "dev.mini.agent", view: "run", params: { runId: run.id } }); }}>Bot · {label} · View Bot Run</button>;
}
