// "In Lisbon" or "Everything", over the lists a person goes back to: History, Bookmarks, Read later and Downloads (Labs: Projects). While
// the sidebar is a project and the list has a page of it, one calm row lets the person see only those. What belongs is in
// ../core/projectTrail.ts. A list starts as the person last left the choice, and on Everything until they made one; leaving the project,
// presenting or locking shows everything again at once, because the shell then says nothing of a project.
import { useEffect, useMemo, useRef } from "preact/hooks";
import { Segmented, inProjectLabel, useProjectHere } from "@mini/kit";
import { trailKey } from "../core/projectTrail";
import { projectOnly, setProjectOnly, tieTrail, trailHere } from "../projectTrail";
import "./ProjectOnly.css";

/** The one page a row stands for. */
export const pageOf = (x: { url: string }): readonly string[] => [x.url];

export interface ProjectOnly<T> {
  /** What the list shows: the project's rows, or all of them. The very list it was given while it shows all. */
  list: T[];
  /** Only the project's rows show. */
  on: boolean;
  /** The choice is there to make. */
  offered: boolean;
  name: string;
  color: string;
  choose(on: boolean): void;
  showAll(): void;
  emptyTitle: string;
  /** `more`: a search or another filter is on as well. */
  emptySub(more: boolean): string;
}

/** `urlsOf` names the addresses a row is found by, and must be the same function on every draw. */
export function useProjectOnly<T>(all: T[], urlsOf: (x: T) => readonly (string | undefined)[]): ProjectOnly<T> {
  const project = useProjectHere(), noted = trailHere.value, wanted = projectOnly.value;
  const inside = useMemo(() => {
    if (!project) return [];
    const own = new Set(project.pages.map((p) => trailKey(p.url)));
    const rows = noted && noted.id === project.key ? noted.trail.rows : undefined;
    return all.filter((x) => urlsOf(x).some((url) => {
      const key = url ? trailKey(url) : null;
      return !!key && (own.has(key) || !!rows?.has(key));
    }));
  }, [all, project, noted, urlsOf]);
  // The last row went while only the project's showed: the list says so and stays, and does not jump to everything by itself.
  const narrowedIn = useRef<string>();
  const here = project ? project.key ?? project.name : undefined;
  const offered = !!project && (inside.length > 0 || (wanted && narrowedIn.current === here));
  const on = offered && wanted;
  useEffect(() => { narrowedIn.current = on ? here : undefined; }, [on, here]);
  // Pages deleted in Settings meanwhile are let go of before they are counted on.
  useEffect(() => { if (here) void tieTrail(); }, [here]);
  const name = project?.name ?? "";
  return {
    list: on ? inside : all, on, offered, name, color: project?.color ?? "",
    choose: setProjectOnly, showAll: () => setProjectOnly(false),
    emptyTitle: `Nothing from ${name} here`,
    emptySub: (more) => (more ? `Only what is in ${name} was looked through.` : `Pages you open, save or download while you work in ${name} show up here.`),
  };
}

/** "In Lisbon", with the project's dot. */
export const ProjectSegment = ({ project: { name, color } }: { project: Pick<ProjectOnly<unknown>, "name" | "color"> }) =>
  <><i class="mini-project-dot" style={{ background: color }} aria-hidden="true" /><span class="project-only-name" title={name}>{inProjectLabel({ name })}</span></>;

/** The row itself: the two-way choice, and how many rows the project has. Draws nothing without a project. */
export function ProjectOnlyRow<T>({ project, noun }: { project: ProjectOnly<T>; noun: readonly [one: string, many: string] }) {
  const { on, offered, choose, list } = project;
  if (!offered) return null;
  return (
    <div class="project-only">
      <Segmented kind="choice" label="Which ones to show" value={on ? "project" : "all"} onChange={(v) => choose(v === "project")} items={[
        { value: "project", label: <ProjectSegment project={project} /> },
        { value: "all", label: "Everything" },
      ]} />
      {/* There from the start, so the count is said when the choice changes. */}
      <span class="project-only-count num" role="status">{on ? `${list.length.toLocaleString()} ${list.length === 1 ? noun[0] : noun[1]}` : ""}</span>
    </div>
  );
}
