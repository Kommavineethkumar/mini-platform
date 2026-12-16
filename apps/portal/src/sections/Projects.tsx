// Project hub: every project the person can see, with progress, overdue work and their own share, and a way into the
// Team board. Counts come from the server's project summaries (`GET /workspaces/{ws}/projects/summary`) when the portal
// has them, otherwise from one `GET /orgs/{o}/tasks` and one pass over it (projects.ts). Cards or a roadmap.
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Pill, Segmented, Select, SegBar, Stat } from "@mini/kit";
import * as api from "../portal";
import { mini, plainError } from "../host";
import { ImportProjectDialog } from "./ProjectMove";
import { EmptyState, LoadingRows, Note, Page, SearchBox, toast, useDebounced, useResource, PageHead } from "../kitx";
import { Fold } from "../fold";
import { useSession, type Session } from "../session";
import { subscribeLive } from "../live";
import { currentProjectHome, rememberProjectHome, retireProjectHome, verifyProjectHome } from "../projectScope";
import { HEALTH_KIND, HEALTH_LABEL, STATUS_KIND, STATUS_LABEL, boardContext, dueText, filterRows, isoDay, rollupProjects, sortRows, summaryMap, tasksOf, totals, type ProjectRow, type RowScope, type RowSort } from "../projects";
import { bare, fmtDate, plural } from "../util";
import { NoticeItems, ProjectUnavailable, useAccessNotices } from "./AccessNotices";
import { ProjectSheet } from "./ProjectSheet";
import { Roadmap } from "./Roadmap";
import type { AccessNotice, Project, ProjectSummary } from "../types";

export const TEAMBOARD_APP = "dev.mini.teamboard";

/**
 * Open the Team board for a project (or a workspace's own board), or for one task. The board opens in the project's
 * own workspace (owner decision 2): the shell switches there first when the person is somewhere else.
 */
export function openBoard(s: Session, where: { workspaceId: string; projectId?: string | null; task?: string; name?: string }) {
  try {
    const context = boardContext(s.account, s.org.id, where.workspaceId, where.projectId);
    mini.ui.openView({ app: TEAMBOARD_APP, view: "main", context, params: { account: s.account, org: bare(s.org.id), workspace: bare(where.workspaceId), project: where.projectId ? bare(where.projectId) : undefined, task: where.task } });
  } catch {
    toast("Board could not be opened. Check that it is installed for this workspace.", "error");
  }
}

const SCOPES: { value: RowScope; label: string }[] = [{ value: "all", label: "All" }, { value: "mine", label: "Yours" }, { value: "attention", label: "Needs attention" }];
const SORTS: { value: RowSort; label: string }[] = [{ value: "attention", label: "Needs attention first" }, { value: "name", label: "By name" }, { value: "progress", label: "Least done first" }];
type View = "cards" | "roadmap";

export function Projects() {
  const s = useSession();
  const { project, workspace, view } = s.nav.params;
  return <ScopedProjects key={JSON.stringify([s.account, s.me.user.id, s.org.id, project, workspace, view])} session={s} />;
}

