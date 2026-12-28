// "How it stands", the first line of a project's Home: one state, what is done and late, the next milestone, and at most one thing to
// do about it. What it says is ../projectStand.ts. A milestone that could not be read is left out: "Coming up" says so.
import { Button, LinkButton, Pill } from "@mini/kit";
import { mayWriteTasks } from "../answerHere";
import { useResource } from "../kitx";
import * as api from "../portal";
import { projectStand } from "../projectStand";
import type { ProjectRow } from "../projects";
import { useSession } from "../session";
import { quietly, together } from "../teamRoom";
import type { Milestone, OrgTask } from "../types";
import { bare } from "../util";
import { meOf } from "./answerParts";
import { openBoard } from "./Projects";
import "./projectHome.css";

/** A project's milestones, asked for once by the parts of the page that show them. Null where the Portal keeps none. */
export const projectMilestones = (account: string, project: string): Promise<Milestone[] | null> =>
  together(JSON.stringify(["milestones", account, bare(project)]), () => quietly(api.milestones(bare(project))));

export function HowItStands({ row, tasks, today, onTab, onCheckIn }: { row: ProjectRow; tasks: OrgTask[] | undefined; today: string; onTab: (tab: "overview" | "milestones") => void; onCheckIn: () => void }) {
  const s = useSession(), pid = bare(row.projectId ?? "");
  const milestones = useResource(() => projectMilestones(s.account, pid), [s.account, pid], !pid);
  const stand = projectStand({
    row, known: tasks !== undefined || row.countsFrom === "server", milestones: milestones.data ?? null, today, now: Date.now(),
    mayWrite: mayWriteTasks(meOf(s), row.workspaceId, row.projectId), role: s.role,
  });
  if (!stand.state && !stand.parts.length && !stand.empty) return null;
  const act = stand.act === "start" ? { label: "Add the first task", go: () => void openBoard(s, row) }
    : stand.act === "late" ? { label: "See late tasks", go: () => onTab("overview") }
    : stand.act === "checkin" ? { label: "Post a check-in", go: onCheckIn } : null;
  return (
    <section class="mini-group pt-stand" aria-label="How it stands">
      {stand.state && <Pill kind={stand.state.kind} dot>{stand.state.label}</Pill>}
      <p class="pt-stand-line">
        {stand.empty ?? stand.parts.map((p) => (
          <span key={p.key} class={p.key === "late" ? "pt-stand-late" : p.key === "milestone" ? "pt-stand-next" : undefined}>
            {p.key === "milestone" ? <LinkButton size="inline" tone="muted" onClick={() => onTab("milestones")}>{p.words}</LinkButton> : p.words}
          </span>
        ))}
      </p>
      {act && <Button size="sm" onClick={act.go}>{act.label}</Button>}
    </section>
  );
}
