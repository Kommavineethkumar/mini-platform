import { useEffect, useMemo, useState } from "preact/hooks";
import { Button, Card, Pill, Section, Select, Stat, Tile } from "@mini/kit";
import * as api from "../portal";
import { isForbidden } from "../host";
import { Async, EmptyState, Page, Who, useResource } from "../kitx";
import { useSession } from "../session";
import { ROLE_LABEL, canOpenSection } from "../perms";
import { bare, firstName, greeting } from "../util";
import { ago } from "@mini/kit";
import type { AuditRow } from "../types";
import { scopeLabel } from "./common";
import { dueText, isOverdue, isoDay, myWork } from "../projects";
import { memberNews, snapshotIcon, snapshotLabel, snapshotWhere } from "../collab";
import { AccessNotices } from "./AccessNotices";
import { HomeSummary } from "./HomeSummary";
import { WhatNeedsMe } from "./WhatNeedsMe";
import { whatNeedsMe, type NeedRow } from "../whatNeedsMe";
import { CollaborationInbox, type InboxLayoutProps } from "./CollaborationInbox";
import { OutsideMail } from "./FederationSettings";
import { openBoard } from "./Projects";
import { PolicyYouCanRead, usePolicyReadSwitch } from "./PolicyRead";
import { FloorOnHome } from "./Floor";

type News = { id: string; at: number; who?: string; title: string; body: string; kind: string; go?: () => void };

function announcementOf(r: AuditRow, nameOf: (id?: string | null) => string): News | null {
  if (!/announce/i.test(r.action)) return null;
  const d = r.detail ?? {};
  const who = r.actor?.name ?? nameOf(r.actorUserId);
  return { id: r.id, at: r.at, who, kind: "Announcement", title: String(d.title ?? "Announcement"), body: String(d.message ?? d.body ?? d.text ?? "") };
}

export function Home() {
  return <CollaborationInbox layout={HomeContent} />;
}

