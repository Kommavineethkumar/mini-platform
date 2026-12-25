import { useEffect, useRef, useMemo, useState } from "preact/hooks";
import { Button, Card, LinkButton, Pill, Section, Tile } from "@mini/kit";
import * as api from "../portal";
import { isForbidden, toPortalError } from "../host";
import { Async, Avatar, EmptyState, Page, useResource } from "../kitx";
import { useSession } from "../session";
import { ROLE_LABEL, canOpenSection } from "../perms";
import { readWaiting, waitingLines, waitingTotal } from "../waitingApprovals";
import { bare, firstName, greeting, plural } from "../util";
import { PackageIcon } from "../PackageIcon";
import { ago } from "@mini/kit";
import type { AuditRow, MeWorkspace, OrgTask } from "../types";
import { scopeLabel } from "./common";
import { evidenceIsCurrent } from "../projectHome";
import { dueText, isOverdue, isoDay, myWork } from "../projects";
import { memberNews, snapshotIcon, snapshotLabel, snapshotWhere } from "../collab";
import { AccessNotices } from "./AccessNotices";
import { isNeededTask } from "../whatNeedsMe";
import { CollaborationInbox, type InboxLayoutProps } from "./CollaborationInbox";
import { Elsewhere } from "./Elsewhere";
import { OutsideMail } from "./FederationSettings";
import { openBoard } from "./Projects";
import { PolicyYouCanRead, usePolicyReadSwitch } from "./PolicyRead";
import { FloorOnHome } from "./Floor";
import { Fold } from "../fold";
import { GaveOut } from "./GaveOut";
import { List } from "../moves";
import { WithYourTeams } from "./TeamItems";
import { WaitingForOthers } from "./WaitingForOthers";

/** Who Home greets: the first name, or the whole name when the first word is the organisation's ("Acme Admin" in Acme), so it never reads as greeting the company. */
export function greetName(name: string | undefined, email: string | undefined, orgName: string): string {
  const first = firstName(name, email);
  return name && first.toLowerCase() === firstName(orgName).toLowerCase() ? name.trim() : first;
}

/** The line under an app in the catalog: what kind of app it is, then when it was added. The version is a detail, so it is the row's tooltip. */
export function catalogLine(category: string | undefined, added: string): string {
  const word = (category ?? "").trim().replace(/[-_]+/g, " ");
  const kind = word.toLowerCase() === "other" ? "" : word;
  return [kind && kind.charAt(0).toUpperCase() + kind.slice(1), added && `Added ${added}`].filter(Boolean).join(" · ");
}

/** The line under "More on Home": what is in it today, so that nobody opens it for something that is not there. Empty when nothing is. */
export function moreLine(parts: readonly (string | false | undefined)[]): string {
  const there = parts.filter((p): p is string => !!p);
  const line = there.length < 2 ? there.join("") : `${there.slice(0, -1).join(", ")} and ${there.at(-1)}`;
  return line.charAt(0).toUpperCase() + line.slice(1);
}

type News = { id: string; at: number; who?: string; title: string; body: string; kind: string; go?: () => void };

function announcementOf(r: AuditRow, nameOf: (id?: string | null) => string): News | null {
  if (!/announce/i.test(r.action)) return null;
  const d = r.detail ?? {};
  const who = r.actor?.name ?? nameOf(r.actorUserId);
  return { id: r.id, at: r.at, who, kind: "Announcement", title: String(d.title ?? "Announcement"), body: String(d.message ?? d.body ?? d.text ?? "") };
}

const isArchived = (archived: ReadonlySet<string> | undefined) => (p: { id: string }) => !!archived?.has(bare(p.id));

/** "3 projects", counting what is still going on: the archived ones are said on their own line. */
function projectsWords(w: MeWorkspace, archived: ReadonlySet<string> | undefined): string {
  const live = w.projects.filter((p) => !isArchived(archived)(p)).length;
  return live ? plural(live, "project") : w.projects.length ? "No open projects" : "No projects";
}