function ScopedProjects({ session: s }: { session: Session }) {
  const org = bare(s.org.id);
  const today = isoDay();
  const [importing, setImporting] = useState(false);
  const params = s.nav.params;
  const cancelHome = () => retireProjectHome(params);
  // Retire an in-flight return on current membership changes, but retain ordinary selection through sign-out.
  useLayoutEffect(() => {
    const cancelChecked = () => { if (currentProjectHome(params, s.account)?.checked) cancelHome(); };
    const stop = subscribeLive(scopes => { if (scopes.has("members") || scopes.has("tree")) cancelChecked(); });
    return () => { stop(); cancelChecked(); };
  }, [params]);
  const wsKey = JSON.stringify(s.org.workspaces.map(w => [w.id, w.projects.map(p => p.id).sort()]));
  const detailsRoster = useRef(wsKey);
  const summariesRoster = useRef(wsKey);
  // Tasks can supply whole boards missing from the tree. Keep them only for this visit to
  // this roster, even when the same projects return before an intervening read finishes.
  const taskRoster = useMemo(() => ({ org, wsKey }), [org, wsKey]);
  const tasks = useResource(async () => ({
    roster: taskRoster, rows: await api.orgTasks(org, {}, s.account),
  }), [taskRoster], false, ["tasks"]);
  const taskRows = tasks.data?.roster === taskRoster ? tasks.data.rows : undefined;
  // Extra project fields (description, status, target date, lead) when the portal sends them; a failure only loses those.
  // It declares no `live` scope, so it reloads on every flush: project create, delete, import and access changes never
  // reach the host (crates/mini-portal/src/events.rs), and only a flush of some other kind brings them in.
  const extra = useResource(async () => {
    const changed = detailsRoster.current !== wsKey;
    detailsRoster.current = wsKey;
    const home = currentProjectHome(params, s.account);
    const waiting = home?.checked && verifyProjectHome(home, s.me) ? home : undefined;
    const read = () => Promise.all(s.org.workspaces.map(w => {
      const id = bare(w.id);
      if (waiting?.scope.workspace === id) {
        return waiting.list ??= api.projects(id, { account: s.account, org, signal: waiting.stop.signal }).catch(() => null);
      }
      return api.projects(id).catch(() => null);
    }));
    const lists = await (changed ? api.withFreshPortalReads(read) : read());
    const available = lists.filter((list): list is Project[] => list !== null);
    const exact = waiting && (await waiting.list)?.filter(p => p && typeof p.id === "string" && bare(p.id) === waiting.scope.project);
    const project = waiting && s.org.workspaces.find(w => bare(w.id) === waiting.scope.workspace)
      ?.projects.find(p => bare(p.id) === waiting.scope.project);
    const proved = !!project && exact?.length === 1 && Object.hasOwn(exact[0], "role") && exact[0].role === project.role;
    return { rows: new Map(available.flat().map(p => [bare(p.id), p])),
      partial: available.length !== lists.length, resume: waiting ? { waiting, proved } : undefined };
  }, [org, wsKey]);
  // Server rollups (migration 9). `undefined` from a portal without the route: the tasks are rolled up here instead.
  const summaries = useResource(async () => {
    const changed = summariesRoster.current !== wsKey;
    summariesRoster.current = wsKey;
    const read = () => Promise.all(s.org.workspaces.map((w) => api.projectSummaries(bare(w.id)).catch(() => null)));
    const lists = await (changed ? api.withFreshPortalReads(read) : read());
    const got = lists.filter((l): l is ProjectSummary[] => l !== null);
    return got.length ? summaryMap(got.flat()) : undefined;
  }, [org, wsKey], false, ["tasks", "tree"]);

  const [q, setQ] = useState("");
  const typed = useDebounced(q); // the list follows the search box 250 ms after the last keystroke
  const [scope, setScope] = useState<RowScope>("all");
  const [ws, setWs] = useState(s.nav.params.workspace ?? "");
  const [sort, setSort] = useState<RowSort>("attention");
  const [view, setView] = useState<View>(s.nav.params.view === "roadmap" ? "roadmap" : "cards");
  const [openKey, setOpenKey] = useState<{ key: string; tab?: string } | null>(s.nav.params.project ? { key: s.nav.params.project } : null);

  const all = useMemo(() => rollupProjects({ workspaces: s.org.workspaces, tasks: taskRows ?? [], meId: s.me.user.id, today, orgAdmin: s.isAdmin, orgRole: s.role, extra: extra.data?.rows, summaries: summaries.data }),
    [s.org.workspaces, taskRows, extra.data, summaries.data, s.me.user.id, today, s.isAdmin, s.role]);
  const rows = useMemo(() => sortRows(filterRows(all, { q: typed, workspace: ws, scope }), sort), [all, typed, ws, scope, sort]);
  const sum = totals(all);
  const open = all.find((r) => r.key === openKey?.key) ?? null;
  useLayoutEffect(() => {
    const evidence = extra.data?.resume;
    if (extra.loading || extra.error || !evidence || currentProjectHome(params, s.account) !== evidence.waiting) return;
    const { waiting, proved } = evidence;
    const row = proved && !openKey && mini.visible !== false && verifyProjectHome(waiting, s.me) && all.find(r => r.kind === "project"
      && r.workspaceId === waiting.scope.workspace && r.projectId === waiting.scope.project);
    cancelHome();
    if (row) setOpenKey({ key: row.key });
  }, [extra.data, extra.loading, extra.error, params, s.me, all, openKey]);
  const missingTaskList = taskRows === undefined;
  const retrying = useRef<typeof taskRoster>();
  const retryTasks = async () => {
    if (retrying.current === taskRoster || tasks.loading || !tasks.error) return;
    retrying.current = taskRoster;
    try { await tasks.reload(); }
    finally { if (retrying.current === taskRoster) retrying.current = undefined; }
  };
  const taskState = missingTaskList ? { checking: !tasks.error, retry: tasks.error ? retryTasks : undefined } : undefined;
  const loadingCounts = missingTaskList && !tasks.error && summaries.data === undefined;
  const unknownTotals = missingTaskList && (!all.length || all.some(r => r.countsFrom !== "server"));
  const reloadAll = () => Promise.all([tasks.reload(), extra.reload(), summaries.reload(), s.reloadMe()]).then(() => undefined);
  // Projects (and workspaces) this person lost sit in the list as "Removed" rows until they dismiss them (PTL-23).
  const notices = useAccessNotices();
  const lost = scope === "all" && !ws ? lostMatching(notices.list, typed) : [];
  const inCards = view === "cards" && rows.length > 0;
  const live = rows.filter((r) => r.status !== "archived");
  const archived = rows.filter((r) => r.status === "archived");
  const card = (r: ProjectRow) => <li key={r.key}><ProjectCard row={r} today={today}
    countsStatus={missingTaskList && r.countsFrom !== "server" ? (tasks.error ? "unavailable" : "loading") : "known"}
    onOpen={() => {
      cancelHome();
      if (r.projectId) rememberProjectHome(params, s.me, { account: s.account, viewer: bare(s.me.user.id), org, workspace: r.workspaceId, project: r.projectId });
      setOpenKey({ key: r.key });
    }} onBoard={() => { cancelHome(); openBoard(s, r); }} /></li>;

  return (
    <Page>
      <PageHead title="Projects" sub="Progress, overdue work and what is yours, across every project you can see." count={all.filter((r) => r.kind === "project").length || undefined}
        right={s.isAdmin ? <Button kind={all.length > 0 ? "primary" : undefined} icon="plus" onClick={() => s.go("adminws")}>New project</Button> : undefined}
        more={s.isAdmin ? [{ label: "Import project…", icon: "upload", onClick: () => { cancelHome(); setImporting(true); } }] : undefined} />
      {s.nav.params.project && openKey?.key === s.nav.params.project && !open && <ProjectUnavailable id={s.nav.params.project} onChanged={notices.reload} />}

      <div class="portal-stats" aria-live="polite">
        <StatCard n={sum.open} label="Open tasks" loading={unknownTotals} />
        {/* The other counts show only when they say something: a zero is not news. */}
        {!unknownTotals && sum.overdue > 0 && <StatCard n={sum.overdue} label="Overdue" loading={false} tone="danger" />}
        {!missingTaskList && sum.mineOpen > 0 && <StatCard n={sum.mineOpen} label="Assigned to you" loading={false} />}
        {!unknownTotals && sum.attention > 0 && <StatCard n={sum.attention} label="Need attention" loading={false} tone="warn" />}
      </div>

      {tasks.error && <Note icon="warn">Task counts are not available right now: {plainError(tasks.error)} <Button size="sm" onClick={retryTasks}>Try again</Button></Note>}
      {extra.data?.partial && <Note icon="warn">Some project details couldn’t be loaded. Project names and available details are still shown.{" "}
        <Button size="sm" disabled={extra.loading} onClick={() => void extra.reload()}>Retry project details</Button>
      </Note>}

      <div class="portal-toolbar" role="search">
        <Segmented<View> label="View" items={[{ value: "cards", label: "Cards" }, { value: "roadmap", label: "Roadmap" }]} value={view} onChange={value => { cancelHome(); setView(value); }} />
        <SearchBox value={q} onInput={value => { cancelHome(); setQ(value); }} placeholder="Search projects" />
      </div>
      <Fold id="projects-filters" title="Filters" sub="Show, workspace and order" autoOpen={scope !== "all" || !!ws || sort !== "attention"}>
        <div class="portal-toolbar">
          <Segmented<RowScope> label="Show" items={SCOPES} value={scope} onChange={value => { cancelHome(); setScope(value); }} />
          {s.org.workspaces.length > 1 && <Select label="" width={180} value={ws} options={[{ value: "", label: "Every workspace" }, ...s.org.workspaces.map((w) => ({ value: bare(w.id), label: w.name }))]} onChange={value => { cancelHome(); setWs(value); }} />}
          {view === "cards" && <Select<RowSort> label="" width={190} value={sort} options={SORTS} onChange={value => { cancelHome(); setSort(value); }} />}
        </div>
      </Fold>

      {!inCards && lost.length > 0 && (
        <ul class="portal-list" aria-label="Projects you lost access to"><NoticeItems list={lost} onChanged={notices.reload} /></ul>
      )}
      {loadingCounts && all.length === 0 ? <LoadingRows rows={4} /> : all.length === 0 ? (
        <EmptyState icon="kanban" title="No projects yet" sub={s.isAdmin ? "Create a workspace and a project, then add the people who work on it." : "You have not been added to a project. A workspace admin can add you."}
          action={s.isAdmin ? <Button kind="primary" onClick={() => s.go("adminws")}>Create a project</Button> : undefined} />
      ) : rows.length === 0 ? (
        <EmptyState icon="filter" title="No projects match" sub="Clear the search or show all projects." action={<Button onClick={() => { cancelHome(); setQ(""); setScope("all"); setWs(""); }}>Show all projects</Button>} />
      ) : view === "roadmap" ? (
        <Roadmap rows={rows} today={today} onOpen={(key, tab) => { cancelHome(); setOpenKey({ key, tab }); }} />
      ) : (
        <>
          {(live.length > 0 || lost.length > 0 || archived.length === 0) && <ul class="portal-cards portal-list" aria-label="Projects">
            <NoticeItems list={lost} onChanged={notices.reload} />
            {live.map(card)}
          </ul>}
          {archived.length > 0 && <Fold id="projects-archived" title="Archived projects" sub={String(archived.length)} autoOpen={typed.trim() !== "" && live.length === 0}>
            <ul class="portal-cards portal-list" aria-label="Archived projects">{archived.map(card)}</ul>
          </Fold>}
        </>
      )}

      {importing && <ImportProjectDialog org={org} workspaces={s.org.workspaces.map((w) => ({ id: bare(w.id), name: w.name }))} onClose={() => setImporting(false)} onImported={reloadAll} />}
      {open && <ProjectSheet row={open} taskState={taskState} tasks={taskRows === undefined ? undefined : tasksOf(open, taskRows)} today={today} initialTab={openKey?.tab} onLeaveHome={cancelHome} onClose={() => { cancelHome(); setOpenKey(null); }} onChanged={reloadAll} />}
    </Page>
  );
}