function HomeContent({ inbox, section }: InboxLayoutProps) {
  const s = useSession();
  const org = bare(s.org.id);
  const wsList = s.org.workspaces;
  const wanted = s.nav.params.workspace;
  const today = isoDay();
  const [wsId, setWsId] = useState<string>(bare(wsList.find((w) => bare(w.id) === wanted)?.id) || bare(wsList[0]?.id));
  useEffect(() => { if (wanted && wsList.some((w) => bare(w.id) === wanted)) setWsId(wanted); }, [wanted]);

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
  const [policyFailed, setPolicyFailed] = useState(false);
  const policy = useResource(() => api.effectivePolicy(org).then((p) => { setPolicyFailed(false); return p; }, () => { setPolicyFailed(true); return undefined; }), [org], false, ["policy"]);
  const skills = useResource(() => api.skills(org).catch(() => [] as Awaited<ReturnType<typeof api.skills>>), [org], false, ["policy"]);
  const tasks = useResource(() => api.orgTasks(org, { assignee: "me" }), [org], false, ["tasks"]);
  const shared = useResource(() => api.snapshots(org, { limit: 5 }), [org], false, ["snapshots"]);
  // People and approvals are counted only where the role may see them: a member without a directory or an Approvals section sees neither number.
  const headcount = useResource(async () => (await api.people(org).catch(() => null))?.length, [org], false, ["tree"]);
  const canApprove = canOpenSection("approvals", s.role, s.isOperator);
  const waiting = useResource(async () => {
    if (!canApprove) return undefined;
    const [agent, listings] = await Promise.all([api.agentRequests(org, "pending"), api.pendingListings(org)]);
    return agent.length + listings.length;
  }, [org, canApprove], false, ["catalog"]);
  // Policy you can read (Labs): the same published policy, as sentences.
  const readable = usePolicyReadSwitch();
  const effective = useResource(() => api.effectiveTemplate(org, wsId || undefined), [org, wsId], false, ["catalog"]);
  const catalog = useResource(() => api.catalog({ org, workspace: wsId || undefined }), [org, wsId], false, ["catalog"]);

  const names = new Map((catalog.data ?? []).map((c) => [c.packageId, c.name]));
  const ws = wsList.find((w) => bare(w.id) === wsId);
  const work = useMemo(() => myWork(tasks.data ?? [], s.me.user.id, today), [tasks.data, s.me.user.id, today]);
  // What needs me: the same tasks and approvals count, plus the unread rows of the inbox below (read again on task changes).
  const needs = useMemo(() => whatNeedsMe({ tasks: tasks.data ?? [], meId: s.me.user.id, today, notifications: inbox.data ?? [], approvals: canApprove ? waiting.data : undefined }),
    [tasks.data, inbox.data, s.me.user.id, today, canApprove, waiting.data]);
  const openNeed = (r: NeedRow) => {
    const t = r.target;
    if (t.to === "approvals") s.go("approvals");
    else if (t.to === "message") s.go("messages", { conversation: t.conversationId, message: t.messageId });
    else openBoard(s, { workspaceId: bare(t.workspaceId), projectId: t.projectId ? bare(t.projectId) : null, task: t.task });
  };
  const news: News[] = [
    ...(notes.data ?? []).map((r) => announcementOf(r, s.nameOf)).filter((x): x is News => !!x),
    ...memberNews(policy.data, skills.data).map((n) => ({ ...n, go: n.kind === "Team skill" ? () => s.go("shared", { tab: "skills" }) : undefined })),
  ].sort((a, b) => b.at - a.at).slice(0, 3);

  return (
    <Page>
      <div>
        <h1 style={{ margin: 0, fontSize: 22, fontWeight: 650, letterSpacing: "-.01em" }}>{greeting()}, {firstName(s.me.user.name, s.me.user.email)}</h1>
        <div class="muted" style={{ fontSize: 12.5, marginTop: 3 }}>{s.org.name}{ws ? ` · ${ws.name}` : ""} · {ROLE_LABEL[s.role as keyof typeof ROLE_LABEL] ?? s.role}</div>
      </div>

      <HomeSummary orgName={s.org.name} people={headcount.data ?? undefined} workspaces={wsList.length} role={ROLE_LABEL[s.role as keyof typeof ROLE_LABEL] ?? s.role}
        approvals={canApprove ? waiting.data : undefined} onApprovals={canApprove ? () => s.go("approvals") : undefined} />
      <WhatNeedsMe rows={needs.rows} total={needs.total} loading={tasks.loading || inbox.loading} onOpen={openNeed} />
      <AccessNotices />
      <FloorOnHome />
      {news.length > 0 && (
        <ul class="portal-list gap" aria-label="News from your organisation">
          {news.map((n) => (
            <li key={n.id}>
              <Card style={{ display: "flex", gap: "var(--sp-3)", alignItems: "flex-start" }}>
                <Who name={n.who ?? "Your organisation"} size={30} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: "flex", gap: "var(--sp-2)", alignItems: "center", flexWrap: "wrap" }}><b style={{ fontSize: 13.5 }}>{n.title}</b><Pill kind="progress">{n.kind}</Pill></div>
                  {n.body && <div style={{ fontSize: "var(--fs-body)", marginTop: 3 }}>{n.body}</div>}
                  <div class="muted" style={{ fontSize: 11.5, marginTop: "var(--sp-1)" }}>{n.who ? `${n.who} · ` : ""}{ago(n.at)}</div>
                </div>
                {n.go && <Button size="sm" onClick={n.go}>Read</Button>}
              </Card>
            </li>
          ))}
        </ul>
      )}

      {readable && <PolicyYouCanRead policies={policy.data?.policies} orgName={s.org.name} failed={policyFailed} loading={policy.loading} onRetry={() => void policy.reload()} />}
      {section}
      <Section title="Your work" sub={tasks.data ? `${work.open} open` : undefined} right={<Button size="sm" icon="kanban" onClick={() => s.go("projects")}>All projects</Button>}>
        <Async res={tasks} rows={3}>
          {() => (
            <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-25)" }}>
              <div class="portal-stats" aria-live="polite">
                <div class="card" style={{ padding: "var(--sp-25) var(--sp-35)" }}><Stat size={22} n={<span class="num">{work.open}</span>} label="Assigned to you" /></div>
                <div class="card" style={{ padding: "var(--sp-25) var(--sp-35)" }}><Stat size={22} n={<span class="num" style={{ color: work.overdue ? "var(--danger-ink)" : undefined }}>{work.overdue}</span>} label="Overdue" /></div>
                <div class="card" style={{ padding: "var(--sp-25) var(--sp-35)" }}><Stat size={22} n={<span class="num">{work.dueSoon}</span>} label="Due this week" /></div>
              </div>
              {work.next.length === 0 ? <div class="muted" style={{ fontSize: 12.5 }}>Nothing assigned to you. Tasks people give you on the Board show up here.</div> : (
                <ul class="portal-list" aria-label="Your next tasks">
                  {work.next.map((t) => (
                    <li key={t.id} class="portal-row">
                      <button type="button" class="portal-rowbtn" onClick={() => openBoard(s, { workspaceId: bare(t.workspaceId), projectId: t.projectId ? bare(t.projectId) : null, task: t.id })} aria-label={`${t.title}. Open on the board`}>
                        <Tile icon="kanban" size={26} />
                        <span style={{ flex: 1, minWidth: 0 }}>
                          <span class="ell" style={{ display: "block", fontSize: "var(--fs-body)" }}>{t.title}</span>
                          <span class="muted ell" style={{ display: "block", fontSize: 11.5 }}>{t.scope ? `${t.scope.workspace.name}${t.scope.project ? ` › ${t.scope.project.name}` : ""}` : ""}{t.columnName ? ` · ${t.columnName}` : ""}</span>
                        </span>
                        {t.due && <span class="num" style={{ fontSize: 11.5, flex: "none", color: isOverdue(t, today) ? "var(--danger-ink)" : "var(--muted)" }}>{dueText(t.due, today)}</span>}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </Async>
      </Section>

      <div class="portal-home-columns">
        <Section title="Your workspaces and projects" sub={`${wsList.length}`}>
          {wsList.length === 0 ? <EmptyState icon="layers" title="No workspaces yet" sub="You have not been added to a workspace. An admin can add you from Members or Workspaces." /> : (
            <ul class="portal-list gap" aria-label="Your workspaces">
              {wsList.map((w) => (
                <li key={w.id} class="card" style={{ padding: "var(--sp-25)", display: "flex", flexDirection: "column", gap: "var(--sp-15)" }}>
                  <button type="button" class="portal-rowbtn" aria-pressed={bare(w.id) === wsId} onClick={() => setWsId(bare(w.id))} aria-label={`${w.name}: show its apps`}>
                    <Tile icon="layers" size={30} />
                    <span style={{ flex: 1, minWidth: 0 }}>
                      <span class="ell" style={{ display: "block", fontWeight: "var(--fw-semibold)", fontSize: 13.5 }}>{w.name}</span>
                      <span class="muted" style={{ display: "block", fontSize: "var(--fs-sm)" }}>{w.projects.length ? `${w.projects.length} project${w.projects.length === 1 ? "" : "s"}` : "No projects"}</span>
                    </span>
                    <Pill kind={w.role === "admin" || !w.role ? "progress" : "neutral"}>{w.role === "admin" ? "Workspace admin" : w.role ? "Member" : "Org admin"}</Pill>
                  </button>
                  {w.projects.length > 0 && (
                    <div style={{ display: "flex", gap: "var(--sp-15)", flexWrap: "wrap", paddingLeft: 46 }}>
                      {w.projects.map((p) => <Button key={p.id} size="sm" kind="ghost" icon="folder" onClick={() => s.go("projects", { project: bare(p.id) })}>{p.name}</Button>)}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Section>

        <div style={{ display: "flex", flexDirection: "column", gap: 22, minWidth: 0 }}>
          <Section title="Shared with you" right={<Button size="sm" kind="ghost" onClick={() => s.go("shared")}>See all</Button>}>
            <Async res={shared} rows={2} isEmpty={(d) => d.length === 0} empty={<div class="muted" style={{ fontSize: 12.5 }}>Nothing shared yet. Boards, agent runs, notes and dashboards your teammates share show up here.</div>}>
              {(items) => (
                <ul class="portal-list" aria-label="Recently shared">
                  {items.map((m) => (
                    <li key={m.id} class="portal-row">
                      <button type="button" class="portal-rowbtn" onClick={() => s.go("shared", { tab: "snapshots", snapshot: m.id })}>
                        <Tile icon={snapshotIcon(m.kind)} size={26} />
                        <span style={{ flex: 1, minWidth: 0 }}>
                          <span class="ell" style={{ display: "block", fontSize: "var(--fs-body)" }}>{m.title}</span>
                          <span class="muted ell" style={{ display: "block", fontSize: 11.5 }}>{snapshotLabel(m.kind)} · {m.authorName ?? s.nameOf(m.authorId)} · {snapshotWhere(m, s.org)} · {ago(m.createdAt)}</span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </Async>
          </Section>

          <Section title="Apps for your workspace" right={wsList.length > 1 ? <Select label="" width={170} value={wsId} options={wsList.map((w) => ({ value: bare(w.id), label: w.name }))} onChange={setWsId} /> : undefined}>
            <Async res={effective} rows={3} isEmpty={(d) => d.length === 0} empty={<EmptyState icon="box" title="No apps set by your organisation" sub="Admins can choose required and suggested apps under Catalog › Templates." />}>
              {(items) => (
                <div style={{ display: "flex", flexDirection: "column" }}>
                  {[...items].sort((a, b) => Number(b.required) - Number(a.required)).map((i) => (
                    <div key={i.packageId} style={{ display: "flex", alignItems: "center", gap: "var(--sp-25)", padding: "9px 0", borderTop: "1px solid var(--hair)" }}>
                      <Tile icon="box" size={26} />
                      <span class="ell" style={{ flex: 1, minWidth: 0, fontSize: "var(--fs-body)" }}>{i.name ?? names.get(i.packageId) ?? i.packageId}</span>
                      <Pill kind={i.required ? "progress" : "neutral"}>{i.required ? "Required" : "Suggested"}</Pill>
                    </div>
                  ))}
                </div>
              )}
            </Async>
          </Section>

          {(skills.data?.length ?? 0) > 0 && (
            <Section title="Team skills" sub={`${skills.data!.length}`} right={<Button size="sm" kind="ghost" onClick={() => s.go("shared", { tab: "skills" })}>See all</Button>}>
              <div class="muted" style={{ fontSize: 12.5 }}>Your agents follow these instructions from your organisation: {skills.data!.slice(0, 4).map((k) => k.name).join(", ")}{skills.data!.length > 4 ? ` and ${skills.data!.length - 4} more` : ""}.</div>
            </Section>
          )}
        </div>
      </div>

      <Section title="Recently added to the catalog" sub={ws ? scopeLabel(s, "workspace", ws.id).replace("Workspace · ", "") : undefined}>
        <Async res={catalog} rows={2} isEmpty={(d) => d.length === 0} empty={<EmptyState icon="box" title="Nothing in the catalog yet" sub="Approved apps show up here." />}>
          {(items) => (
            <div class="portal-cards">
              {[...items].sort((a, b) => (b.approvedAt ?? 0) - (a.approvedAt ?? 0)).slice(0, 6).map((c) => (
                <Card key={c.packageId} style={{ display: "flex", alignItems: "center", gap: "var(--sp-25)", padding: "var(--sp-25) var(--sp-3)", minWidth: 0 }}>
                  <Tile icon="box" size={28} />
                  <div style={{ lineHeight: 1.25, minWidth: 0 }}><div class="ell" style={{ fontWeight: "var(--fw-semibold)", fontSize: "var(--fs-body)" }}>{c.name}</div><div class="muted" style={{ fontSize: 11.5 }}>v{c.version}{c.approvedAt ? ` · ${ago(c.approvedAt)}` : ""}</div></div>
                </Card>
              ))}
            </div>
          )}
        </Async>
      </Section>
      <OutsideMail />
    </Page>
  );
}
