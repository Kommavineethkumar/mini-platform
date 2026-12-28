import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Dialog, IconButton, LinkButton, MenuItem, MenuSep, Popover, Section, Select, Sheet, TextArea, Tile, Who } from "@mini/kit";
import { newerValues } from "@mini/types/newerValues";
import { NewerNote, SAVED_FIRST } from "../newer";
import * as api from "../portal";
import { Async, EmptyState, MoreMenu, Page, SaysFound, SearchBox, confirmDialog, run, useResource, PageHead } from "../kitx";
import { can, WS_ROLES } from "../perms";
import { useSession } from "../session";
import { bare, plural, workspaceDisplayNames } from "../util";
import { FIND_FROM, findWorkspaces, projectNames } from "../workspaceFind";
import { NameDialog } from "./dialogs";
import { AgentServicesDirectory } from "./AgentServicesDirectory";
import { GoalReviews } from "./GoalReviews";
import { SharedActionFixtures } from "./SharedActionFixtures";
import { AgentRehearsalReview } from "./AgentRehearsalReview";
import { PrepareRehearsalShare } from "./PrepareRehearsalShare";
import { PilotChecks } from "./PilotChecks";
import { WorkOrderHistory } from "./WorkOrderHistory";
import { MembershipEditor } from "./Memberships";
import "./admin.css";
import { openBoard } from "./Projects";
import { isoDay, projectStanding } from "../projects";
import type { Project, Workspace } from "../types";
import { Panel, Rows } from "../moves";

type Dlg = { kind: "newWs" } | { kind: "renameWs"; ws: Workspace } | { kind: "team"; ws: Workspace } | { kind: "newProject"; ws: Workspace } | { kind: "renameProject"; ws: Workspace; p: Project } | null;

export const TEAM_DESCRIPTION_MAX = 2000;

