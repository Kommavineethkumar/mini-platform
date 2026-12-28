// Project hub: every project the person can see, with progress, overdue work and their own share, and a way into the
// Team board. Counts come from the server's project summaries (`GET /workspaces/{ws}/projects/summary`) when the portal
// has them, otherwise from one `GET /orgs/{o}/tasks` and one pass over it (projects.ts). Cards or a roadmap.
import { useMemo, useRef, useState } from "preact/hooks";
import { Button, Chip, ChipGroup, LinkButton, Pill, Segmented, SegBar, Stat } from "@mini/kit";
import * as api from "../portal";
import { appsAt, mini, plainError } from "../host";
import { ImportProjectDialog } from "./ProjectMove";
import { EmptyState, LoadingRows, MoreMenu, Note, Page, QuietSelect, SaysFound, SearchBox, toast, useDebounced, useResource, PageHead } from "../kitx";
import { useChoice } from "../choice";
import { emptyBoardRow } from "../emptyBoard";
import { Fold } from "../fold";
import { appsIn } from "../itemDiscussions";
import { useSession, type Session } from "../session";
import { HEALTH_KIND, HEALTH_LABEL, STATUS_KIND, STATUS_LABEL, boardContext, dueText, filterRows, isClosed, isoDay, placeWords, rollupProjects, scopeCounts, sortRows, summaryMap, targetAway, tasksOf, totals, type ProjectRow, type RowScope, type RowSort } from "../projects";
import { bare, fmtDate, plural } from "../util";
import { NoticeItems, ProjectUnavailable, useAccessNotices } from "./AccessNotices";
import { ProjectSheet } from "./ProjectSheet";
import { Roadmap } from "./Roadmap";
import { ProjectOffers } from "./ProjectShares";
import { StartProject } from "./StartLike";
import { NewMark, useProjectNews } from "./SinceLooked";
import { WorkspaceUnavailable } from "./WorkspaceUnavailable";
import { WriteUpProjects } from "./WriteUp";
import { toWrite } from "../portfolioDigest";
import { placesToStart } from "../projectLike";
import type { AccessNotice, Project, ProjectSummary } from "../types";
import { Panel, Rows, List } from "../moves";

export const TEAMBOARD_APP = "dev.mini.teamboard";

/**
 * Open the Team board for a project (or a workspace's own board), or for one task. The board opens in the project's
 * own workspace (owner decision 2): the shell switches there first when the person is somewhere else.
 * A new team often does not have the board yet: it says so by name, with the way to get it.
 */
export async function openBoard(s: Session, where: { workspaceId: string; projectId?: string | null; task?: string; name?: string }) {
  try {
    const context = boardContext(s.account, s.org.id, where.workspaceId, where.projectId);
    // Not known (an older Mini, a host that does not answer): opened as before, and Mini says what it says.
    const apps = await appsAt(context).then(appsIn, () => null), board = apps?.get(TEAMBOARD_APP);
    if (apps && !board?.on) {
      // Its settings page is only for an app that is here; one that is not shows among those to get.
      const params = board ? { appId: TEAMBOARD_APP } : { tab: "apps", show: TEAMBOARD_APP };
      toast(board ? "The Board app is turned off here." : "The Board app is not installed yet.", "error",
        { label: board ? "Show it in the Library" : "Get Board", run: () => mini.ui.openView({ app: "core", view: "library", params }) });
      return;
    }
    mini.ui.openView({ app: TEAMBOARD_APP, view: "main", context, params: { account: s.account, org: bare(s.org.id), workspace: bare(where.workspaceId), project: where.projectId ? bare(where.projectId) : undefined, task: where.task } });
  } catch {
    toast("Board could not be opened. Check that it is installed for this workspace.", "error");
  }
}

const SCOPES: { value: RowScope; label: string }[] = [{ value: "all", label: "All" }, { value: "mine", label: "Yours" }, { value: "attention", label: "Needs attention" }, { value: "overdue", label: "With overdue tasks" }];
const SORTS: { value: RowSort; label: string }[] = [{ value: "attention", label: "Needs attention first" }, { value: "date", label: "Next date first" }, { value: "name", label: "By name" }, { value: "progress", label: "Least done first" }];
type View = "cards" | "roadmap";
const VIEWS: readonly View[] = ["cards", "roadmap"];

