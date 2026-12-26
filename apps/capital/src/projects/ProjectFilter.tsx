// One project at a time, in the history and the patterns: a chip for each that has hours, and one for all of them.
import { Chip, ChipGroup } from "@mini/kit";
import type { Row } from "../core";
import { ProjectMark } from "./parts";
import { isOpen, projectIdOf } from "./projectModel";
import { useProjects } from "./useProjects";

/** The hours of one project, all of them for "". */
export const hoursOf = (hours: Row[], id: string): Row[] => (id ? hours.filter(h => projectIdOf(h) === id) : hours);
export function ProjectFilter({ hours, value, onChange }: { hours: readonly Row[]; value: string; onChange: (id: string) => void }) {
  const { projects } = useProjects(), counts = new Map<string, number>();
  for (const h of hours) counts.set(projectIdOf(h), (counts.get(projectIdOf(h)) ?? 0) + 1);
  const used = projects.filter(p => counts.has(p.id) || p.id === value).sort((a, b) => Number(!isOpen(a)) - Number(!isOpen(b)) || (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0));
  if (!used.length) return null;
  return <div class="pj-filter"><ChipGroup label="Filter by project"><Chip pressed={!value} onClick={() => onChange("")}>All projects</Chip>
    {used.map(p => <Chip key={p.id} lead={<ProjectMark project={p} size="sm"/>} pressed={value === p.id} count={counts.get(p.id) ?? 0} onClick={() => onChange(value === p.id ? "" : p.id)}>{p.name}</Chip>)}</ChipGroup></div>;
}
