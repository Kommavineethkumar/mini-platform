import { Avatar, Icon, Pill } from "@mini/kit";
import type { Task } from "./core";
import { blockedByServer, openBlockers } from "./triage";

export function AssigneeMark({ task, size = 20 }: { task: Pick<Task, "assignee">; size?: number }) {
  const a = task.assignee;
  if (!a) return <span class="no-assignee" style={{ width: size, height: size }} title="Unassigned" aria-label="Unassigned" />;
  if (a.kind === "agent") return <span class="agent-av" style={{ width: size, height: size }} title={`Agent: ${a.name}`} aria-hidden="true"><Icon name="agent" size={Math.round(size * 0.6)} /></span>;
  return <Avatar name={a.name} size={size} />;
}

/** Ref callback that focuses an element when it appears. (The `autofocus` attribute is blocked inside the app's sandboxed frame.) */
export const focusOnMount = (el: HTMLElement | null): void => { if (el) el.focus({ preventScroll: false }); };

/** A crisp "Blocked" pill when the portal says the task is held up. A task only labelled "blocked" already shows that label. */
export function BlockedPill({ task }: { task: Pick<Task, "blocked" | "blockedBy"> }) {
  if (!blockedByServer(task)) return null;
  const open = openBlockers(task);
  return <Pill kind="danger" icon="lock">{open.length ? `Blocked by ${open.length}` : "Blocked"}</Pill>;
}

/** "High risk" on a card, and where its approval stands. Low and medium risk draw nothing: only the exception is worth a pill. */
export function RiskPills({ task, personal = false }: { task: Pick<Task, "risk" | "approvalStatus">; personal?: boolean }) {
  if (task.risk !== "high") return null;
  const a = task.approvalStatus;
  return (
    <>
      <Pill kind="danger" icon="warn">High risk</Pill>
      {!personal && a === "pending" && <Pill kind="warn" icon="clock">Approval pending</Pill>}
      {!personal && a === "approved" && <Pill kind="ok" icon="check">Approved</Pill>}
      {!personal && a === "rejected" && <Pill kind="danger" icon="x">Approval rejected</Pill>}
    </>
  );
}

/** The milestone a task belongs to, small and quiet. */
export function MilestoneBadge({ title }: { title: string | null | undefined }) {
  if (!title) return null;
  return <span class="t-ms" title={`Milestone: ${title}`}><Icon name="flag" size={11} /><span class="ell">{title}</span></span>;
}