export function Projects() {
  const s = useSession();
  const { project, openWorkspace, workspace, view, at } = s.nav.params;
  return <ScopedProjects key={JSON.stringify([s.account, s.me.user.id, s.org.id, project, openWorkspace, workspace, view, at])} session={s} />;
}

function ScopedProjects({ session: s }: { session: Session }) {
  const org = bare(s.org.id);
  const today = isoDay();
  const [importing, setImporting] = useState(false);
  const [starting, setStarting] = useState(false);
  const headEnd = useRef<HTMLDivElement>(null);
  const [writeFrom, setWriteFrom] = useState<Element | null>(null);
  const wsKey = JSON.stringify(s.org.workspaces.map(w => [w.id, w.projects.map(p => p.id).sort()]));
  const detailsRoster = useRef(wsKey);
  const summariesRoster = useRef(wsKey);
  const tasks = useResource(() => api.orgTasks(org), [org], false, ["tasks"]);
  // Extra project fields (description, status, target date, lead) when the portal sends them; a failure only loses those.
  // It declares no `live` scope, so it reloads on every flush: project create, delete, import and access changes never
  // reach the host (crates/mini-portal/src/events.rs), and only a flush of some other kind brings them in.
  const extra = useResource(async () => {
    const changed = detailsRoster.current !== wsKey;
    detailsRoster.current = wsKey;
    const read = () => Promise.all(s.org.workspaces.map(w => api.projects(bare(w.id)).catch(() => null)));
    const lists = await (changed ? api.withFreshPortalReads(read) : read());
    const available = lists.filter((list): list is Project[] => list !== null);
    return { rows: new Map(available.flat().map(p => [bare(p.id), p])), unread: s.org.workspaces.filter((_, i) => lists[i] === null).map(w => bare(w.id)) };
  }, [org, wsKey]);
  // Server rollups (migration 9). `undefined` from a portal without the route: the tasks are rolled up here instead.
  const summaries = useResource(async () => {
    const changed = summariesRoster.current !== wsKey;
    summariesRoster.current = wsKey;
    // A failed read is told apart from a portal without the route, which has nothing to be missing.
    const read = () => Promise.all(s.org.workspaces.map((w) => api.projectSummaries(bare(w.id)).catch(() => undefined)));
    const lists = await (changed ? api.withFreshPortalReads(read) : read());
    const got = lists.filter((l): l is ProjectSummary[] => !!l);
    return { rows: got.length ? summaryMap(got.flat()) : undefined, unread: s.org.workspaces.filter((_, i) => lists[i] === undefined).map((w) => bare(w.id)) };
  }, [org, wsKey], false, ["tasks", "tree"]);

  const [q, setQ] = useState("");
  const typed = useDebounced(q); // the list follows the search box 250 ms after the last keystroke
  const [scope, setScope] = useState<RowScope>("all");
  const [ws, setWs] = useState((s.org.workspaces.length > 1 && s.nav.params.workspace) || "");
  // The page comes back the way it was left: cards or roadmap, and the order of the cards.
  const [sort, setSort] = useChoice<RowSort>("projects-order", SORTS.map((o) => o.value), "attention");
  const [view, setView] = useChoice<View>("projects-view", VIEWS, "cards", s.nav.params.view === "roadmap" ? "roadmap" : undefined);
  const [openKey, setOpenKey] = useState<{ key: string; tab?: string; milestone?: string } | null>(s.nav.params.project ? { key: s.nav.params.project } : s.nav.params.openWorkspace ? { key: `ws:${s.nav.params.openWorkspace}` } : null);

  const all = useMemo(() => rollupProjects({ workspaces: s.org.workspaces, tasks: tasks.data ?? [], meId: s.me.user.id, today, orgAdmin: s.isAdmin, orgRole: s.role, extra: extra.data?.rows, summaries: summaries.data?.rows }),
    [s.org.workspaces, tasks.data, extra.data, summaries.data, s.me.user.id, today, s.isAdmin, s.role]);
  const rows = useMemo(() => sortRows(filterRows(all, { q: typed, workspace: ws, scope }), sort), [all, typed, ws, scope, sort]);
  const counts = useMemo(() => scopeCounts(all, { q: typed, workspace: ws }), [all, typed, ws]);
  // A chip that would show nothing, or "Yours" when everything here is yours, is not a choice.
  const chips = SCOPES.filter(({ value }) => value === "all" || value === scope || (counts[value] > 0 && !(value === "mine" && counts.mine === counts.all)));
  const manyWorkspaces = s.org.workspaces.length > 1;
  const ordered = view === "cards";
  const filterSet = !!ws || (ordered && sort !== "attention");
  const sum = totals(all);
  const news = useProjectNews(all, tasks.data);
  // A workspace a link opens may have an empty board, so no card: only its sheet gets a row then.
  const linked = openKey && openKey.key === `ws:${s.nav.params.openWorkspace}` ? s.nav.params.openWorkspace : undefined;
  const emptyBoard = useMemo(() => (linked ? emptyBoardRow({ workspaces: s.org.workspaces, meId: s.me.user.id, today, orgAdmin: s.isAdmin, orgRole: s.role }, linked) : undefined),
    [linked, s.org.workspaces, tasks.data, extra.data, summaries.data, s.me.user.id, today, s.isAdmin, s.role]);
  const open = all.find((r) => r.key === openKey?.key) ?? emptyBoard ?? null;
  const missingTaskList = tasks.data === undefined;
  const loadingCounts = missingTaskList && !tasks.error && summaries.data?.rows === undefined;
  const unknownTotals = missingTaskList && (!all.length || all.some(r => r.countsFrom !== "server"));
  const reloadAll = () => Promise.all([tasks.reload(), extra.reload(), summaries.reload(), s.reloadMe()]).then(() => undefined);
  // Projects (and workspaces) this person lost sit in the list as "Removed" rows until they dismiss them (PTL-23).
  const notices = useAccessNotices();
  const lost = scope === "all" && !ws ? lostMatching(notices.list, typed) : [];
  // Offered once every read has answered or failed: a note made before that would miss projects' dates without saying so.
  const settled = [tasks, extra, summaries].every((r) => r.data !== undefined || !!r.error);
  const writable = settled ? toWrite(rows, typed).length : 0;
  const more = [
    // The "More" menu has gone, and has given focus back to its button, before the next one opens in its place.
    ...(writable ? [{ label: writable === 1 ? "Write up this project…" : "Write up these projects…", icon: "edit", onClick: () => { setTimeout(() => setWriteFrom(headEnd.current)); } }] : []),
    ...(s.isAdmin ? [{ label: "Import project…", icon: "upload", onClick: () => setImporting(true) }] : []),
  ];
  // Where they may create a project, the workspace the list is narrowed to first.
  const places = placesToStart(s.role, s.org.workspaces, ws);
  const newProject = <Button kind="primary" icon="plus" onClick={() => setStarting(true)}>New project</Button>;
  // With no project yet, the empty page has the button.
  const startsHere = places.length > 0 && all.length > 0;
  const bareYet = all.length === 0 && !loadingCounts && !tasks.error && !lost.length;
  const inCards = view === "cards" && rows.length > 0;
  const live = rows.filter((r) => r.status !== "archived");
  const archived = rows.filter((r) => r.status === "archived");
  const card = (r: ProjectRow) => <li key={r.key}><ProjectCard row={r} today={today} news={news.get(r.key)}
    countsStatus={missingTaskList && r.countsFrom !== "server" ? (tasks.error ? "unavailable" : "loading") : "known"}
    onOpen={() => setOpenKey({ key: r.key })} onBoard={() => openBoard(s, r)} /></li>;

  return (
    <Page>
      <PageHead title="Projects" sub={projectsLine(all.filter((r) => r.kind === "project").length)}
        right={(startsHere || more.length > 0) && <div ref={headEnd} style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)" }}>
          {startsHere && newProject}
          {more.length > 0 && <MoreMenu items={more} />}
        </div>} />
      <WriteUpProjects from={writable ? writeFrom : null} onClose={() => setWriteFrom(null)} input={{
        rows, filter: { scope, q: typed, workspace: s.org.workspaces.find((w) => ws && bare(w.id) === bare(ws))?.name }, manyWorkspaces,
        tasks: tasks.data ?? null, stale: !!tasks.error || s.offline, unread: { details: extra.data?.unread ?? [], rollups: summaries.data?.unread ?? [] }, today,
      }} />
      <ProjectOffers all onChanged={reloadAll} />
      {s.nav.params.project && openKey?.key === s.nav.params.project && !open && <ProjectUnavailable id={s.nav.params.project} onChanged={notices.reload} />}
      {/* The tasks can still name a board the tree leaves out. */}
      {linked && !open && (!missingTaskList || !!tasks.error) && <WorkspaceUnavailable id={linked} onChanged={notices.reload} />}

      {/* Nothing to count, order or search before there is a project: the page is its one next step. */}
      {!bareYet && <div class="portal-stats" aria-live="polite" aria-atomic="true">
        <StatCard n={sum.open} label="Open tasks" loading={unknownTotals} />
        {/* The other counts show only when they say something: a zero is not news. How many projects need attention is on their chip. */}
        {!unknownTotals && sum.overdue > 0 && <StatCard n={sum.overdue} label="Overdue" loading={false} tone="danger" />}
        {!missingTaskList && sum.mineOpen > 0 && <StatCard n={sum.mineOpen} label="Assigned to you" loading={false} />}
      </div>}

      {/* "You are offline" over the page says both already. */}
      {tasks.error && !s.offline && <Note icon="warn" action={<Button size="sm" onClick={() => tasks.reload()}>Try again</Button>}>Task counts are not available right now: {plainError(tasks.error)}</Note>}
      {!!extra.data?.unread.length && !s.offline && <Note icon="warn" action={<Button size="sm" disabled={extra.loading} onClick={() => void extra.reload()}>Retry project details</Button>}>
        Some project details couldn’t be loaded. Project names and available details are still shown.
      </Note>}

      {!bareYet && <div class="portal-toolbar" role="search">
        <Segmented<View> label="View" items={[{ value: "cards", label: "Cards" }, { value: "roadmap", label: "Roadmap" }]} value={view} onChange={setView} />
        <SearchBox value={q} onInput={setQ} placeholder="Search projects" page />
      </div>}
      {chips.length > 1 && <ChipGroup label="Show">
        {chips.map((c) => <Chip key={c.value} pressed={scope === c.value} count={counts[c.value]} onClick={() => setScope(c.value)}>{c.label}</Chip>)}
      </ChipGroup>}
      {/* The place and the order as one sentence. They start out plain, and only a changed one offers the way back. */}
      {(manyWorkspaces || ordered) && (all.length > 1 || filterSet) && <fieldset class="portal-sentence" aria-label="Where and in what order">
        {manyWorkspaces && <span>In <QuietSelect label="Workspace" value={ws} set={!!ws} words={(name, id) => `${id ? name : "every workspace"}${ordered ? "," : ""}`} options={[{ value: "", label: "Every workspace" }, ...s.org.workspaces.map((w) => ({ value: bare(w.id), label: w.name }))]} onChange={setWs} /></span>}
        {ordered && <QuietSelect label="Sort projects" value={sort} set={sort !== "attention"} words={(name) => (manyWorkspaces ? name.charAt(0).toLowerCase() + name.slice(1) : name)} options={SORTS} onChange={setSort} />}
        {filterSet && <LinkButton tone="muted" onClick={() => { setWs(""); if (ordered) setSort("attention"); }}>Clear</LinkButton>}
      </fieldset>}
      <SaysFound text={all.length > 0 && (typed.trim() || ws || scope !== "all") ? foundWords(rows) : ""} />
      {typed.trim() !== "" && all.length > 0 && <p class="muted" style={{ margin: "0 0 var(--sp-2)", fontSize: "var(--fs-sm)" }}><span class="num">{rows.filter((r) => r.kind === "project").length}</span> of {plural(all.filter((r) => r.kind === "project").length, "project")}</p>}

      <Panel shows={view}>
      {!inCards && lost.length > 0 && (
        <List class="portal-list" aria-label="Projects you lost access to"><NoticeItems list={lost} onChanged={notices.reload} /></List>
      )}
      {loadingCounts && all.length === 0 ? <LoadingRows rows={4} /> : all.length === 0 ? (
        <EmptyState icon="kanban" title="No projects yet" sub={places.length ? "Start one. Everyone in its workspace can open it." : s.isAdmin ? "A project lives in a workspace, so make that first." : s.org.workspaces.length ? "A workspace admin can start one, and it shows up here." : "You are not in a workspace yet. An admin can add you to one."}
          action={places.length ? newProject : s.isAdmin ? <Button kind="primary" onClick={() => s.go("adminws")}>Make a workspace</Button> : undefined} />
      ) : rows.length === 0 ? (
        <EmptyState icon="filter" title="No projects match" sub="Clear the search or show all projects." action={<Button onClick={() => { setQ(""); setScope("all"); setWs(""); }}>Show all projects</Button>} />
      ) : view === "roadmap" ? (
        <Roadmap rows={rows} today={today} onOpen={(key, tab, milestone) => setOpenKey({ key, tab, milestone })} />
      ) : (
        <>
          {(live.length > 0 || lost.length > 0 || archived.length === 0) && <Rows keys={[...lost.map((n) => n.id), ...live.map((r) => r.key)]} view={JSON.stringify([scope, ws])} class="portal-cards portal-list" aria-label="Projects">
            <NoticeItems list={lost} onChanged={notices.reload} />
            {live.map(card)}
          </Rows>}
          {archived.length > 0 && <Fold id="projects-archived" title="Archived projects" sub={String(archived.length)} autoOpen={typed.trim() !== "" && live.length === 0}>
            <List class="portal-cards portal-list" aria-label="Archived projects">{archived.map(card)}</List>
          </Fold>}
        </>
      )}
      </Panel>

      {starting && <StartProject projects={all} places={places} onClose={() => setStarting(false)} onChanged={reloadAll} />}
      {importing && <ImportProjectDialog org={org} workspaces={s.org.workspaces.map((w) => ({ id: bare(w.id), name: w.name }))} onClose={() => setImporting(false)} onImported={reloadAll} />}
      {open && <ProjectSheet row={open} tasks={tasks.data === undefined ? undefined : tasksOf(open, tasks.data)} today={today} ready={settled} initialTab={openKey?.tab} initialMilestone={openKey?.milestone} onClose={() => setOpenKey(null)} onChanged={reloadAll} />}
    </Page>
  );
}

