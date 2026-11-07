import { Avatar, Icon } from "@mini/kit";
import type { Task } from "./core";

export function AssigneeMark({ task, size = 20 }: { task: Pick<Task, "assignee">; size?: number }) {
  const a = task.assignee;
  if (!a) return <span class="no-assignee" style={{ width: size, height: size }} title="Unassigned" aria-label="Unassigned" />;
  if (a.kind === "agent") return <span class="agent-av" style={{ width: size, height: size }} title={`Agent: ${a.name}`} aria-hidden="true"><Icon name="agent" size={Math.round(size * 0.6)} /></span>;
  return <Avatar name={a.name} size={size} />;
}

/** Ref callback that focuses an element when it appears. (The `autofocus` attribute is blocked inside the app's sandboxed frame.) */
export const focusOnMount = (el: HTMLElement | null): void => { if (el) el.focus({ preventScroll: false }); };
