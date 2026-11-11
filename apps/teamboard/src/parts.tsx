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