/** What a search or a filter left, for the ear: a board of a workspace is not a project. */
const foundWords = (rows: readonly ProjectRow[]): string => {
  const boards = rows.filter((r) => r.kind !== "project").length, projects = rows.length - boards;
  const words = [projects && plural(projects, "project"), boards && plural(boards, "workspace board")].filter(Boolean).join(" and ");
  return words ? `${words} found` : "No projects match";
};

/** What the page holds, with the number in words rather than a bare count beside the line. */
export const projectsLine = (n: number) => `${n ? `${plural(n, "project")}. ` : ""}Progress, overdue work and what is yours, across every project you can see.`;

/** The notices a search still matches: by the project or workspace name, as the project rows are. */
export function lostMatching(list: AccessNotice[], q: string): AccessNotice[] {
  const t = q.trim().toLowerCase();
  return t ? list.filter((n) => n.scopeName.toLowerCase().includes(t)) : list;
}

function StatCard({ n, label, loading, tone }: { n: number; label: string; loading: boolean; tone?: "danger" }) {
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
      {row.total > 0 && <div role="img" aria-label={words}>
        <SegBar height={6} parts={[[row.done, "var(--ok)"], [Math.max(0, row.open - row.overdue), "var(--fill2)"], [row.overdue, "var(--danger)"]]} />
      </div>}
      <div class="muted" style={{ fontSize: "var(--fs-meta)", display: "flex", gap: "var(--sp-2)" }} aria-hidden={row.total > 0 ? "true" : undefined}>
        <span class="num">{row.total ? `${row.done} of ${row.total} done` : "No tasks yet"}</span>
        {row.total > 0 && <span class="num" style={{ marginLeft: "auto" }}>{row.pct}%</span>}
      </div>
    </div>
  );
}