/** The notices a search still matches: by the project or workspace name, as the project rows are. */
export function lostMatching(list: AccessNotice[], q: string): AccessNotice[] {
  const t = q.trim().toLowerCase();
  return t ? list.filter((n) => n.scopeName.toLowerCase().includes(t)) : list;
}

function StatCard({ n, label, loading, tone }: { n: number; label: string; loading: boolean; tone?: "danger" | "warn" }) {
  return (
    <div class="card" style={{ padding: "var(--sp-25) var(--sp-35)" }}>
      <Stat n={<span class="num" style={{ color: tone ? `var(--${tone}-ink)` : undefined }}>{loading ? "–" : n}</span>} label={label} size={22} />
    </div>
  );
}

/** Done, open and overdue as one bar, with the same numbers in words for screen readers and colour-blind readers. */
export function Progress({ row }: { row: Pick<ProjectRow, "total" | "done" | "open" | "overdue" | "pct"> }) {
  const words = row.total ? `${row.done} of ${row.total} done${row.overdue ? `, ${row.overdue} overdue` : ""}` : "No tasks yet";
  return (
    <div class="portal-meter">
      <div role="img" aria-label={words}>
        {row.total ? <SegBar height={6} parts={[[row.done, "var(--ok)"], [Math.max(0, row.open - row.overdue), "var(--progress)"], [row.overdue, "var(--danger)"]]} /> : <div style={{ height: 6, borderRadius: 3, background: "var(--fill2)" }} />}
      </div>
      <div class="muted" style={{ fontSize: "var(--fs-meta)", display: "flex", gap: "var(--sp-2)" }} aria-hidden="true">
        <span class="num">{row.total ? `${row.done} of ${row.total} done` : "No tasks yet"}</span>
        {row.total > 0 && <span class="num" style={{ marginLeft: "auto" }}>{row.pct}%</span>}
      </div>
    </div>
  );
}

