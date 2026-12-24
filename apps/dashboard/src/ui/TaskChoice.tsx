// Which tasks a goal counts: those of the team's own board or of one project, all of them or the ones with a label. The boards and
// labels offered are the ones this person can see, and what the choice comes to now is said under it before it is saved.
import { useEffect, useState } from "preact/hooks";
import { Button, Select } from "@mini/kit";
import { labelsOf, sameLabel, taskWords, type TaskRule } from "../core/goalTasks";
import type { TeamGoals } from "../goalsState";

export function TaskChoice({ team, rule, was, onChange }: { team: TeamGoals; rule: TaskRule; /** What it counts already. */ was?: TaskRule | undefined; onChange: (r: TaskRule) => void }) {
  const scope = team.scope.value, inWorkspace = scope?.kind === "workspace", own = rule.project ?? "";
  const [projects, setProjects] = useState<{ id: string; name: string }[] | "failed" | null>(null);
  useEffect(() => team.tasks.want(rule.project), [team, own]);
  useEffect(() => {
    if (!inWorkspace) return;
    let on = true;
    void team.tasks.projects().then((p) => { if (on) setProjects(p); }, () => { if (on) setProjects("failed"); });
    return () => { on = false; };
  }, [team, scope?.key]);

  const look = team.tasks.look(rule), board = team.tasks.board(rule.project), known = Array.isArray(projects) ? projects : [];
  const boards = [{ value: "", label: team.place() }, ...known.map((p) => ({ value: p.id, label: p.name }))];
  // A project that is not in the list keeps its place: choosing nothing must not change what the goal counts.
  for (const p of new Set([was?.project, rule.project])) if (p && !known.some((x) => x.id === p)) boards.push({ value: p, label: Array.isArray(projects) ? "A project that is gone, or not yours to see" : "The project it counts now" });
  const found = board?.read ? labelsOf(board.read) : [], seen = look.state !== "closed";
  const labels = [{ value: "", label: "Any label" }, ...found.map((l) => ({ value: sameLabel(l), label: l }))];
  const label = sameLabel(rule.label ?? "");
  if (rule.label && !labels.some((l) => l.value === label)) labels.push({ value: label, label: seen ? rule.label : "The label it counts now" });
  const pick = (project: string, to: string) => {
    const written = found.find((l) => sameLabel(l) === to) ?? rule.label;
    onChange({ ...(project ? { project } : {}), ...(to && written ? { label: written } : {}) });
  };
  const says = look.state === "closed" ? "You can't see these tasks, or their project was removed."
    : look.state === "none" ? "Board is not on this Mini, so there are no tasks to count."
    : look.state === "failed" ? "The tasks could not be read. You can save all the same; it counts once Board can be read."
    : look.state === "reading" ? "Reading the tasks…"
    : look.state === "count" && !look.old ? `Now: ${taskWords(look)}.` : "";
  return (
    <>
      <div class="nd-until gd-pair">
        {inWorkspace && <Select label="Tasks in" value={own} options={boards} onChange={(p) => pick(p, "")} hint={projects === "failed" ? "The projects could not be read." : known.length > 0 ? "Each project has its own board." : undefined} />}
        <Select label="With the label" value={label} options={labels} onChange={(l) => pick(own, l)} />
      </div>
      <p class="nd-say" role="status">{says}</p>
      {look.state === "failed" && <span class="nd-add"><Button size="sm" kind="ghost" icon="refresh" onClick={() => team.tasks.again(rule.project)}>Read again</Button></span>}
    </>
  );
}