/** A project's target date, and how far off it is once that matters: a date that went by read like any other. */
export function TargetDate({ date, today, closed }: { date: string; today: string; closed: boolean }) {
  const away = targetAway(date, today, closed);
  return <>Target {fmtDate(Date.parse(`${date}T00:00:00`))}{away && <span style={{ color: away.past ? "var(--danger-ink)" : undefined }}>, {away.words}</span>}</>;
}

function ProjectCard({ row, today, news, countsStatus, onOpen, onBoard }: { row: ProjectRow; today: string; news: number | undefined; countsStatus: "known" | "loading" | "unavailable"; onOpen: () => void; onBoard: () => void }) {
  const showsHealth = !isClosed(row) && (row.healthFrom !== "tasks" || (countsStatus === "known" && row.total > 0));
  // "At risk" is a health and a status: once on a card is enough.
  const saidByHealth = showsHealth && !!row.status && STATUS_LABEL[row.status] === HEALTH_LABEL[row.health];
  // Work left in a closed project is a fact about it, not something late.
  const closed = isClosed(row), shown = closed ? { ...row, overdue: 0 } : row;
  return (
    <article class="card" style={{ padding: "var(--sp-3)", display: "flex", flexDirection: "column", gap: "var(--sp-25)", height: "100%", boxSizing: "border-box" }} aria-label={row.name}>
      <div style={{ display: "flex", alignItems: "flex-start", gap: "var(--sp-2)", minWidth: 0 }}>
        <button type="button" class="portal-rowbtn" title="Details" onClick={onOpen} style={{ padding: "var(--sp-05) var(--sp-1)", margin: "-2px -4px", flexDirection: "column", alignItems: "flex-start", gap: 1 }}>
          {/* Two lines before it is cut: projects that start with the same words are told apart by the rest. */}
          <span class="portal-cardname" title={row.name}>{row.name}</span>
          {/* Wraps between its parts: cut short beside the health pill, the lead's name was never readable. */}
          <span class="muted portal-parts">
            {[row.kind === "workspace" ? "Workspace board" : placeWords(row), row.targetDate && <TargetDate date={row.targetDate} today={today} closed={isClosed(row)} />, row.leadName && `Lead ${row.leadName}`]
              .filter(Boolean).map((part, i, all) => <span key={i}>{part}{i < all.length - 1 ? " · " : ""}</span>)}
          </span>
        </button>
        {/* Health worked out from tasks says nothing about a board with none: "No tasks yet" under the bar is the fact. */}
        {showsHealth && <Pill kind={HEALTH_KIND[row.health]} dot>{HEALTH_LABEL[row.health]}</Pill>}
      </div>
      {row.description && <div class="muted" style={{ fontSize: "var(--fs-sm)", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{row.description}</div>}
      {countsStatus === "known" ? <Progress row={shown} /> : <span class="muted">
        {countsStatus === "loading" ? "Checking task counts…" : "Task counts unavailable"}
      </span>}
      {/* At most three pills, the most pressing first. The rest, and the person's role, are in the project's sheet. */}
      <div style={{ display: "flex", gap: "var(--sp-15)", flexWrap: "wrap" }}>
        {[
          row.status && row.status !== "active" && !saidByHealth && <Pill key="status" kind={STATUS_KIND[row.status]}>{STATUS_LABEL[row.status]}</Pill>,
          closed && countsStatus === "known" && row.open > 0 && <Pill key="left" kind="neutral">{plural(row.open, "task")} left open</Pill>,
          shown.overdue > 0 && <Pill key="overdue" kind="danger">{plural(row.overdue, "overdue task")}</Pill>,
          !closed && row.blocked > 0 && <Pill key="blocked" kind="warn">{row.blocked} blocked</Pill>,
          row.mineOpen > 0 && <Pill key="yours" kind="progress">{row.mineOpen} yours</Pill>,
          !closed && row.nextMilestone && <Pill key="milestone" kind="neutral" icon="flag">Milestone {dueText(row.nextMilestone, today).replace(/^D/, "d")}</Pill>,
          !closed && !row.nextMilestone && row.nextDue && row.overdue === 0 && <Pill key="due" kind="neutral">{dueText(row.nextDue, today)}</Pill>,
        ].filter(Boolean).slice(0, 3)}
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)", marginTop: "auto", flexWrap: "wrap" }}>
        <Button size="sm" icon="kanban" onClick={onBoard}>Open board</Button>
        <NewMark n={news} />
      </div>
    </article>
  );
}