/** Workspaces list with projects and members. `manage` adds the admin controls (rename, delete, edit members). */
export function Workspaces({ manage, back, keepLinkedSelection = false }: { manage: boolean; back?: ComponentChildren; keepLinkedSelection?: boolean }) {
  const s = useSession();
  const org = bare(s.org.id);
  const list = useResource(() => api.workspaces(org), [org]);
  const [q, setQ] = useState("");
  const [sel, setSel] = useState<string>(s.nav.params.workspace ?? "");
  const scope = JSON.stringify([s.account, s.me.user.id, org]);
  const currentScope = useRef(scope);
  currentScope.current = scope;
  const [created, setCreated] = useState<{ scope: string; workspace: string }>();
  const awaitingCreated = !keepLinkedSelection && created?.scope === scope && created.workspace === sel;
  const checkingCreated = useRef<typeof created>();
  type WorkspaceView = { account: string; person: string; org: string; workspace: string };
  const [directory, setDirectory] = useState<WorkspaceView>();
  const [goalReviews, setGoalReviews] = useState<WorkspaceView>();
  const [sharedActions, setSharedActions] = useState<WorkspaceView>();
  const [rehearsals, setRehearsals] = useState<WorkspaceView>();
  const [orders, setOrders] = useState<WorkspaceView>();
  const [pilotChecks, setPilotChecks] = useState<WorkspaceView>();
  const [dlg, setDlg] = useState<Dlg>(null);
  const [menu, paintMenu] = useState<{ kind: "more"; scope: string; x: number; y: number } | null>(null);
  const activeMenu = useRef<typeof menu>(null);
  const setMenu = (next: typeof menu) => { activeMenu.current = next; paintMenu(next); };
  const [projectSheet, setProjectSheet] = useState<{ ws: Workspace; p: Project } | null>(null);

  useEffect(() => {
    if (keepLinkedSelection) return;
    if (awaitingCreated) {
      if (!list.loading && !list.error && list.data?.some(w => bare(w.id) === sel)) setCreated(undefined);
      return;
    }
    const first = list.data?.[0];
    if (list.data && (!sel || !list.data.some((w) => bare(w.id) === sel)) && first) setSel(bare(first.id));
  }, [list.data, list.loading, list.error, keepLinkedSelection, awaitingCreated]);
  const checkCreated = async () => {
    if (!created || !awaitingCreated || currentScope.current !== scope || checkingCreated.current === created || list.loading) return;
    checkingCreated.current = created;
    try { await list.reload(); } finally { if (checkingCreated.current === created) checkingCreated.current = undefined; }
  };

  const found = useMemo(() => findWorkspaces(list.data ?? [], q, projectNames(s.org.workspaces ?? [])), [list.data, q, s.org.workspaces]);
  const ws = list.data?.find((w) => bare(w.id) === sel);
  const displayNames = useMemo(() => workspaceDisplayNames(list.data ?? []), [list.data]);
  const workspaceName = ws ? displayNames.get(ws.id) ?? ws.name : "";
  const missingLinkedWorkspace = keepLinkedSelection && !list.loading && !list.error && list.data !== undefined && !ws;
  const linkedWorkspaceNotice = <p class="muted" role="status">This workspace isn’t in your current list.</p>;
  /** What a row says when nobody wrote what the workspace is for: how much is in it. */
  const holds = (id: string) => { const n = s.org.workspaces.find((w) => bare(w.id) === bare(id))?.projects?.length ?? 0; return n ? plural(n, "project") : ""; };
  const myRole = (id: string) => s.org.workspaces.find((w) => bare(w.id) === bare(id))?.role;
  const sessionRole = ws && myRole(ws.id);
  // A linked member view can have a newer membership directory than the session tree.
  // Retained rows can still disagree during refresh. That disagreement never enables actions.
  const roleUnconfirmed = keepLinkedSelection && !s.isAdmin &&
    WS_ROLES.some(role => ws?.role === role) && ws?.role !== sessionRole;
  const canCreateWs = can(s.role, "workspaces.create");
  const wsAdmin = !!ws && (s.isAdmin || myRole(ws.id) === "admin");
  const canManageSharedActions = !!ws && (wsAdmin || (s.role !== "guest" && myRole(ws.id) === "member" &&
    bare(ws.leadUserId ?? "") === bare(s.me.user.id)));
  const canReceiveRehearsal = !!ws && (myRole(ws.id) === "admin"
    || (bare(ws.leadUserId ?? "") === bare(s.me.user.id) && (s.isAdmin || myRole(ws.id) === "member"))
    || (s.isAdmin && !!myRole(ws.id)));
  const editable = manage && wsAdmin;
  // A workspace is the team: its admins describe it, pick its lead and staff it from either page.
  const staffs = wsAdmin;
  const refresh = async () => { await list.reload(); await s.reloadMe(); };
  const menuScope = JSON.stringify([s.account, org, sel]);
  const shownMenu = menu?.scope === menuScope ? menu : null;
  const openMenu = (kind: "more", e: MouseEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setMenu(shownMenu?.kind === kind ? null : { kind, scope: menuScope, x: r.left, y: r.bottom + 4 });
  };
  // The agent-operations screens for this workspace sit in its one "More for <workspace>" menu, above Rename and Delete.
  // Each keeps the permission it had as a button.
  const view = (): WorkspaceView => ({ account: s.account, person: s.me.user.id, org, workspace: bare(ws?.id ?? "") });
  const inWs = !!ws && (s.isAdmin || !!myRole(ws.id));
  const agentTools: { label: string; sub: string; icon?: string; open: () => void }[] = !ws ? [] : [
    ...(s.isAdmin || (s.role !== "guest" && (myRole(ws.id) === "admin" || myRole(ws.id) === "member"))
      ? [{ label: "Agent services", sub: "Services other teams offer to this workspace", icon: "agent", open: () => setDirectory(view()) }] : []),
    ...(canManageSharedActions ? [{ label: "Goal reviews", sub: "Goal proposals shared with this workspace", icon: "flag", open: () => setGoalReviews(view()) }] : []),
    ...(inWs ? [
      { label: "Shared Agent actions", sub: "Previews of agent actions shared with this workspace", icon: "zap", open: () => setSharedActions(view()) },
      { label: "Rehearsal reviews", sub: "Practice runs waiting for a decision here", icon: "eye", open: () => setRehearsals(view()) },
      { label: "Work orders", sub: "Work agreed between teams, and its history", icon: "note", open: () => setOrders(view()) },
      { label: "Pilot checks", sub: "Checks for apps on trial in this workspace", icon: "check", open: () => setPilotChecks(view()) },
    ] : []),
  ];

  return (
    <Page>
      {back}
      <PageHead title="Workspaces" sub={manage ? "Create, rename and remove workspaces and projects, and choose who is in them." : "Where your organisation works together."}
        right={canCreateWs ? <Button kind="primary" icon="plus" onClick={() => setDlg({ kind: "newWs" })}>New workspace</Button> : undefined} />
      {awaitingCreated && !ws && <div role="status">
        {list.loading ? "Checking for the newly created workspace…" : "The workspace was created, but it isn’t in the current list yet."}
        {!list.error && <Button size="sm" disabled={list.loading} onClick={() => void checkCreated()}>Check workspace list</Button>}
      </div>}
      <Async res={list} isEmpty={(d) => d.length === 0} empty={awaitingCreated ? null : missingLinkedWorkspace ? linkedWorkspaceNotice : <EmptyState icon="layers" title="No workspaces yet" sub={canCreateWs ? "Create the first workspace for your team." : "An admin has not created a workspace you can see."} action={canCreateWs ? <Button kind="primary" onClick={() => setDlg({ kind: "newWs" })}>New workspace</Button> : undefined} />}>
        {(items) => (
          <div class="adm-list-detail">
            <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)", minWidth: 0 }}>
            {(items.length >= FIND_FROM || q !== "") && <search class="portal-toolbar"><SearchBox value={q} onInput={setQ} placeholder="Find a workspace or project" page /></search>}
            <SaysFound text={q.trim() ? (found.length ? `${plural(found.length, "workspace")} found` : `No workspace or project matches ${q.trim()}`) : ""} />
            {found.length === 0 && <p class="muted" style={{ margin: 0, fontSize: "var(--fs-sm)" }}>No workspace or project matches “{q.trim()}”.</p>}
            {/* One real button per workspace inside a list item: no clickable wrapper around it. */}
            <Rows keys={found.map((h) => h.ws.id)} class="portal-list gap" aria-label="Workspaces">
              {found.map(({ ws: w, project }) => (
                <li key={w.id}>
                  <button type="button" class="portal-cardbtn" aria-current={bare(w.id) === sel ? "true" : undefined} onClick={() => { setMenu(null); setCreated(undefined); setSel(bare(w.id)); }}
                    style={{ display: "flex", alignItems: "center", gap: "var(--sp-25)" }}>
                    <Tile icon="layers" size={28} />
                    <span style={{ flex: 1, minWidth: 0 }}><span class="ell" title={`Short name used in links: ${w.slug}`} style={{ display: "block", fontWeight: "var(--fw-semibold)", fontSize: "var(--fs-body)" }}>{displayNames.get(w.id) ?? w.name}</span>{project
                      ? <span class="muted ell" style={{ display: "block", fontSize: "var(--fs-meta)" }}>Project: {project}</span>
                      : w.description || holds(w.id) ? <span class="muted ell" style={{ display: "block", fontSize: "var(--fs-meta)" }}>{w.description || holds(w.id)}</span> : null}</span>
                  </button>
                </li>
              ))}
            </Rows>
            </div>

            {missingLinkedWorkspace && linkedWorkspaceNotice}
            {ws && (
              <Panel shows={ws.id} style={{ display: "flex", flexDirection: "column", gap: 22, minWidth: 0 }}>
                <div class="adm-title">
                  <div class="adm-title-words">
                    <h2 class="adm-title-name">{workspaceName}</h2>
                    <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>{roleUnconfirmed ? "Workspace role not confirmed" : sessionRole ? <>You are {sessionRole === "admin" ? "a workspace admin" : sessionRole === "viewer" ? "a viewer" : "a member"}</> : s.isAdmin ? "You can manage this as an organisation admin" : "You are not a member of this workspace"}</div>
                  </div>
                  {/* "New workspace" is the page's primary when the person can create one. */}
                  {staffs && <Button kind={canCreateWs ? undefined : "primary"} icon="users" onClick={() => setDlg({ kind: "team", ws })}>Edit team</Button>}
                  {(editable || agentTools.length > 0) && <IconButton icon="more" label={`More for ${workspaceName}`} haspopup="menu" expanded={shownMenu?.kind === "more"} onClick={(e) => openMenu("more", e)} />}
                  {shownMenu?.kind === "more" && (editable || agentTools.length > 0) && (
                    <Popover x={shownMenu.x} y={shownMenu.y} width={290} label={`More for ${workspaceName}`} onClose={() => setMenu(null)}>
                      {agentTools.map((t) => <MenuItem key={t.label} icon={t.icon} onClick={() => { if (activeMenu.current !== shownMenu) return; setMenu(null); t.open(); }}><span class="pt-mi-two"><span>{t.label}</span><span class="pt-mi-desc">{t.sub}</span></span></MenuItem>)}
                      {editable && <>{agentTools.length > 0 && <MenuSep />}<MenuItem icon="edit" onClick={() => { if (activeMenu.current !== shownMenu) return; setMenu(null); setDlg({ kind: "renameWs", ws }); }}>Rename</MenuItem></>}
                      {editable && s.isAdmin && <><MenuSep /><MenuItem danger icon="trash" onClick={async () => {
                        if (activeMenu.current !== shownMenu) return;
                        setMenu(null);
                        if (!(await confirmDialog({ title: `Delete ${ws.name}?`, body: "This removes the workspace, its projects and their memberships. Apps installed only for it stop being available there. This cannot be undone.", confirmLabel: "Delete workspace" }))) return;
                        if (await run({ done: `${ws.name} deleted` }, () => api.deleteWorkspace(bare(ws.id)), refresh)) setSel("");
                      }}>Delete</MenuItem></>}
                    </Popover>
                  )}
                </div>

                {(ws.description || ws.leadUserId || staffs || (manage && sessionRole)) && (
                  <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: "var(--sp-2)", marginTop: -10 }}>
                    {ws.description ? <p class="portal-prose" style={{ margin: 0 }}>{ws.description}</p>
                      : staffs && <p class="muted" style={{ margin: 0 }}>Nobody has said what this workspace is for. <LinkButton size="inline" onClick={() => setDlg({ kind: "team", ws })}>Say what it is for</LinkButton></p>}
                    {ws.leadUserId && <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)" }}><span class="muted" style={{ fontSize: "var(--fs-sm)" }}>Lead</span><Who name={s.nameOf(ws.leadUserId)} size={20} /></div>}
                    {/* The people who are in it have a home for its apps, projects and tasks. This page is who and what for. */}
                    {manage && sessionRole && <LinkButton onClick={() => s.go("projects", { openWorkspace: bare(ws.id), at: String(Date.now()) })}>See its apps, projects and tasks</LinkButton>}
                  </div>
                )}

                <Section title="Projects" right={(s.isAdmin || wsAdmin) && manage ? <Button size="sm" icon="plus" onClick={() => setDlg({ kind: "newProject", ws })}>New project</Button> : undefined}>
                  <ProjectsList key={JSON.stringify([s.account, s.me.user.id, org, ws.id])} ws={ws} workspaceName={workspaceName} manage={manage} editable={editable} onOpen={(p) => setProjectSheet({ ws, p })} onRename={(p) => setDlg({ kind: "renameProject", ws, p })} onChanged={refresh} />
                </Section>

                <Section title="Members" sub={staffs ? "Workspace admins can manage this workspace." : undefined}>
                  <MembershipEditor kind="workspace" id={bare(ws.id)} editable={staffs} leadUserId={ws.leadUserId} onChanged={refresh} />
                </Section>
              </Panel>
            )}
          </div>
        )}
      </Async>

      {ws && directory?.account === s.account && directory.person === s.me.user.id && directory.org === org && directory.workspace === bare(ws.id) &&
        <AgentServicesDirectory key={JSON.stringify(directory)} account={s.account} person={directory.person} workspace={directory.workspace} workspaceName={ws.name}
          onClose={() => setDirectory(undefined)} />}

      {ws && canManageSharedActions && goalReviews?.account === s.account && goalReviews.person === s.me.user.id &&
        goalReviews.org === org && goalReviews.workspace === bare(ws.id) &&
        <GoalReviews key={JSON.stringify(goalReviews)} account={goalReviews.account} workspace={goalReviews.workspace}
          workspaceName={ws.name} onClose={() => setGoalReviews(undefined)} />}

      {ws && (s.isAdmin || myRole(ws.id)) && sharedActions?.account === s.account && sharedActions.person === s.me.user.id &&
        sharedActions.org === org && sharedActions.workspace === bare(ws.id) &&
        <SharedActionFixtures key={JSON.stringify([sharedActions, canManageSharedActions])} account={s.account} workspace={sharedActions.workspace}
          canManage={canManageSharedActions}
          workspaceName={ws.name} onClose={() => setSharedActions(undefined)} />}

      {ws && (s.isAdmin || myRole(ws.id)) && rehearsals?.account === s.account && rehearsals.person === s.me.user.id &&
        rehearsals.org === org && rehearsals.workspace === bare(ws.id) &&
        <AgentRehearsalReview key={JSON.stringify([rehearsals, canReceiveRehearsal])} account={s.account} person={rehearsals.person}
          workspace={rehearsals.workspace} workspaceName={ws.name} canReceive={canReceiveRehearsal}
          renderFollowUp={({ service, teams, followUp }, back) =>
            <PrepareRehearsalShare key={JSON.stringify([rehearsals, service.id, service.revision, followUp.previous.publicationId])}
              account={s.account} person={rehearsals.person} workspace={rehearsals.workspace}
              service={service} teams={teams} followUp={followUp} onClose={back} />}
          onClose={() => setRehearsals(undefined)} />}

      {ws && (s.isAdmin || myRole(ws.id)) && orders?.account === s.account && orders.person === s.me.user.id && orders.org === org && orders.workspace === bare(ws.id) &&
        <WorkOrderHistory key={JSON.stringify(orders)} account={orders.account} workspace={orders.workspace} workspaceName={ws.name} person={orders.person}
          onClose={() => setOrders(undefined)} />}

      {ws && pilotChecks?.account === s.account && pilotChecks.person === s.me.user.id && pilotChecks.org === org
        && pilotChecks.workspace === bare(ws.id) && <PilotChecks key={JSON.stringify(pilotChecks)}
          account={s.account} org={org} workspace={pilotChecks.workspace} workspaceName={ws.name}
          onClose={() => setPilotChecks(undefined)} />}

      {dlg?.kind === "newWs" && <NameDialog title="New workspace" sub="A place for a team to work, with its own projects and members." confirmLabel="Create workspace" onClose={() => setDlg(null)}
        onSubmit={async (v) => { let made = ""; const ok = await run<any>({ done: `${v.name} created` }, async () => { const w = await api.createWorkspace(org, v); made = w?.id ? bare(w.id) : ""; return w; }, async () => {
          if (currentScope.current !== scope) return;
          if (made) {
            if (!keepLinkedSelection) setCreated({ scope, workspace: made });
            setSel(made);
          }
          await refresh();
        }); return ok; }} />}
      {dlg?.kind === "renameWs" && <NameDialog title="Rename workspace" initialName={dlg.ws.name} initialSlug={dlg.ws.slug} confirmLabel="Save" onClose={() => setDlg(null)}
        onSubmit={(v) => run({ done: `Renamed to ${v.name}`, fail: renamedFirst(dlg) }, () => api.patchWorkspace(bare(dlg.ws.id), renamed({ ...dlg.ws, name: nameShown(dlg, dlg.ws.name) }, v), { name: nameShown(dlg, dlg.ws.name) }), refresh)} />}
      {dlg?.kind === "team" && <TeamDialog ws={dlg.ws} onClose={() => setDlg(null)} onSaved={refresh} />}
      {dlg?.kind === "newProject" && <NameDialog title={`New project in ${dlg.ws.name}`} confirmLabel="Create project" onClose={() => setDlg(null)}
        onSubmit={(v) => run({ done: `${v.name} created` }, () => api.createProject(bare(dlg.ws.id), v), refresh)} />}
      {dlg?.kind === "renameProject" && <NameDialog title="Rename project" initialName={dlg.p.name} initialSlug={dlg.p.slug} confirmLabel="Save" onClose={() => setDlg(null)}
        onSubmit={(v) => run({ done: `Renamed to ${v.name}`, fail: renamedFirst(dlg) }, () => api.patchProject(bare(dlg.p.id), renamed({ ...dlg.p, name: nameShown(dlg, dlg.p.name) }, v), { name: nameShown(dlg, dlg.p.name) }), refresh)} />}

      {projectSheet && (
        <Sheet title={projectSheet.p.name} sub={`Project in ${projectSheet.ws.name}`} onClose={() => setProjectSheet(null)}>
          <MembershipEditor kind="project" id={bare(projectSheet.p.id)} workspace={{ id: bare(projectSheet.ws.id), name: projectSheet.ws.name }} editable={s.isAdmin || myRole(projectSheet.ws.id) === "admin" || projectSheet.p.role === "manager"} leadUserId={projectSheet.p.leadUserId} />
        </Sheet>
      )}
    </Page>
  );
}

