// "This workspace" or "All workspaces" over History (Labs: History by workspace). In a project the same line also holds "In Lisbon": the
// three are one question, how much of history to show, so they are one choice and never two rows that look alike. A project belongs to a
// workspace, so what is in it is looked for in this workspace's pages. With the switch off, or with one workspace and nothing from
// another, the line is ProjectOnly's own or nothing at all.
import { useEffect, useMemo } from "preact/hooks";
import { Segmented } from "@mini/kit";
import { historyPlaces } from "../core/historyWhere";
import type { HistoryEntry } from "../core/types";
import { everyWorkspace, setEveryWorkspace, workspaceHistoryOn, workspaceNames } from "../historyWhere";
import { mini } from "../mini";
import { allHistory, history, hostHistory, loadHostHistory } from "../state";
import { ProjectOnlyRow, ProjectSegment, pageOf, useProjectOnly, type ProjectOnly } from "./ProjectOnly";

const NONE: HistoryEntry[] = [];
export interface HistoryWhere {
  /** The choice is there to make. */
  offered: boolean;
  /** Every workspace is chosen, whether or not a project narrows the list just now. */
  every: boolean;
  /** Only this workspace's pages are listed or counted now. */
  hereOnly: boolean;
  workspace: string | undefined;
  /** What the list is taken from before a project, a search or a day narrows it, and what is listed. */
  all: HistoryEntry[];
  list: HistoryEntry[];
  /** This workspace's pages, whatever is listed now. */
  here: HistoryEntry[];
  unplaced: HistoryEntry[];
  project: ProjectOnly<HistoryEntry>;
}

export function useHistoryWhere(): HistoryWhere {
  const lab = workspaceHistoryOn.value, workspace = mini.context?.workspace, names = workspaceNames.value;
  const own = lab ? history.value : NONE, host = lab ? hostHistory.value : NONE;
  const places = useMemo(() => (lab && workspace ? historyPlaces(own, host, workspace) : null), [lab, workspace, own, host]);
  // The host tells nobody of a visit made in another workspace: its list is read again when all of them are asked for, and when the
  // person comes back to this window.
  const showing = lab && everyWorkspace.value;
  useEffect(() => {
    if (!showing) return;
    const read = () => { if (document.visibilityState !== "hidden") void loadHostHistory(); };
    read();
    addEventListener("focus", read);
    document.addEventListener("visibilitychange", read);
    return () => { removeEventListener("focus", read); document.removeEventListener("visibilitychange", read); };
  }, [showing]);
  const offered = !!places && (places.elsewhere || (names ? names.size > 1 : places.unplaced.length > 0));
  const here = offered && places ? places.here : allHistory.value;
  const project = useProjectOnly(here, pageOf);
  const every = offered && everyWorkspace.value, hereOnly = offered && (project.on || !every);
  const all = hereOnly ? here : allHistory.value;
  return { offered, every, hereOnly, workspace, all, list: project.on ? project.list : all, here, unplaced: offered && places ? places.unplaced : NONE, project };
}

type Show = "project" | "here" | "every";
export function HistoryWhereRow({ where }: { where: HistoryWhere }) {
  const { offered, every, project, list } = where;
  if (!offered) return <ProjectOnlyRow project={project} noun={["page", "pages"]} />;
  const choose = (v: Show) => {
    if (project.offered) project.choose(v === "project");
    if (v !== "project") setEveryWorkspace(v === "every");
  };
  const count = `${list.length.toLocaleString()} ${list.length === 1 ? "page" : "pages"}`;
  return (
    <div class="project-only">
      <Segmented<Show> kind="choice" label="Which ones to show" value={project.on ? "project" : every ? "every" : "here"} onChange={choose} items={[
        ...(project.offered ? [{ value: "project" as const, label: <ProjectSegment project={project} /> }] : []),
        { value: "here", label: "This workspace" },
        { value: "every", label: "All workspaces" },
      ]} />
      {/* The head already shows how many there are; a project's part of them is only said here. Spoken for each. */}
      <span class={project.on ? "project-only-count num" : "sr-only"} role="status">{count}</span>
    </div>
  );
}