function ProjectCard({ row, today, countsStatus, onOpen, onBoard }: { row: ProjectRow; today: string; countsStatus: "known" | "loading" | "unavailable"; onOpen: () => void; onBoard: () => void }) {
  return (
    <article class="card" style={{ padding: "var(--sp-3)", display: "flex", flexDirection: "column", gap: "var(--sp-25)", height: "100%", boxSizing: "border-box" }} aria-label={row.name}>
      <div style={{ display: "flex", alignItems: "flex-start", gap: "var(--sp-2)", minWidth: 0 }}>
        <button type="button" class="portal-rowbtn" title="Details" onClick={onOpen} style={{ padding: "var(--sp-05) var(--sp-1)", margin: "-2px -4px", flexDirection: "column", alignItems: "flex-start", gap: 1 }}>
          <span class="ell" style={{ fontWeight: 650, fontSize: "var(--fs-title)", maxWidth: "100%" }}>{row.name}</span>
          <span class="muted ell" style={{ fontSize: "var(--fs-meta)", maxWidth: "100%" }}>{row.kind === "workspace" ? "Workspace board" : row.workspaceName}{row.targetDate ? ` · Target ${fmtDate(Date.parse(`${row.targetDate}T00:00:00`))}` : ""}{row.leadName ? ` · Lead ${row.leadName}` : ""}</span>
        </button>
        {(countsStatus === "known" || row.healthFrom !== "tasks") && <Pill kind={HEALTH_KIND[row.health]} dot>{HEALTH_LABEL[row.health]}</Pill>}
      </div>
      {row.description && <div class="muted" style={{ fontSize: "var(--fs-sm)", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{row.description}</div>}
      {countsStatus === "known" ? <Progress row={row} /> : <span class="muted">
        {countsStatus === "loading" ? "Checking task counts…" : "Task counts unavailable"}
      </span>}
      {/* At most three pills, the most pressing first. The rest, and the person's role, are in the project's sheet. */}
      <div style={{ display: "flex", gap: "var(--sp-15)", flexWrap: "wrap" }}>
        {[
          row.status && row.status !== "active" && <Pill key="status" kind={STATUS_KIND[row.status]}>{STATUS_LABEL[row.status]}</Pill>,
          row.overdue > 0 && <Pill key="overdue" kind="danger">{plural(row.overdue, "overdue task")}</Pill>,
          row.blocked > 0 && <Pill key="blocked" kind="warn">{row.blocked} blocked</Pill>,
          row.mineOpen > 0 && <Pill key="yours" kind="progress">{row.mineOpen} yours</Pill>,
          row.nextMilestone && <Pill key="milestone" kind="neutral" icon="flag">Milestone {dueText(row.nextMilestone, today).toLowerCase()}</Pill>,
          !row.nextMilestone && row.nextDue && row.overdue === 0 && <Pill key="due" kind="neutral">{dueText(row.nextDue, today)}</Pill>,
        ].filter(Boolean).slice(0, 3)}
      </div>
      <div style={{ display: "flex", gap: "var(--sp-15)", marginTop: "auto", flexWrap: "wrap" }}>
        <Button size="sm" icon="kanban" onClick={onBoard}>Open board</Button>
      </div>
    </article>
  );
}
