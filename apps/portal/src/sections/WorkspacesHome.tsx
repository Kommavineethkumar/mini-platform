import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Banner, Chip, LinkButton, ListRow, Section } from "@mini/kit";
import type { ChipTone } from "@mini/kit";
import * as api from "../portal";
import { PortalError, toPortalError } from "../host";
import { Async, EmptyState, Page, PageHead, toast, useResource } from "../kitx";
import { useSession } from "../session";
import { bare, plural } from "../util";
import type { Workspace } from "../types";
import { approverWords, requestWorkspaceAccess, sentWords, workspaceAccess, type AccessOption } from "../workspaceAccess";
import { Workspaces } from "./Workspaces";

/** One workspace as the member's list shows it. Counts are `undefined` when the server would not say. */
export interface WorkspaceRow { ws: Workspace; people?: number; projects?: number }

const ROLE_LABEL: Record<string, string> = { admin: "Admin", member: "Member", viewer: "Viewer" };
export const roleLabel = (role: string) => ROLE_LABEL[role] ?? role;
const roleTone = (role: string): ChipTone => (role === "admin" || role === "member" ? "ok" : "neutral");

/** "22 people · 3 projects", leaving out whatever is unknown. */
export function workspaceSub(r: WorkspaceRow): string {
  return [r.people === undefined ? "" : plural(r.people, "person", "people"), r.projects === undefined ? "" : plural(r.projects, "project")]
    .filter(Boolean).join(" · ");
}

/** Mine: workspaces the member belongs to. Available: ones the server lists without a role for this member. */
export function splitWorkspaces(rows: WorkspaceRow[]): { mine: WorkspaceRow[]; available: WorkspaceRow[] } {
  return { mine: rows.filter((r) => !!r.ws.role), available: rows.filter((r) => !r.ws.role) };
}

/**
 * The Workspaces page. Organisation admins keep the working view (list, detail and shortcuts); everyone else
 * gets the member list, and opening one shows the same detail, read-only unless their role allows more.
 */
export function WorkspacesHome() {
  const s = useSession();
  if (s.isAdmin || s.nav.params.workspace) {
    return (
      <Workspaces manage={false}
        back={s.isAdmin ? undefined : <LinkButton onClick={() => s.go("workspaces", {})}>All your workspaces</LinkButton>} />
    );
  }
  return <MemberWorkspaces key={JSON.stringify([s.account, s.org.id])} />;
}

function MemberWorkspaces() {
  const s = useSession();
  const org = bare(s.org.id);
  const active = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  // Workspaces this member is not in are invisible to the server's list; the access endpoint names the ones they may ask for.
  const asks = useResource<AccessOption[]>(async () => {
    try { return (await workspaceAccess(s.account, org)).available; }
    catch (e) {
      if (e instanceof PortalError && e.status === 404) return []; // Older Portals lack this route.
      throw e;
    }
  }, [s.account, org]);
  const [sent, setSent] = useState<Record<string, string[]>>({});
  const pending = useRef(new Set<string>());
  const [requesting, setRequesting] = useState<string[]>([]);
  const request = async (o: AccessOption) => {
    if (!active.current || pending.current.has(o.workspaceId)) return;
    pending.current.add(o.workspaceId);
    setRequesting([...pending.current]);
    try {
      const r = await requestWorkspaceAccess(s.account, o.workspaceId);
      if (!active.current) return;
      const approvers = r.approvers.length ? r.approvers : o.approvers;
      setSent((m) => ({ ...m, [o.workspaceId]: approvers }));
      toast(sentWords(approvers), "ok");
      asks.reload();
    } catch (error) {
      if (active.current) toast(toPortalError(error).message, "error");
    } finally {
      pending.current.delete(o.workspaceId);
      if (active.current) setRequesting([...pending.current]);
    }
  };
  const res = useResource<WorkspaceRow[]>(async () => {
    const list = await api.workspaces(org);
    return Promise.all(list.map(async (ws) => {
      const id = bare(ws.id);
      const [people, projects] = await Promise.all([
        api.scopeMembers("workspace", id).then((m) => m.length, () => undefined),
        api.projects(id).then((p) => p.length, () => undefined),
      ]);
      return { ws, people, projects };
    }));
  }, [org]);
  const open = (ws: Workspace) => s.go("workspaces", { workspace: bare(ws.id) });
  const rows = (items: WorkspaceRow[]) => (
    <ul class="portal-list gap" role="list">
      {items.map((r) => (
        <li key={r.ws.id}>
          <ListRow icon="layers" title={r.ws.name} sub={r.ws.role ? workspaceSub(r) : [workspaceSub(r), "Ask a workspace admin to add you"].filter(Boolean).join(" · ")}
            trail={<Chip tone={r.ws.role ? roleTone(r.ws.role) : "neutral"}>{r.ws.role ? roleLabel(r.ws.role) : "Needs access"}</Chip>}
            actions={r.ws.role ? <LinkButton label={`Open ${r.ws.name}`} onClick={() => open(r.ws)}>Open</LinkButton> : undefined}
            onClick={r.ws.role ? () => open(r.ws) : undefined} />
        </li>
      ))}
    </ul>
  );
  const asked = (o: AccessOption) => o.requested || o.workspaceId in sent;
  const askRows = (items: AccessOption[]) => (
    <ul class="portal-list gap" role="list">
      {items.map((o) => (
        <li key={o.workspaceId}>
          <ListRow icon="layers" title={o.name} sub={approverWords(sent[o.workspaceId] ?? o.approvers)}
            trail={<Chip tone={asked(o) ? "ok" : "neutral"}>{asked(o) ? "Requested" : "Needs access"}</Chip>}
            actions={asked(o) ? undefined : <LinkButton label={`Request access to ${o.name}`} disabled={requesting.includes(o.workspaceId)} busy={requesting.includes(o.workspaceId)} onClick={() => void request(o)}>Request access</LinkButton>} />
        </li>
      ))}
    </ul>
  );
  const askable = (asks.loading || asks.error ? [] : asks.data ?? []).filter((o) => !res.data?.some((r) => bare(r.ws.id) === bare(o.workspaceId)));
  return (
    <Page>
      <PageHead title="Workspaces" sub="Where your organisation works together." />
      {asks.loading && <div role="status">Checking workspace access…</div>}
      {asks.error && <Banner tone="warn">Could not check which workspaces you can request access to. <LinkButton onClick={asks.reload}>Retry workspace access</LinkButton></Banner>}
      <Async res={res} isEmpty={(d) => d.length === 0 && askable.length === 0 && !asks.loading && !asks.error}
        empty={<EmptyState icon="layers" title="No workspaces yet" sub="You are not in a workspace yet. An admin can add you to one." />}>
        {(items) => {
          const { mine, available } = splitWorkspaces(items);
          return (
            <>
              <Section title="Mine">
                {mine.length ? rows(mine) : <Banner tone="info">You are not a member of any workspace yet. Ask a workspace admin to add you.</Banner>}
              </Section>
              {(available.length > 0 || askable.length > 0) && <Section title="Available">{rows(available)}{askRows(askable)}</Section>}
            </>
          );
        }}
      </Async>
    </Page>
  );
}
