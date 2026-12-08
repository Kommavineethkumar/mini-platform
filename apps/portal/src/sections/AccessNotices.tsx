// A teammate who was removed from a project or workspace is told who removed them and when, instead of finding an
// empty list or a bare "not found" (Prompt 30). The portal sends the notice with the `404` and at `GET /me/access-notices`.
import { Card, Pill, Section } from "@mini/kit";
import * as api from "../portal";
import { toPortalError } from "../host";
import { Note, useResource } from "../kitx";
import { noticeFromError, noticeMeta } from "../projectaccess";
import type { AccessNotice } from "../types";

export function NoticeCard({ n }: { n: AccessNotice }) {
  return (
    <Card style={{ display: "flex", flexDirection: "column", gap: "var(--sp-1)" }}>
      <div style={{ display: "flex", gap: "var(--sp-2)", alignItems: "center", flexWrap: "wrap" }}>
        <b style={{ fontSize: 13.5 }}>{n.scopeName}</b>
        <Pill kind="danger">Removed</Pill>
      </div>
      <div class="muted" style={{ fontSize: "var(--pt-notice-meta-size)" }}>{n.scopeKind === "project" ? "Project" : "Workspace"} · You lost access</div>
      <div style={{ fontSize: "var(--fs-body)" }}>{n.message}</div>
      <div class="muted" style={{ fontSize: "var(--pt-notice-meta-size)" }}>{noticeMeta(n)}</div>
    </Card>
  );
}

/** Projects and workspaces this person lost and cannot see now. Nothing is shown when there are none, or on a portal without them. */
export function AccessNotices() {
  const res = useResource(() => api.accessNotices().catch(() => [] as AccessNotice[]), [], false, ["members", "tree"]);
  const list = res.data ?? [];
  if (!list.length) return null;
  return (
    <Section title="Access you no longer have" sub="Ask the person who removed you if you still need it.">
      <ul class="portal-list gap" aria-label="Access you no longer have">
        {list.map((n) => <li key={n.id}><NoticeCard n={n} /></li>)}
      </ul>
    </Section>
  );
}

/** A project that was asked for but is not in the person's list: says who removed them, or that they cannot open it. */
export function ProjectUnavailable({ id }: { id: string }) {
  const res = useResource(async () => {
    try { await api.milestones(id); return null; } catch (e) { return { notice: noticeFromError(e), message: toPortalError(e).message }; }
  }, [id]);
  const r = res.data;
  if (!r) return null;
  return r.notice ? <NoticeCard n={r.notice} /> : <Note icon="lock">{r.message}</Note>;
}
