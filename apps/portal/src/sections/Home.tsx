import { useEffect, useState } from "preact/hooks";
import { Card, Pill, Section, Select, Tile, Who } from "@mini/kit";
import * as api from "../portal";
import { isForbidden } from "../host";
import { Async, EmptyState, Page, useResource } from "../kitx";
import { useSession } from "../session";
import { ROLE_LABEL, canOpenSection } from "../perms";
import { bare, firstName, greeting } from "../util";
import { ago } from "@mini/kit";
import type { AuditRow } from "../types";
import { scopeLabel } from "./common";

function announcementOf(r: AuditRow): { title: string; body: string; kind: "Announcement" | "Policy" } | null {
  const d = r.detail ?? {};
  if (/announce/i.test(r.action)) return { kind: "Announcement", title: String(d.title ?? "Announcement"), body: String(d.message ?? d.body ?? d.text ?? "") };
  if (/^policy\.publish/i.test(r.action)) { // drafts are not news for anyone
    const area = String(d.area ?? r.targetId ?? "").replace(/^.*\//, "");
    return { kind: "Policy", title: `${area ? area.charAt(0).toUpperCase() + area.slice(1) + " policy" : "Policy"} published${d.version ? ` (v${d.version})` : ""}`, body: String(d.note ?? d.message ?? "New rules apply to organisation workspaces on members' devices.") };
  }
  return null;
}

export function Home() {
  const s = useSession();
  const org = bare(s.org.id);
  const wsList = s.org.workspaces;
  const wanted = s.nav.params.workspace;
  const [wsId, setWsId] = useState<string>(bare(wsList.find((w) => bare(w.id) === wanted)?.id) || bare(wsList[0]?.id));
  useEffect(() => { if (wanted && wsList.some((w) => bare(w.id) === wanted)) setWsId(wanted); }, [wanted]);

  const notes = useResource(async () => {
    if (!canOpenSection("audit", s.role, s.isOperator)) return []; // the audit log is for admins and approvers
    try {
      const rows = await api.audit(org, { limit: 60 });
      return rows.map((r) => ({ r, a: announcementOf(r) })).filter((x) => x.a).slice(0, 3) as { r: AuditRow; a: NonNullable<ReturnType<typeof announcementOf>> }[];
    } catch (e) {
      if (isForbidden(e)) return []; // the audit log is for admins; members just see no announcements
      throw e;
    }
  }, [org]);
  const effective = useResource(() => api.effectiveTemplate(org, wsId || undefined), [org, wsId]);
  const catalog = useResource(() => api.catalog({ org, workspace: wsId || undefined }), [org, wsId]);

  const names = new Map((catalog.data ?? []).map((c) => [c.packageId, c.name]));
  const ws = wsList.find((w) => bare(w.id) === wsId);

  return (
    <Page>
      <div>
        <h1 style={{ margin: 0, fontSize: 22, fontWeight: 650, letterSpacing: "-.01em" }}>{greeting()}, {firstName(s.me.user.name, s.me.user.email)}</h1>
        <div class="muted" style={{ fontSize: 12.5, marginTop: 3 }}>{s.org.name}{ws ? ` · ${ws.name}` : ""} · {ROLE_LABEL[s.role as keyof typeof ROLE_LABEL] ?? s.role}</div>
      </div>

      {notes.data && notes.data.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {notes.data.map(({ r, a }) => (
            <Card key={r.id} style={{ display: "flex", gap: 12, alignItems: "flex-start" }}>
              <Who name={r.actor?.name ?? s.nameOf(r.actorUserId)} size={30} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: "flex", gap: 8, alignItems: "center" }}><b style={{ fontSize: 13.5 }}>{a.title}</b><Pill kind="progress">{a.kind}</Pill></div>
                {a.body && <div style={{ fontSize: 13, marginTop: 3 }}>{a.body}</div>}
                <div class="muted" style={{ fontSize: 11.5, marginTop: 4 }}>{r.actor?.name ?? s.nameOf(r.actorUserId)} · {ago(r.at)}</div>
              </div>
            </Card>
          ))}
        </div>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "minmax(0,1.3fr) minmax(0,1fr)", gap: 28 }}>
        <Section title="Your workspaces and projects" sub={`${wsList.length}`}>
          {wsList.length === 0 ? <EmptyState icon="layers" title="No workspaces yet" sub="You have not been added to a workspace. An admin can add you from Members or Workspaces." /> : (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {wsList.map((w) => (
                <Card key={w.id} selected={bare(w.id) === wsId} onClick={() => setWsId(bare(w.id))} style={{ cursor: "pointer" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    <Tile icon="layers" size={30} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 600, fontSize: 13.5 }}>{w.name}</div>
                      <div class="muted" style={{ fontSize: 12 }}>{w.projects.length ? w.projects.map((p) => p.name).join(" · ") : "No projects"}</div>
                    </div>
                    <Pill kind={w.role === "admin" || !w.role ? "progress" : "neutral"}>{w.role === "admin" ? "Workspace admin" : w.role ? "Member" : "Org admin"}</Pill>
                  </div>
                </Card>
              ))}
            </div>
          )}
        </Section>

        <Section title="Apps for your workspace" right={wsList.length > 1 ? <Select label="" width={170} value={wsId} options={wsList.map((w) => ({ value: bare(w.id), label: w.name }))} onChange={setWsId} /> : undefined}>
          <Async res={effective} rows={3} isEmpty={(d) => d.length === 0} empty={<EmptyState icon="box" title="No apps set by your organisation" sub="Admins can choose required and suggested apps under Catalog › Templates." />}>
            {(items) => (
              <div style={{ display: "flex", flexDirection: "column" }}>
                {[...items].sort((a, b) => Number(b.required) - Number(a.required)).map((i) => (
                  <div key={i.packageId} style={{ display: "flex", alignItems: "center", gap: 10, padding: "9px 0", borderTop: "1px solid var(--hair)" }}>
                    <Tile icon="box" size={26} />
                    <span style={{ flex: 1, fontSize: 13 }}>{i.name ?? names.get(i.packageId) ?? i.packageId}</span>
                    <Pill kind={i.required ? "progress" : "neutral"}>{i.required ? "Required" : "Suggested"}</Pill>
                  </div>
                ))}
              </div>
            )}
          </Async>
        </Section>
      </div>

      <Section title="Recently added to the catalog" sub={ws ? scopeLabel(s, "workspace", ws.id).replace("Workspace · ", "") : undefined}>
        <Async res={catalog} rows={2} isEmpty={(d) => d.length === 0} empty={<EmptyState icon="box" title="Nothing in the catalog yet" sub="Approved apps show up here." />}>
          {(items) => (
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
              {[...items].sort((a, b) => (b.approvedAt ?? 0) - (a.approvedAt ?? 0)).slice(0, 6).map((c) => (
                <Card key={c.packageId} style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 12px", minWidth: 200 }}>
                  <Tile icon="box" size={28} />
                  <div style={{ lineHeight: 1.25 }}><div style={{ fontWeight: 600, fontSize: 13 }}>{c.name}</div><div class="muted" style={{ fontSize: 11.5 }}>v{c.version}{c.approvedAt ? ` · ${ago(c.approvedAt)}` : ""}</div></div>
                </Card>
              ))}
            </div>
          )}
        </Async>
      </Section>
    </Page>
  );
}
