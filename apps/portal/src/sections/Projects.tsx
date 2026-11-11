// Project hub: every project the person can see, with progress, overdue work and their own share, and a way into the
// Team board. Counts come from one `GET /orgs/{o}/tasks` and one pass over it (projects.ts).
import { useMemo, useState } from "preact/hooks";
import { Button, KV, PageHead, Pill, Section, Segmented, Select, SegBar, Sheet, Stat, Who } from "@mini/kit";
import * as api from "../portal";
import { mini } from "../host";
import { EmptyState, LoadingRows, Note, Page, SearchBox, toast, useResource } from "../kitx";
import { useLive, useSession, type Session } from "../session";
import { HEALTH_KIND, HEALTH_LABEL, dueText, filterRows, isOverdue, isoDay, rollupProjects, sortRows, tasksOf, totals, type ProjectRow, type RowScope, type RowSort } from "../projects";
import { bare, fmtDate, plural } from "../util";
import { MembershipEditor } from "./Memberships";
import type { OrgTask, Project } from "../types";

export const TEAMBOARD_APP = "dev.mini.teamboard";

/** Open the Team board for a project (or a workspace's own board), or for one task. */
export function openBoard(s: Session, where: { workspaceId: string; projectId?: string | null; task?: string; name?: string }) {
  try {
    mini.ui.openView({ app: TEAMBOARD_APP, view: "main", params: { account: s.account, org: bare(s.org.id), workspace: where.workspaceId, project: where.projectId ?? undefined, task: where.task } });
  } catch {
    toast("Team board could not be opened. Check that it is installed for this workspace.", "error");
  }
}

const SCOPES: { value: RowScope; label: string }[] = [{ value: "all", label: "All" }, { value: "mine", label: "Yours" }, { value: "attention", label: "Needs attention" }];
const SORTS: { value: RowSort; label: string }[] = [{ value: "attention", label: "Needs attention first" }, { value: "name", label: "By name" }, { value: "progress", label: "Least done first" }];

export function Projects() {
  const s = useSession();
  const org = bare(s.org.id);
  const today = isoDay();
  const wsKey = s.org.workspaces.map((w) => `${w.id}:${w.projects.length}`).join("|");
  const tasks = useResource(() => api.orgTasks(org), [org]);
  // Extra project fields (description, status, target date) when the portal sends them; a failure only loses those.
  const extra = useResource(async () => {
    const lists = await Promise.all(s.org.workspaces.map((w) => api.projects(bare(w.id)).catch(() => [] as Project[])));
    return new Map(lists.flat().map((p) => [bare(p.id), p]));
  }, [org, wsKey]);
  useLive(["tasks"], () => tasks.reload());
  useLive(["tree"], () => extra.reload());

  const [q, setQ] = useState("");
  const [scope, setScope] = useState<RowScope>("all");
  const [ws, setWs] = useState(s.nav.params.workspace ?? "");
  const [sort, setSort] = useState<RowSort>("attention");
  const [openKey, setOpenKey] = useState<string | null>(s.nav.params.project ?? null);

  const all = useMemo(() => rollupProjects({ workspaces: s.org.workspaces, tasks: tasks.data ?? [], meId: s.me.user.id, today, orgAdmin: s.isAdmin, extra: extra.data }), [s.org.workspaces, tasks.data, extra.data, s.me.user.id, today, s.isAdmin]);
  const rows = useMemo(() => sortRows(filterRows(all, { q, workspace: ws, scope }), sort), [all, q, ws, scope, sort]);
  const sum = totals(all);
  const open = all.find((r) => r.key === openKey) ?? null;
  const loadingCounts = tasks.data === undefined && !tasks.error;

  return (
    <Page>
      <PageHead title="Projects" sub="Progress, overdue work and what is yours, across every project you can see." count={all.filter((r) => r.kind === "project").length || undefined}
        right={s.isAdmin ? <Button icon="plus" onClick={() => s.go("adminws")}>New project</Button> : undefined} />

      <div class="portal-stats" aria-live="polite">
        <StatCard n={sum.open} label="Open tasks" loading={loadingCounts} />
        <StatCard n={sum.overdue} label="Overdue" loading={loadingCounts} tone={sum.overdue > 0 ? "danger" : undefined} />
        <StatCard n={sum.mineOpen} label="Assigned to you" loading={loadingCounts} />
        <StatCard n={sum.attention} label="Need attention" loading={loadingCounts} tone={sum.attention > 0 ? "warn" : undefined} />
      </div>

      {tasks.error && <Note icon="warn">Task counts are not available right now: {tasks.error.message} <Button size="sm" onClick={() => tasks.reload()}>Try again</Button></Note>}

      <div class="portal-toolbar" role="search">
        <SearchBox value={q} onInput={setQ} placeholder="Search projects" />
        <Segmented<RowScope> label="Show" items={SCOPES} value={scope} onChange={setScope} />
        {s.org.workspaces.length > 1 && <Select label="" width={180} value={ws} options={[{ value: "", label: "Every workspace" }, ...s.org.workspaces.map((w) => ({ value: bare(w.id), label: w.name }))]} onChange={setWs} />}
        <Select<RowSort> label="" width={190} value={sort} options={SORTS} onChange={setSort} />
      </div>

      {loadingCounts && all.length === 0 ? <LoadingRows rows={4} /> : all.length === 0 ? (
        <EmptyState icon="kanban" title="No projects yet" sub={s.isAdmin ? "Create a workspace and a project, then add the people who work on it." : "You have not been added to a project. A workspace admin can add you."}
          action={s.isAdmin ? <Button kind="primary" onClick={() => s.go("adminws")}>Create a project</Button> : undefined} />
      ) : rows.length === 0 ? (
        <EmptyState icon="filter" title="No projects match" sub="Clear the search or show all projects." action={<Button onClick={() => { setQ(""); setScope("all"); setWs(""); }}>Show all projects</Button>} />
      ) : (
        <ul class="portal-cards portal-list" aria-label="Projects">
          {rows.map((r) => <li key={r.key}><ProjectCard row={r} today={today} loading={loadingCounts} onOpen={() => setOpenKey(r.key)} onBoard={() => openBoard(s, r)} /></li>)}
        </ul>
      )}

      {open && <ProjectSheet row={open} tasks={tasksOf(open, tasks.data ?? [])} today={today} onClose={() => setOpenKey(null)} />}
    </Page>
  );
}

