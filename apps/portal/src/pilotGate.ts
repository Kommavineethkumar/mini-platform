// BLD-18: what the pilot checks a rollout already carries say, in the vision's words. Each pilot workspace gets a "Works" pill once
// its latest check passed; the gate card counts them ("2 of 2 pilots report it works") and is open only when every pilot passed.
// Read from the rollout the Portal returned; nothing is asked of the Portal here. People counts and per-workspace progress are not
// in that answer, so they are not shown.
import type { StagedRollout } from "./portal";

type Pilot = StagedRollout["pilots"][number];

export type PilotState = "works" | "fails" | "waiting";
export const pilotState = (p: Pilot): PilotState => (!p.check ? "waiting" : p.check.ok ? "works" : "fails");
export const PILOT_PILL: Record<PilotState, { kind: "ok" | "warn" | "neutral"; text: string }> = {
  works: { kind: "ok", text: "✓ Works" },
  fails: { kind: "warn", text: "Reports a problem" },
  waiting: { kind: "neutral", text: "Not reported yet" },
};

export interface Gate { works: number; total: number; open: boolean; line: string; title: string }

export function pilotGate(pilots: readonly Pilot[]): Gate {
  const total = pilots.length;
  const works = pilots.filter((p) => pilotState(p) === "works").length;
  const open = total > 0 && works === total;
  const line = total === 0 ? "No pilot workspaces" : `${works} of ${total} pilot${total === 1 ? "" : "s"} report${total === 1 ? "s" : ""} it works`;
  return { works, total, open, line, title: open ? "Pilots passed" : "Waiting for pilots" };
}