/** A workspace's projects, with the archived ones folded into one line that opens. */
function ProjectLinks({ workspace: w, archived }: { workspace: MeWorkspace; archived: ReadonlySet<string> | undefined }) {
  const s = useSession();
  const [open, setOpen] = useState(false);
  const old = w.projects.filter(isArchived(archived)), live = w.projects.filter((p) => !old.includes(p));
  const row = (list: typeof live, label: string) => (
    <List class="portal-projectlinks" aria-label={label}>
      {list.map((p) => <li key={p.id}><Button size="sm" kind="ghost" icon="folder" title={p.name} style={{ maxWidth: "100%" }} onClick={() => s.go("projects", { project: bare(p.id) })}><span class="ell">{p.name}</span></Button></li>)}
    </List>
  );
  return <>
    {live.length > 0 && row(live, `Projects in ${w.name}`)}
    {old.length > 0 && <div class="portal-projectlinks-old"><LinkButton tone="muted" expanded={open} onClick={() => setOpen(!open)}>{plural(old.length, "archived project")}</LinkButton></div>}
    {old.length > 0 && open && row(old, `Archived projects in ${w.name}`)}
  </>;
}

function useScopedApps<T>(key: string, read: () => Promise<T>, skip = false) {
  const res = useResource(async () => {
    try { return { key, items: await read(), error: null }; }
    catch (error) { return { key, items: undefined, error: toPortalError(error) }; }
  }, [key], skip, ["catalog"]);
  const current = !skip && res.data?.key === key ? res.data : undefined;
  return {
    ...res,
    data: current?.items,
    error: res.loading ? null : current?.error ?? null,
    loading: !skip && (res.loading || !current),
    loadedAt: current ? res.loadedAt : undefined,
    set: (items: Awaited<T>) => res.set({ key, items, error: null }),
  };
}

/** Where a task is, under its title: "Design › Website · In progress". */
const whereOf = (t: OrgTask): string => `${t.scope ? `${t.scope.workspace.name}${t.scope.project ? ` › ${t.scope.project.name}` : ""}` : ""}${t.columnName ? ` · ${t.columnName}` : ""}`;

export function Home() {
  return <CollaborationInbox layout={HomeContent} />;
}

