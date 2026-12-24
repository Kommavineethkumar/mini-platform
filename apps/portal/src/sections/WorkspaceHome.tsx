// A workspace's Home, the first tab of its sheet on the Projects page: the apps to open there, its projects, what the team is working
// from in the workspace and in them, and what is next on the workspace's own board and in the days ahead. Made of the parts of a project's Home. Every row
// is a view over records the person can already read and opens where it lives; nothing here writes.
import { useMemo, useState } from "preact/hooks";
import { LinkButton, Section } from "@mini/kit";
import { mayWriteTasks } from "../answerHere";
import { datesSaid } from "../comingUp";
import { isForbidden } from "../host";
import { useResource } from "../kitx";
import * as api from "../portal";
import { rollupProjects, summaryMap, type ProjectRow } from "../projects";
import { useSession } from "../session";
import { TEAM_LIMIT } from "../teamItems";
import type { OrgTask } from "../types";
import { bare } from "../util";
import { attentionWords, boardWork, projectsHere, projectsIn, type ProjectHere } from "../workspaceHome";
import { meOf } from "./answerParts";
import { ComingUp, useComingUp } from "./ComingUp";
import { WorkspaceApps } from "./ProjectApps";
import { HomeParts, NextTasks, firstOf } from "./ProjectHome";
import { openBoard } from "./Projects";
import { NotChecked, WorkspaceItems } from "./TeamItems";

/** A read that fails takes only its own part with it; one this person may not make has nothing to say. */
async function part<T>(read: Promise<T>): Promise<{ data: T | null; failed: boolean }> {
  try { return { data: await read, failed: false }; } catch (e) { return { data: null, failed: !isForbidden(e) }; }
}

/**
 * The projects of the workspace that are going on. These are the reads of the Projects page the sheet lies on, answered from what it has
 * just read, so they are made again when that page has a new `row` and not on a change of their own (`[]`). Undefined until then.
 */
function useProjectsIn(row: ProjectRow, today: string) {
  const s = useSession(), org = bare(s.org.id), ws = bare(row.workspaceId);
  const { data, loading, reload } = useResource(async () => {
    const [tasks, details, sums] = await Promise.all([part(api.orgTasks(org)), part(api.projects(ws)), part(api.projectSummaries(ws))]);
    return { tasks: tasks.data, details: details.data, sums: sums.data, failed: tasks.failed || details.failed || sums.failed };
  }, [row], false, []);
  const rows = useMemo(() => data && projectsIn(rollupProjects({
    workspaces: s.org.workspaces.filter((w) => bare(w.id) === ws), tasks: data.tasks ?? [], meId: s.me.user.id, today, orgAdmin: s.isAdmin, orgRole: s.role,
    extra: new Map((data.details ?? []).map((p) => [bare(p.id), p])), summaries: data.sums ? summaryMap(data.sums) : undefined,
  }), ws), [data, s.org.workspaces, s.me.user.id, today, s.isAdmin, s.role, ws]);
  return { rows, counted: !!data?.tasks, failed: !!data?.failed, loading, reload };
}

const NO_PROJECTS: readonly ProjectRow[] = [];

export function WorkspaceHome({ row, tasks, today }: { row: ProjectRow; tasks: OrgTask[] | undefined; today: string }) {
  const s = useSession();
  const projects = useProjectsIn(row, today);
  const here = useMemo(() => projectsHere(projects.rows ?? [], today, projects.counted), [projects.rows, today, projects.counted]);
  const work = useMemo(() => boardWork(tasks ?? [], row.workspaceId, s.me.user.id, today), [tasks, row.workspaceId, s.me.user.id, today]);
  const place = { kind: "workspace" as const, id: bare(row.workspaceId) };
  // A date that a project's line above says is not said again; behind "Show all" it is not on screen.
  const said = useMemo(() => datesSaid(here.slice(0, TEAM_LIMIT)), [here]);
  const coming = useComingUp(place, projects.rows ?? NO_PROJECTS, today, said);
  const nothing = tasks !== undefined && !work.total && !work.inReview && !here.length && !coming.rows.length && !coming.failed;
  return (
    <HomeParts>
      <WorkspaceApps row={row} />
      {here.length > 0 && <ProjectsHere rows={here} name={row.workspaceName} failed={projects.failed} checking={projects.loading} onRetry={() => void projects.reload()} />}
      {projects.rows && <WorkspaceItems row={row} projects={projects.rows} none={nothing && <p class="muted pt-team-note">
        Nothing is going on here right now.{mayWriteTasks(meOf(s), row.workspaceId, null) && " Keep a board, note or file for the team from its own menu and it shows up here."}
      </p>} />}
      {/* The sheet's own button opens the board, so this has none. */}
      {(tasks === undefined || work.total > 0 || work.inReview > 0) && <Section title="Next up" sub={firstOf(work.total)}>
        {tasks === undefined ? <div class="muted">Task list unavailable.</div>
          : work.total === 0 ? <p class="muted pt-team-note">Every open task on this board is waiting for review.</p>
          : <NextTasks items={work.next} today={today} label={`Next tasks in ${row.name}`} onOpen={(t) => openBoard(s, { workspaceId: row.workspaceId, task: t.id })} />}
      </Section>}
      <ComingUp coming={coming} place={place} name={row.workspaceName} onTarget={(project) => s.go("projects", { project, at: String(Date.now()) })} />
    </HomeParts>
  );
}

/** One line for each project: its name and the one thing to say about it. A press opens its sheet in place of this one. */
function ProjectsHere({ rows, name, failed, checking, onRetry }: { rows: readonly ProjectHere[]; name: string; failed: boolean; checking: boolean; onRetry: () => void }) {
  const s = useSession();
  const [all, setAll] = useState(false);
  // `at` makes it a new visit, also when a link to that same project led here before.
  const open = (r: ProjectRow) => s.go("projects", { project: r.key, at: String(Date.now()) });
  return (
    <Section title="Projects here" sub={attentionWords(rows) || undefined}>
      <div>
        <ul class="portal-list" aria-label={`Projects in ${name}`}>
          {(all ? rows : rows.slice(0, TEAM_LIMIT)).map(({ row: r, fact }) => (
            <li key={r.key} class="portal-row">
              <button type="button" class="portal-rowbtn" onClick={() => open(r)} aria-label={`${[r.name, fact.text].filter(Boolean).join(". ")}. Open the project`}>
                <span class="ell" style={{ flex: 1, minWidth: 0, fontSize: "var(--fs-body)" }}>{r.name}</span>
                {fact.text && <span class="muted num" style={{ flex: "none", fontSize: "var(--fs-meta)", color: fact.tint === "danger" ? "var(--danger-ink)" : fact.tint ? "var(--warn-ink)" : undefined }}>{fact.text}</span>}
              </button>
            </li>
          ))}
        </ul>
        {rows.length > TEAM_LIMIT && <div class="portal-showmore"><LinkButton tone="muted" expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all (${rows.length})`}</LinkButton></div>}
      </div>
      {failed && <NotChecked words="Some of this could not be checked." checking={checking} onRetry={onRetry} />}
    </Section>
  );
}