/** Only what was changed: the name or the short name that somebody else gave it meanwhile stays. */
const renamed = (was: { name: string; slug: string }, now: { name: string; slug: string }): { name?: string; slug?: string } => ({ ...(now.name !== was.name ? { name: now.name } : {}), ...(now.slug !== was.slug ? { slug: now.slug } : {}) });
/** The name a rename starts from: the one the dialog opened with, or a teammate's newer one once the person was told it. */
const toldNames = new WeakMap<object, string>();
const nameShown = (dlg: object, opened: string) => toldNames.get(dlg) ?? opened;
const renamedFirst = (dlg: object) => (e: unknown) => {
  const now = newerValues(e)?.name;
  if (typeof now !== "string") return undefined;
  toldNames.set(dlg, now);
  return `A teammate renamed it to “${now}” first. Save again to use your name instead.`;
};

/** What the team does and who leads it. The lead is one of the workspace's members. */
function TeamDialog({ ws, onClose, onSaved }: { ws: Workspace; onClose: () => void; onSaved: () => Promise<void> }) {
  const members = useResource(() => api.scopeMembers("workspace", bare(ws.id)), [ws.id]);
  // What the edits are compared with: the team as it opened, or a teammate's newer value once it was shown.
  const [from, setFrom] = useState({ description: ws.description ?? "", leadUserId: ws.leadUserId ?? "" });
  const [newer, setNewer] = useState<(keyof typeof from)[]>([]);
  const [form, showForm] = useState({ description: ws.description ?? "", lead: ws.leadUserId ?? "" });
  const currentForm = useRef(form);
  const [busy, setBusy] = useState(false);
  const [dismissBlocked, setDismissBlocked] = useState(false);
  const writing = useRef(false);
  const composingDescription = useRef(false);
  const active = useRef(true);
  useLayoutEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const update = (change: Partial<typeof form>) => {
    if (!active.current || writing.current) return;
    currentForm.current = { ...currentForm.current, ...change };
    showForm(currentForm.current);
  };
  const close = () => {
    if (!active.current) return;
    active.current = false;
    onClose();
  };
  const cancel = () => { if (!writing.current) close(); };
  const bodyOf = ({ description, lead }: typeof form) => {
    const body: { description?: string; leadUserId?: string | null } = {};
    if (description.trim() !== from.description) body.description = description.trim();
    if (lead !== from.leadUserId) body.leadUserId = lead || null;
    return body;
  };
  const dismiss = () => {
    if (!active.current || writing.current) return;
    if (composingDescription.current || Object.keys(bodyOf(currentForm.current)).length) {
      setDismissBlocked(true);
      return;
    }
    close();
  };
  const tooLong = form.description.trim().length > TEAM_DESCRIPTION_MAX;
  const save = async () => {
    if (!active.current || writing.current || composingDescription.current || currentForm.current.description.trim().length > TEAM_DESCRIPTION_MAX) return;
    const body = bodyOf(currentForm.current);
    if (!Object.keys(body).length) return;
    writing.current = true;
    setBusy(true);
    try {
      const base = { ...("description" in body ? { description: from.description } : {}), ...("leadUserId" in body ? { leadUserId: from.leadUserId || null } : {}) };
      if (await run({ done: `Saved ${ws.name}`, fail: e => {
        const now = newerValues(e);
        if (!now || !active.current) return undefined;
        const keys = (["description", "leadUserId"] as const).filter(key => key in now);
        setFrom(was => ({ ...was, ...Object.fromEntries(keys.map(key => [key, String(now[key] ?? "")])) }));
        setNewer(keys);
        return SAVED_FIRST;
      } }, () => api.patchWorkspace(bare(ws.id), body, base), onSaved)) close();
    } finally { writing.current = false; if (active.current) setBusy(false); }
  };
  return (
    <Dialog title={`Edit ${ws.name}`} sub="A workspace is a team: everyone in it sees what it does and who leads it." width={500} onClose={dismiss}
      footer={<><Button onClick={cancel} disabled={busy}>Cancel</Button><Button kind="primary" disabled={busy || tooLong || !Object.keys(bodyOf(form)).length} onClick={() => void save()}>Save team</Button></>}>
      <div role="status">{dismissBlocked && "Unsaved team changes. Choose Save team or Cancel."}</div>
      <NewerNote rows={newer.map(key => key === "description" ? { label: "What this team does", now: from.description || "empty" }
        : { label: "Lead", now: from.leadUserId ? members.data?.find(m => m.userId === from.leadUserId)?.name || "another member" : "No lead" })} />
      <div onCompositionStart={() => { if (active.current && !writing.current) composingDescription.current = true; }}
        onCompositionEnd={event => {
          composingDescription.current = false;
          if (event.target instanceof HTMLTextAreaElement) update({ description: event.target.value });
        }}>
        <TextArea label="What this team does" rows={4} value={form.description} disabled={busy} onInput={description => update({ description })} placeholder="For example: builds and ships the desktop app"
          error={tooLong ? `At most ${TEAM_DESCRIPTION_MAX} characters.` : undefined} />
      </div>
      <Async res={members} rows={1}>
        {(list) => (
          <Select label="Lead" value={form.lead} disabled={busy} onChange={lead => update({ lead })} hint={list.length ? "Only members of the team can lead it." : "Add members first, then pick a lead."}
            options={[{ value: "", label: "No lead" }, ...list.map((m) => ({ value: m.userId, label: m.name || m.email }))]} />
        )}
      </Async>
    </Dialog>
  );
}

