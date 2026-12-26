// Where hours went by project, one line each: in the 7-day patterns and in a week's review. A press opens the project.
import { useMemo } from "preact/hooks";
import type { Row } from "../core";
import { addDays } from "../planTimes";
import { ProjectMark } from "./parts";
import { hoursWord, type ShareLine, sharesOf } from "./projectModel";
import { useProjects } from "./useProjects";
import "../review/review.css";
import "./projects.css";

const within = (hours: readonly Row[], from: string, to: string) => hours.filter(h => typeof h.date === "string" && h.date >= from && h.date <= to);
/** The seven days from `from` beside the seven before. Nothing for a person with no projects, or none in those days. */
export function useShares(hours: readonly Row[], from: string): ShareLine[] {
  const { projects } = useProjects();
  return useMemo(() => (projects.length && from ? sharesOf(within(hours, from, addDays(from, 6)), within(hours, addDays(from, -7), addDays(from, -1)), projects) : []), [projects, hours, from]);
}
export function Shares({ lines }: { lines: ShareLine[] }) {
  const { open } = useProjects(), most = Math.max(1, ...lines.map(l => l.hours));
  if (!lines.some(l => l.project)) return null;
  return <><h3>By project</h3><ul class="rv-went pj-shares">{lines.map(({ project, hours, before }) => {
    const d = hours - before, inner = <>
      <span class="rv-name pj-share-n">{project && <ProjectMark project={project} size="sm"/>}<span dir="auto">{project?.name ?? "In no project"}</span></span>
      <span class="rv-nums"><b>{hoursWord(hours)}</b><span class="rv-diff">{d === 0 ? "as before" : `${d > 0 ? "+" : "\u2212"}${Math.abs(d)}`}<span class="sr-only">{d === 0 ? "" : " against the week before"}</span></span></span>
      <span class="rv-bar" aria-hidden="true"><span class={project ? "mini-tone" : undefined} data-tone={project?.color} style={{ width: `${(hours / most) * 100}%` }}/></span></>;
    return <li key={project?.id ?? ""}>{project ? <button type="button" class="rv-line" title={`Open the project ${project.name}`} onClick={() => open(project.id)}>{inner}</button> : <span class="rv-line pj-none">{inner}</span>}</li>;
  })}</ul></>;
}