// Home, top to bottom: the greeting, "Needs you" (one list: approvals, decisions, due tasks and the inbox), "In your
// other organisations" (only when something waits there), "Your work", "Work you gave out", "Waiting for others", "With your teams", "Your
// workspaces and projects", then "More on Home": one closed fold holding the rest (apps, shared, team skills, news,
// the catalog and outside mail), which opens by itself when something in it failed or a workspace was chosen.
function HomeContent({ needs }: InboxLayoutProps) {
  const s = useSession();
  const org = bare(s.org.id);
  const wsList = s.org.workspaces;
  const wanted = bare(s.nav.params.workspace);
  const today = isoDay();
  const selectionScope = JSON.stringify([s.account, s.me.user.id, org, wanted]);
  const [pick, setPick] = useState<{ scope: string; workspace: string }>();
  const selected = pick?.scope === selectionScope ? pick.workspace : wanted;
  // On a first membership update the automatic default follows the current list.
  // Explicit links and picks remain exact, even if that workspace is no longer listed.
  const wsId = selected || bare(wsList[0]?.id);
  const ws = wsList.find(w => bare(w.id) === wsId);
  const workspaceUnavailable = !!selected && !ws;
  const setWsId = (workspace: string) => setPick({ scope: selectionScope, workspace });

  // Announcements come from the audit log, which only admins and approvers may read; everyone else skips the call.
  const notes = useResource(async () => {
    if (!canOpenSection("audit", s.role, s.isOperator)) return [];
    try {
      const rows = await api.audit(org, { limit: 60 });
      return rows.filter((r) => /announce/i.test(r.action)).slice(0, 3);
    } catch (e) {
      if (isForbidden(e)) return [];
      throw e;
    }
  }, [org], false, ["tree"]);
  // Policy and skill news, readable by every member including guests.
  // A failed load leaves the news without policy items; the sentences (Labs) say so rather than vanish.
  const policy = useResource(() => api.effectivePolicy(org), [org], false, ["policy"]);
  const currentPolicy = policy.loading || policy.error ? undefined : policy.data;
  const skills = useResource(() => api.skills(org), [org], false, ["policy"]);
  const currentSkills = skills.loading || skills.error ? undefined : skills.data;
  // Older Portals have no skills route; transient errors can be checked again.
  const skillReadFailed = !!skills.error && !s.offline && skills.error.status !== 404 && !isForbidden(skills.error);
  const skillScope = JSON.stringify([s.account, s.me.user.id, org]);
  const skillRetry = useRef({ scope: skillScope, pending: false });
  if (skillRetry.current.scope !== skillScope) skillRetry.current = { scope: skillScope, pending: false };
  const skillAttempt = skillRetry.current;
  const retrySkills = async () => {
    if (skillRetry.current !== skillAttempt || skillAttempt.pending || !skillReadFailed) return;
    skillAttempt.pending = true;
    try { await skills.reload(); } finally { skillAttempt.pending = false; }
  };
  const checkingSkills = skills.loading && skillAttempt.pending;
  const tasks = useResource(() => api.orgTasks(org, { assignee: "me" }), [org], false, ["tasks"]);
  const shared = useResource(() => api.snapshots(org, { limit: 5 }), [org], false, ["snapshots"]);
  const [expiryTick, checkExpiry] = useState(0);
  const recent = useMemo(() => {
    const now = Date.now();
    return shared.data?.filter(item => evidenceIsCurrent(item, now));
  }, [shared.data, expiryTick]);
  const nextExpiry = recent?.reduce((soonest, item) => Math.min(soonest, item.expiresAt ?? Infinity), Infinity) ?? Infinity;
  useEffect(() => {
    if (!Number.isFinite(nextExpiry)) return;
    const timer = setTimeout(() => checkExpiry(n => n + 1), Math.min(2_147_483_647, Math.max(0, nextExpiry - Date.now())));
    return () => clearTimeout(timer);
  }, [nextExpiry, expiryTick]);
  // People and approvals are counted only where the role may see them: a member without a directory or an Approvals section sees neither number.
  const headcount = useResource(async () => (await api.people(org).catch(() => null))?.length, [org], false, ["tree"]);
  const canApprove = canOpenSection("approvals", s.role, s.isOperator);
  const waiting = useResource(async () => {
    if (!canApprove) return undefined;
    return readWaiting(org, s.account, s.role);
  }, [org, canApprove, s.account, s.role], false, ["catalog", "members"]);
  // Policy you can read (Labs): the same published policy, as sentences.
  const readable = usePolicyReadSwitch();
  const appsScope = JSON.stringify([s.account, s.me.user.id, org, wsId, workspaceUnavailable]);
  const effective = useScopedApps(appsScope, () => api.effectiveTemplate(org, wsId || undefined), workspaceUnavailable);
  const catalog = useScopedApps(appsScope, () => api.catalog({ org, workspace: wsId || undefined }), workspaceUnavailable);
  const catalogScope = JSON.stringify([appsScope, s.me.user.id]);
  const catalogRetry = useRef<{ scope: string; pending: boolean }>({ scope: catalogScope, pending: false });
  if (catalogRetry.current.scope !== catalogScope) catalogRetry.current = { scope: catalogScope, pending: false };
  const retryScope = catalogRetry.current;
  useEffect(() => { if (!catalog.loading) retryScope.pending = false; }, [catalog.loading, catalog.error, catalog.loadedAt, retryScope]);
  const retryCatalog = async () => {
    if (catalogRetry.current !== retryScope || retryScope.pending || !catalog.error) return;
    retryScope.pending = true;
    await catalog.reload();
  };
  const checkingCatalogRetry = catalog.loading && retryScope.pending;

  const names = new Map((catalog.data ?? []).map((c) => [c.packageId, c.name]));
  const icons = new Map((catalog.data ?? []).map((c) => [c.packageId, c.iconSvg]));
  // Which projects are archived is not in the session. A read that fails leaves every project in its place.
  const projectKey = JSON.stringify(wsList.map((w) => [w.id, w.projects.map((p) => p.id)]));
  const archived = useResource(async () => {
    const lists = await Promise.all(wsList.filter((w) => w.projects.length > 0).map((w) => api.projects(bare(w.id)).catch(() => [])));
    return new Set(lists.flat().filter((p) => p.status === "archived").map((p) => bare(p.id)));
  }, [org, projectKey], false, ["tree"]).data;
  const work = useMemo(() => myWork(tasks.data ?? [], s.me.user.id, today), [tasks.data, s.me.user.id, today]);
  const checkingEmptyWork = tasks.data !== undefined && work.open === 0 && (tasks.loading || !!tasks.error);
  const visibleWork = checkingEmptyWork ? { ...tasks, data: undefined, loadedAt: undefined } : tasks;
  // Tasks that are overdue or due this week are rows of Needs you; Your work lists what comes after them.
  const later = useMemo(() => myWork((tasks.data ?? []).filter((t) => !isNeededTask(t, s.me.user.id, today)), s.me.user.id, today).next, [tasks.data, s.me.user.id, today]);
  // With nothing after what Needs you holds, the section would be a heading over nothing. It goes once that is known, and stays
  // away while it is read again, so the page does not jump; a read that failed brings it back until one succeeds.
  const nothingLater = useRef(false);
  if (tasks.error) nothingLater.current = false;
  else if (!tasks.loading && tasks.data) nothingLater.current = later.length === 0;
  const showWork = later.length > 0 || !nothingLater.current;
  const role = ROLE_LABEL[s.role as keyof typeof ROLE_LABEL] ?? s.role;
  const manages = s.role === "owner" || s.role === "admin";
  const facts = [
    manages ? `You manage ${s.org.name}` : `${role} of ${s.org.name}`,
    headcount.data ? `${headcount.data} ${headcount.data === 1 ? "person" : "people"}` : "",
    `${wsList.length} ${wsList.length === 1 ? "workspace" : "workspaces"}`,
  ].filter(Boolean).join(" · ");
  const hasShared = (recent?.length ?? 0) > 0 || !!shared.error;
  // With several workspaces the panel stays, so an empty one can be swapped for another from Your workspaces and
  // projects; with one, an empty panel is hidden.
  const checkingWorkspaceApps = wsList.length === 1 && effective.loading && effective.data === undefined;
  const hasApps = workspaceUnavailable || checkingWorkspaceApps || (effective.data?.length ?? 0) > 0 || !!effective.error || wsList.length > 1;
  const hasCatalog = checkingCatalogRetry || (catalog.data?.length ?? 0) > 0 || !!catalog.error;
  const news: News[] = [
    ...(notes.data ?? []).map((r) => announcementOf(r, s.nameOf)).filter((x): x is News => !!x),
    ...memberNews(currentPolicy, currentSkills).map((n) => ({ ...n, go: n.kind === "Team skill" ? () => s.go("shared", { tab: "skills" }) : undefined })),
  ].sort((a, b) => b.at - a.at).slice(0, 3);
  // "More on Home" opens by itself when something in it failed, or a workspace was linked or chosen (its apps are inside).
  const moreNeedsYou = !!selected || !!effective.error || !!catalog.error || skillReadFailed || !!shared.error || !!notes.error;

  const [outsideMail, setOutsideMail] = useState(false);
  const inMore = moreLine([hasApps && "apps", hasShared && "shared items", (skillReadFailed || checkingSkills || !!currentSkills?.length) && "team skills", news.length > 0 && "news", hasCatalog && "the catalog", outsideMail && "outside mail"]);

  return (
    <Page>
      <div>
        <h1 class="t-head" style={{ margin: 0 }}>{greeting()}, {greetName(s.me.user.name, s.me.user.email, s.org.name)}</h1>
        <div class="muted" style={{ fontSize: "var(--pt-fs-sm)", marginTop: "var(--sp-05)" }}>{facts}</div>
      </div>

      {needs({
        tasks: tasks.data, dueTaskCheck: tasks.error ? "unavailable" : tasks.loading ? "checking" : undefined,
        today, approvals: canApprove && waiting.data ? waitingTotal(waiting.data) : undefined,
        approvalLines: canApprove && waiting.data ? waitingLines(waiting.data, s.nameOf) : undefined, onApprovals: canApprove ? () => s.go("approvals") : undefined,
      })}
      <Elsewhere ready={!tasks.loading && !waiting.loading && !effective.loading && !catalog.loading} />

      {showWork && <Section title="Your work" sub={visibleWork.data && work.open > 0 ? `${work.open} open` : undefined} right={<Button size="sm" icon="kanban" onClick={() => s.go("projects")}>All projects</Button>}>
        <Async res={visibleWork} rows={3}>
          {() => (
            <div aria-live="polite">
                <List class="portal-list" aria-label="Your next tasks">
                  {later.map((t) => (
                    <li key={t.id} class="portal-row">
                      <button type="button" class="portal-rowbtn" onClick={() => openBoard(s, { workspaceId: bare(t.workspaceId), projectId: t.projectId ? bare(t.projectId) : null, task: t.id })} aria-label={[t.title, whereOf(t), t.due ? dueText(t.due, today) : "", "Open on the board"].filter(Boolean).join(". ")}>
                        <Tile icon="kanban" size={26} />
                        <span style={{ flex: 1, minWidth: 0 }}>
                          <span class="ell" style={{ display: "block", fontSize: "var(--fs-body)" }}>{t.title}</span>
                          <span class="muted ell" style={{ display: "block", fontSize: "var(--pt-fs-sm)" }}>{whereOf(t)}</span>
                        </span>
                        {t.due && <span class="num" style={{ fontSize: "var(--pt-fs-sm)", flex: "none", color: isOverdue(t, today) ? "var(--danger-ink)" : "var(--muted)" }}>{dueText(t.due, today)}</span>}
                      </button>
                    </li>
                  ))}
                </List>
            </div>
          )}
        </Async>
      </Section>}

      <GaveOut today={today} />
      <WaitingForOthers tasks={tasks.data} />
      <WithYourTeams />

      <Section title="Your workspaces and projects" sub={wsList.length ? `${wsList.length}` : undefined}>
        {wsList.length === 0 ? <EmptyState icon="layers" title="No workspaces yet" sub="You have not been added to a workspace. Ask an admin to add you from Members or Workspaces." /> : (
          <List class="portal-list gap" aria-label="Your workspaces">
            {wsList.map((w) => (
              <li key={w.id} class="card" style={{ padding: "var(--sp-25)", display: "flex", flexDirection: "column", gap: "var(--sp-15)" }}>
                <button type="button" class="portal-rowbtn" aria-pressed={bare(w.id) === wsId} onClick={() => setWsId(bare(w.id))} aria-label={`${w.name}: show its apps`}>
                  <Tile icon="layers" size={30} />
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span class="ell" style={{ display: "block", fontWeight: "var(--fw-semibold)", fontSize: "var(--pt-fs-body)" }}>{w.name}</span>
                    <span class="muted" style={{ display: "block", fontSize: "var(--fs-sm)" }}>{projectsWords(w, archived)}</span>
                  </span>
                  {w.role === "admin" && <Pill kind="progress">Workspace admin</Pill>}
                </button>
                {w.projects.length > 0 && <ProjectLinks workspace={w} archived={archived} />}
              </li>
            ))}
          </List>
        )}
      </Section>
      <FloorOnHome />

      <AccessNotices />
      {readable && <PolicyYouCanRead policies={currentPolicy?.policies} orgName={s.org.name} failed={!!policy.error} loading={policy.loading} onRetry={() => void policy.reload()} />}

      {/* It stays in the page while it is empty: outside mail is read inside it, and says when it is there. */}
      <div hidden={!inMore && !moreNeedsYou}><Fold id="home-more" title="More on Home" sub={inMore} autoOpen={moreNeedsYou}>
        <div class="portal-fold-stack">
        {(hasShared || hasApps) && (
          <div class={hasShared && hasApps ? "portal-home-columns" : undefined}>
            {hasShared && (
              <Section title="Shared with you" right={<Button size="sm" kind="ghost" onClick={() => s.go("shared")}>See all</Button>}>
                <Async res={{ ...shared, data: recent }} rows={2}>
                  {(items) => (
                    <List class="portal-list" aria-label="Recently shared">
                      {items.map((m) => (
                        <li key={m.id} class="portal-row">
                          <button type="button" class="portal-rowbtn" onClick={() => { if (evidenceIsCurrent(m)) s.go("shared", { tab: "snapshots", snapshot: m.id }); }}>
                            <Tile icon={snapshotIcon(m.kind)} size={26} />
                            <span style={{ flex: 1, minWidth: 0 }}>
                              <span class="ell" style={{ display: "block", fontSize: "var(--fs-body)" }}>{m.title}</span>
                              <span class="muted ell" style={{ display: "block", fontSize: "var(--pt-fs-sm)" }}>{snapshotLabel(m.kind)} · {m.authorName ?? s.nameOf(m.authorId)} · {snapshotWhere(m, s.org)} · {ago(m.createdAt)}</span>
                            </span>
                          </button>
                        </li>
                      ))}
                    </List>
                  )}
                </Async>
              </Section>
            )}

            {hasApps && (
              <Section title="Apps for your workspace" sub={!workspaceUnavailable && wsList.length > 1 ? ws?.name : undefined}>
                {workspaceUnavailable ? <p class="muted" role="status">The selected workspace isn't in your current list. Choose a workspace from Your workspaces and projects to check its apps.</p>
                  : checkingWorkspaceApps ? <p class="muted" role="status">Checking workspace apps…</p> : <Async res={effective} rows={3} isEmpty={(d) => d.length === 0} empty={<div class="muted" style={{ fontSize: "var(--fs-sm)" }}>No apps are set for {ws?.name ?? "this workspace"}. Choose another workspace to see its apps.</div>}>
                  {(items) => (
                    <div style={{ display: "flex", flexDirection: "column" }}>
                      {[...items].sort((a, b) => Number(b.required) - Number(a.required)).map((i, n) => (
                        <div key={i.packageId} style={{ display: "flex", alignItems: "center", gap: "var(--sp-25)", padding: "9px 0", borderTop: n ? "1px solid var(--hair)" : 0 }}>
                          <PackageIcon id={i.packageId} name={i.name ?? names.get(i.packageId) ?? i.packageId} svg={icons.get(i.packageId)} size={26} />
                          <span class="ell" style={{ flex: 1, minWidth: 0, fontSize: "var(--fs-body)" }}>{i.name ?? names.get(i.packageId) ?? i.packageId}</span>
                          <Pill kind={i.required ? "progress" : "neutral"}>{i.required ? "Required" : "Suggested"}</Pill>
                        </div>
                      ))}
                    </div>
                  )}
                </Async>}
              </Section>
            )}
          </div>
        )}

        {(skillReadFailed || checkingSkills) && <Section title="Team skills"
          right={<Button size="sm" disabled={checkingSkills} onClick={() => void retrySkills()}>Retry team skills</Button>}>
          <p class="muted" role="status">{checkingSkills ? "Checking team skills…" : "Mini couldn’t check team skills."}</p>
        </Section>}
        {!!currentSkills?.length && (
          <Section title="Team skills" sub={`${currentSkills.length}`} right={<Button size="sm" kind="ghost" onClick={() => s.go("shared", { tab: "skills" })}>See all</Button>}>
            <div class="muted" style={{ fontSize: "var(--pt-fs-sm)" }}>Your agents follow these instructions from your organisation: {currentSkills.slice(0, 4).map((k) => k.name).join(", ")}{currentSkills.length > 4 ? ` and ${currentSkills.length - 4} more` : ""}.</div>
          </Section>
        )}

        {hasCatalog && (
          <Section title="Recently added to the catalog" sub={ws ? scopeLabel(s, "workspace", ws.id).replace("Workspace · ", "") : undefined}>
            {checkingCatalogRetry ? <p class="muted" role="status">Checking the catalog…</p> : <Async res={{ ...catalog, reload: retryCatalog }} rows={2}>
              {(items) => (
                <div class="portal-cards">
                  {[...items].sort((a, b) => (b.approvedAt ?? 0) - (a.approvedAt ?? 0)).slice(0, 6).map((c) => (
                    <Card key={c.packageId} style={{ display: "flex", alignItems: "center", gap: "var(--sp-25)", padding: "var(--sp-25) var(--sp-3)", minWidth: 0 }}>
                      <PackageIcon id={c.packageId} name={c.name} svg={c.iconSvg} size={28} />
                      <div title={`${c.name}, version ${c.version}`} style={{ lineHeight: "var(--lh-tight)", minWidth: 0 }}><div class="ell" style={{ fontWeight: "var(--fw-semibold)", fontSize: "var(--fs-body)" }}>{c.name}</div><div class="muted ell" style={{ fontSize: "var(--pt-fs-sm)" }}>{catalogLine(c.category, c.approvedAt ? ago(c.approvedAt) : "")}</div></div>
                    </Card>
                  ))}
                </div>
              )}
            </Async>}
          </Section>
        )}
        {news.length > 0 && (
          <List class="portal-list gap" aria-label="News from your organisation">
            {news.map((n) => (
              <li key={n.id}>
                <Card style={{ display: "flex", gap: "var(--sp-3)", alignItems: "flex-start" }}>
                  <Avatar name={n.who ?? "Your organisation"} size={30} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: "flex", gap: "var(--sp-2)", alignItems: "center", flexWrap: "wrap" }}><b style={{ fontSize: "var(--pt-fs-body)" }}>{n.title}</b><Pill kind="progress">{n.kind}</Pill></div>
                    {n.body && <div style={{ fontSize: "var(--fs-body)", marginTop: 3 }}>{n.body}</div>}
                    <div class="muted" style={{ fontSize: "var(--pt-fs-sm)", marginTop: "var(--sp-1)" }}>{n.who ? `${n.who} · ` : ""}{ago(n.at)}</div>
                  </div>
                  {n.go && <Button size="sm" onClick={n.go} label={`Read: ${n.title}`}>Read</Button>}
                </Card>
              </li>
            ))}
          </List>
        )}
        <OutsideMail onThere={setOutsideMail} />
        </div>
      </Fold></div>
    </Page>
  );
}
