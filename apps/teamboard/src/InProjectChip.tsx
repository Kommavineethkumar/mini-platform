// "In Lisbon" among the board's filters: only the tasks that are in the project the sidebar shows (inProject.ts). Not remembered and
// not told to anyone. It goes, and every task shows again, when the person leaves the project or none of the board's tasks are in it.
import { useEffect, useMemo, useState } from "preact/hooks";
import { Chip, inProjectLabel, useProjectHere, type ProjectHere } from "@mini/kit";
import type { Task } from "./core";
import { inProject } from "./inProject";

export interface InProjectState {
  /** The project, while the board has a task of it. */
  project: ProjectHere | null;
  /** The filter is on: the project whose tasks show alone. */
  only: ProjectHere | null;
  toggle: () => void;
  clear: () => void;
}

export function useInProject(tasks: Task[]): InProjectState {
  const here = useProjectHere();
  const [picked, setPicked] = useState<string | null>(null);
  const project = useMemo(() => (here && tasks.some((t) => inProject(here, t.id)) ? here : null), [here, tasks]);
  // Pressed for one project, so another one does not start filtered.
  const which = project ? JSON.stringify([project.name, project.color]) : null;
  const on = which !== null && picked === which;
  useEffect(() => { if (picked && !on) setPicked(null); }, [picked, on]);
  return { project, only: on ? project : null, toggle: () => setPicked(on ? null : which), clear: () => setPicked(null) };
}

/** `tasks`: what the search and the other lists let through, for the number. */
export function InProjectChip({ state, tasks, pending }: { state: InProjectState; tasks: Task[]; pending: boolean }) {
  const { project, only, toggle } = state;
  if (!project) return null;
  const words = inProjectLabel(project), count = tasks.reduce((n, t) => n + (inProject(project, t.id) ? 1 : 0), 0);
  return <Chip class="tb-in-project" pressed={!!only} title={`${words}: the tasks you put in this project. Only you see this.`} count={pending || !count ? undefined : count} onClick={toggle}
    lead={<i class="mini-project-dot" style={{ background: project.color }} aria-hidden="true" />}>{words}</Chip>;
}
