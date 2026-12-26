// The small pieces of a project that stand in other pages: its sign, its name on a row, and the field that says which one.
import { Icon } from "@mini/kit";
import type { Row } from "../core";
import { type Project } from "./projectModel";
import { useProjects } from "./useProjects";
import "./projects.css";

/** The first letter or sign of a name, an emoji taken whole. */
const letterOf = (name: string): string => {
  const [first] = new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(name.trim());
  return (first?.segment ?? "").toLocaleUpperCase();
};
/** A project's sign: a tile in its colour, with the mark the person picked or its first letter. */
export function ProjectMark({ project, size = "md" }: { project: Pick<Project, "name" | "color" | "mark">; size?: "sm" | "md" | "lg" }) {
  return <span class={`pj-mark pj-${size} mini-tone`} data-tone={project.color} aria-hidden="true">{project.mark ? <Icon name={project.mark} size={size === "sm" ? 11 : size === "md" ? 15 : 22}/> : letterOf(project.name)}</span>;
}
/** Its name on a row: one press opens it. Nothing shows for a row in no project. */
export function ProjectTag({ row, dot = true }: { row: Row; /** A dot before it, after other words. */ dot?: boolean }) {
  const { of, open } = useProjects(), project = of(row);
  return project ? <>{dot && " · "}<button type="button" class="pj-tag" title={`Open the project ${project.name}`} onClick={() => open(project.id)}><ProjectMark project={project} size="sm"/><span class="pj-tag-n" dir="auto">{project.name}</span></button></> : null;
}
const NEW = "new project";
/** The project of an hour or an item, in a form. It shows once there is one to choose. */
export function ProjectSelect({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const { projects, create } = useProjects(), listed = projects.filter(p => p.finishedAt === "" || p.id === value);
  if (!listed.length) return null;
  return <label>Project<select value={listed.some(p => p.id === value) ? value : ""} onChange={e => {
    const to = e.currentTarget.value;
    // The field goes back to what it was: the new one is chosen once it is made.
    if (to === NEW) { e.currentTarget.value = value; create(onChange); } else onChange(to);
  }}><option value="">No project</option>{listed.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}<option value={NEW}>New project…</option></select></label>;
}