function ProjectsList({ ws, workspaceName, manage, editable, onOpen, onRename, onChanged }: { ws: Workspace; workspaceName: string; manage: boolean; editable: boolean; onOpen: (p: Project) => void; onRename: (p: Project) => void; onChanged: () => Promise<void> | void }) {
  const s = useSession();
  const workspace = bare(ws.id);
  // Project homes resolve from this session's workspace tree. A listed project may arrive before that tree refreshes.
  const homes = new Set(s.org.workspaces?.find(w => bare(w.id) === workspace)?.projects?.map(p => bare(p.id)));
  const res = useResource(() => api.projects(workspace), [ws.id]);
  const today = isoDay();
  const standing = (p: Project) => projectStanding(p, today);
  const visible = res.data?.length === 0 && (res.loading || res.error)
    ? { ...res, data: undefined, loadedAt: undefined } : res;
  return (
    <Async res={visible} rows={2} isEmpty={(d) => d.length === 0} empty={<div class="muted" style={{ fontSize: "var(--pt-fs-sm)" }}>No projects in this workspace yet. A project has its own board, people and files.</div>}>
      {(items) => (
        <Rows keys={items.map((p) => p.id)} class="portal-list" role="list" aria-label={`Projects in ${workspaceName}`}>
          {items.map((p, i) => (
            <li key={p.id} style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)", padding: "9px 0", borderTop: i ? "1px solid var(--hair)" : undefined, flexWrap: "wrap" }}>
              <Tile icon="folder" size={26} />
              <div style={{ flex: "1 1 120px", minWidth: 0 }}>
                <div class="ell" title={`Short name used in links: ${p.slug}`} style={{ fontSize: "var(--fs-body)", fontWeight: "var(--fw-semibold)" }}>
                  {homes.has(bare(p.id))
                    ? <button type="button" class="portal-linkbtn ell" style={{ maxWidth: "100%" }} aria-label={`Open ${p.name} project home in ${workspaceName}`}
                        onClick={() => s.go("projects", { workspace, project: bare(p.id) })}>{p.name}</button>
                    : p.name}
                </div>
                {p.sharedFrom && <div class="muted ell" style={{ fontSize: "var(--fs-meta)" }}>Shared by {p.sharedFrom}</div>}
                {standing(p).text && <div class="muted ell" style={{ fontSize: "var(--fs-meta)", color: standing(p).late ? "var(--danger-ink)" : undefined }}>{standing(p).text}</div>}
              </div>
              <Button size="sm" kind="ghost" icon="kanban" label={`Board of ${p.name}`} onClick={() => openBoard(s, { workspaceId: bare(ws.id), projectId: bare(p.id) })}>Board</Button>
              {!p.sharedFrom && <MoreMenu label={`More for ${p.name}`} items={[
                { label: "Members", icon: "users", onClick: () => onOpen(p) },
                ...(editable ? [
                  { label: "Rename", icon: "edit", onClick: () => onRename(p) },
                  { label: "Delete", icon: "trash", danger: true, sep: true, onClick: async () => {
                    if (!(await confirmDialog({ title: `Delete ${p.name}?`, body: "Its memberships and project-only apps go with it. This cannot be undone.", confirmLabel: "Delete project" }))) return;
                    await run({ done: `${p.name} deleted` }, () => api.deleteProject(bare(p.id)), async () => { await res.reload(); await onChanged(); });
                  } },
                ] : []),
              ]} />}
            </li>
          ))}
          {!manage && <li class="hint" role="presentation">{plural(items.length, "project")}</li>}
        </Rows>
      )}
    </Async>
  );
}