function StatCard({ n, label, loading, tone }: { n: number; label: string; loading: boolean; tone?: "danger" | "warn" }) {
  return (
    <div class="card" style={{ padding: "10px 14px" }}>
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
        {row.total ? <SegBar height={6} parts={[[row.done, "var(--ok)"], [row.open - row.overdue, "var(--progress)"], [row.overdue, "var(--danger)"]]} /> : <div style={{ height: 6, borderRadius: 3, background: "var(--fill2)" }} />}
      </div>
      <div class="muted" style={{ fontSize: 11.5, display: "flex", gap: 8 }} aria-hidden="true">
        <span class="num">{row.total ? `${row.done} of ${row.total} done` : "No tasks yet"}</span>
        {row.total > 0 && <span class="num" style={{ marginLeft: "auto" }}>{row.pct}%</span>}
      </div>
    </div>
  );
}

function ProjectCard({ row, today, loading, onOpen, onBoard }: { row: ProjectRow; today: string; loading: boolean; onOpen: () => void; onBoard: () => void }) {
  return (
    <article class="card" style={{ padding: 12, display: "flex", flexDirection: "column", gap: 10, height: "100%", boxSizing: "border-box" }} aria-label={row.name}>
      <div style={{ display: "flex", alignItems: "flex-start", gap: 8, minWidth: 0 }}>
        <button type="button" class="portal-rowbtn" onClick={onOpen} style={{ padding: "2px 4px", margin: "-2px -4px", flexDirection: "column", alignItems: "flex-start", gap: 1 }}>
          <span class="ell" style={{ fontWeight: 650, fontSize: 13.5, maxWidth: "100%" }}>{row.name}</span>
          <span class="muted ell" style={{ fontSize: 11.5, maxWidth: "100%" }}>{row.kind === "workspace" ? "Workspace board" : row.workspaceName}{row.targetDate ? ` · Target ${fmtDate(Date.parse(`${row.targetDate}T00:00:00`))}` : ""}</span>
        </button>
        {!loading && <Pill kind={HEALTH_KIND[row.health]} dot>{HEALTH_LABEL[row.health]}</Pill>}
      </div>
      {row.description && <div class="muted" style={{ fontSize: 12, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{row.description}</div>}
      <Progress row={row} />
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", fontSize: 12 }}>
        {row.overdue > 0 && <Pill kind="danger">{plural(row.overdue, "overdue task")}</Pill>}
        {row.blocked > 0 && <Pill kind="warn">{row.blocked} blocked</Pill>}
        {row.mineOpen > 0 && <Pill kind="progress">{row.mineOpen} yours</Pill>}
        {row.nextDue && row.overdue === 0 && <Pill kind="neutral">{dueText(row.nextDue, today)}</Pill>}
        <Pill kind="neutral">{row.roleLabel}</Pill>
      </div>
      <div style={{ display: "flex", gap: 6, marginTop: "auto", flexWrap: "wrap" }}>
        <Button size="sm" kind="primary" icon="kanban" onClick={onBoard}>Open board</Button>
        <Button size="sm" onClick={onOpen}>Details</Button>
      </div>
    </article>
  );
}

function assigneeName(t: OrgTask): string {
  const a = t.assignee;
  if (!a) return "Unassigned";
  return a.kind === "agent" ? `${a.name} (agent)` : a.name || a.email || "Someone";
}

function ProjectSheet({ row, tasks, today, onClose }: { row: ProjectRow; tasks: OrgTask[]; today: string; onClose: () => void }) {
  const s = useSession();
  const open = [...tasks].filter((t) => !t.done).sort((a, b) => (a.due ?? "9999").localeCompare(b.due ?? "9999") || a.title.localeCompare(b.title));
  return (
    <Sheet title={row.name} sub={`${row.kind === "workspace" ? "Workspace board" : row.workspaceName} · ${row.roleLabel}`} width={480} onClose={onClose}
      footer={<><Button onClick={onClose}>Close</Button><Button kind="primary" icon="kanban" onClick={() => openBoard(s, row)}>Open board</Button></>}>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <Pill kind={HEALTH_KIND[row.health]} dot>{HEALTH_LABEL[row.health]}</Pill>
        <span class="muted" style={{ fontSize: 11.5 }}>{row.healthFrom === "portal" ? "Set by the project" : "Worked out from overdue work and the target date"}</span>
      </div>
      {row.description && <p class="portal-prose">{row.description}</p>}
      <Progress row={row} />
      <KV keyWidth={130} rows={[
        ["Open", <span class="num">{row.open}</span>],
        ["Overdue", <span class="num" style={{ color: row.overdue ? "var(--danger-ink)" : undefined }}>{row.overdue}</span>],
        ["Due this week", <span class="num">{row.dueSoon}</span>],
        ["Assigned to you", <span class="num">{row.mineOpen}</span>],
        ["Unassigned", <span class="num">{row.unassigned}</span>],
        ["With agents", <span class="num">{row.agents}</span>],
        ...(row.targetDate ? [["Target date", fmtDate(Date.parse(`${row.targetDate}T00:00:00`))] as [string, string]] : []),
      ]} />

      <Section title="Open tasks" sub={open.length ? `${open.length}` : undefined}>
        {open.length === 0 ? <div class="muted" style={{ fontSize: 12.5 }}>Nothing open here.</div> : (
          <ul class="portal-list" aria-label={`Open tasks in ${row.name}`}>
            {open.slice(0, 10).map((t) => (
              <li key={t.id} class="portal-row">
                <button type="button" class="portal-rowbtn" onClick={() => openBoard(s, { ...row, task: t.id })} aria-label={`${t.title}. ${assigneeName(t)}${t.due ? `. ${dueText(t.due, today)}` : ""}. Open on the board`}>
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span class="ell" style={{ display: "block", fontSize: 13 }}>{t.title}</span>
                    <span class="muted ell" style={{ display: "block", fontSize: 11.5 }}>{t.columnName ?? t.column ?? ""}{t.blockedBy?.length ? " · Blocked" : ""}</span>
                  </span>
                  <span style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 2, flex: "none" }}>
                    <span style={{ fontSize: 11.5 }}>{t.assignee ? <Who name={assigneeName(t)} size={18} /> : <span class="muted">Unassigned</span>}</span>
                    {t.due && <span class="num" style={{ fontSize: 11.5, color: isOverdue(t, today) ? "var(--danger-ink)" : "var(--muted)" }}>{dueText(t.due, today)}</span>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {open.length > 10 && <div class="hint">{open.length - 10} more on the board.</div>}
      </Section>

      <Section title="Members" sub={row.manages ? "You can change who is here." : undefined}>
        {row.kind === "project" && row.projectId
          ? <MembershipEditor kind="project" id={row.projectId} editable={row.manages} />
          : <MembershipEditor kind="workspace" id={row.workspaceId} editable={row.manages} />}
      </Section>
    </Sheet>
  );
}
