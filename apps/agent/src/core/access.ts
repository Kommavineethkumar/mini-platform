import type { ActionInfo, Mode } from "./types";

export type Access = { label: "Allowed" | "Will ask" | "Blocked"; kind: "ok" | "warn" | "danger" };

/** What the agent may do with an action under a run's mode, before Mini's rules (which may be stricter). */
export function accessFor(a: Pick<ActionInfo, "id" | "sideEffect">, mode: Mode, grantsUsed: string[]): Access {
  if (grantsUsed.includes(a.id) || a.sideEffect === "none") return { label: "Allowed", kind: "ok" };
  if (mode === "read") return { label: "Blocked", kind: "danger" };
  if (mode === "full" && a.sideEffect === "local") return { label: "Allowed", kind: "ok" };
  return { label: "Will ask", kind: "warn" };
}
