// The projects of the workspace in front, read through Capital's own action and read again when one changes; and what every list and
// form of Capital needs of them, handed down so that a row only has to name its project.
import { mini } from "@mini/sdk";
import { createContext } from "preact";
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { explain, type Row } from "../core";
import type { MoreItem } from "../MoreMenu";
import { type Project, projectIdOf, readProject } from "./projectModel";

const NONE: Project[] = [];
/** How long to gather changes before the projects are read again. */
const GATHER_MS = 150;
export interface Held { loaded: boolean; projects: Project[]; /** Why they could not be read; "" when they were. */ error: string; /** Reads them again, and answers them. */ read: () => Promise<Project[]> }

export function useHeldProjects(workspace: string | undefined): Held {
  const [held, setHeld] = useState<{ workspace: string | undefined; projects: Project[] } | null>(null), [error, setError] = useState(""), asked = useRef(0);
  const read = useCallback(async () => {
    const mine = ++asked.current;
    try {
      const r = await mini.call<{ projects?: Row[] } | undefined>("capital.project.list.v1", { expectedWorkspace: workspace });
      const projects = (r?.projects ?? []).flatMap(one => readProject(one) ?? []);
      if (mine === asked.current) { setHeld({ workspace, projects }); setError(""); }
      return projects;
    } catch (e) { if (mine === asked.current) setError(explain(e)); return NONE; }
  }, [workspace]);
  useEffect(() => {
    setError("");
    void read();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const off = mini.on("storage.changed", change => {
      if (change.workspace !== workspace || !String(change.key ?? "").startsWith("capital.projects.")) return;
      clearTimeout(timer);
      timer = setTimeout(() => void read(), GATHER_MS);
    });
    return () => { asked.current++; clearTimeout(timer); off?.(); };
  }, [read]);
  const mine = held && held.workspace === workspace ? held : null;
  return useMemo(() => ({ loaded: mine !== null, projects: mine?.projects ?? NONE, error, read }), [mine, error, read]);
}

export interface Rows { hours: Row[]; items: Row[] }
export interface ProjectsUse {
  projects: Project[];
  /** The project a row is in. One that was deleted is no project any more. */ of: (row: Row) => Project | undefined;
  byId: (id: string) => Project | undefined;
  /** Go to a project's page, or with null to the list of them. */ open: (id: string | null) => void;
  /** The project the next hour is planned for, "" for none. */ forNext: string; setForNext: (id: string) => void;
  /** Ask which project these go in. */ choose: (rows: Rows) => void;
  /** Make a project, and tell its id. */ create: (then?: (id: string) => void) => void;
}
const NOWHERE: ProjectsUse = { projects: NONE, of: () => undefined, byId: () => undefined, open: () => {}, forNext: "", setForNext: () => {}, choose: () => {}, create: () => {} };
export const ProjectsContext = createContext<ProjectsUse | null>(null);
export const useProjects = (): ProjectsUse => useContext(ProjectsContext) ?? NOWHERE;

/** What the menu of an hour or a backlog item offers of projects: nothing before there is one. */
export function useProjectItems(): (row: Row, list: "hours" | "items") => MoreItem[] {
  const use = useContext(ProjectsContext);
  return (row, list) => {
    if (!use?.projects.length) return [];
    const mine = use.byId(projectIdOf(row));
    return [{ label: mine ? "Move to another project…" : "Put in a project…", onSelect: () => use.choose({ hours: list === "hours" ? [row] : [], items: list === "items" ? [row] : [] }) }];
  };
}
