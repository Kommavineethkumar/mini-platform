import { Banner, Chip, LinkButton, ListRow, Section } from "@mini/kit";
import type { ChipTone } from "@mini/kit";
import * as api from "../portal";
import { Async, EmptyState, Page, PageHead, useResource } from "../kitx";
import { useSession } from "../session";
import { bare, plural } from "../util";
import type { Workspace } from "../types";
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
  return <MemberWorkspaces />;
}

function MemberWorkspaces() {
  const s = useSession();
  const org = bare(s.org.id);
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
  return (
    <Page>
      <PageHead title="Workspaces" sub="Where your organisation works together." />
      <Async res={res} isEmpty={(d) => d.length === 0}
        empty={<EmptyState icon="layers" title="No workspaces yet" sub="You are not in a workspace yet. An admin can add you to one." />}>
        {(items) => {
          const { mine, available } = splitWorkspaces(items);
          return (
            <>
              <Section title="Mine">
                {mine.length ? rows(mine) : <Banner tone="info">You are not a member of any workspace yet. Ask a workspace admin to add you.</Banner>}
              </Section>
              {available.length > 0 && <Section title="Available">{rows(available)}</Section>}
            </>
          );
        }}
      </Async>
    </Page>
  );
}
