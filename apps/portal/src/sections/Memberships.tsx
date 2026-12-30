// Workspace and project staffing (PA4 right side, Workspaces page, project sheet): add one person with a role, or several in one go
// (AddPeople.tsx), change a role, remove one person. Each is its own request (`POST`/`DELETE …/members`); a portal without them gets
// the old replace-all `PUT` with the list as it stands.
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, IconButton, LinkButton, Pill, Select, Table } from "@mini/kit";
import * as api from "../portal";
import { Async, Avatar, EmptyState, confirmDialog, run, useBusy, useResource, useWidth } from "../kitx";
import { PROJECT_ROLES, WS_ROLES, can } from "../perms";
import { useSession } from "../session";
import { accessChangedFirst } from "../util";
import { AddPeople } from "./AddPeople";
import { ROLE_OPTIONS } from "./common";
import type { ScopeMember } from "../types";
import "./admin.css";
import { Rows } from "../moves";

export function MembershipEditor({ kind, id, editable, workspace, leadUserId, onChanged }: { kind: api.MemberScopeKind; id: string; editable: boolean;
  /** Of a project: the workspace it is in, whose people can open the project without being in this list. */ workspace?: { id: string; name: string }; leadUserId?: string | null; onChanged?: () => unknown }) {
  const s = useSession();
  const account = api.getAccount();
  const removal = useMemo(() => new AbortController(), [account, kind, id, editable]);
  useLayoutEffect(() => () => removal.abort(), [removal]);
  const canRemove = () => editable && !removal.signal.aborted && api.getAccount() === account;
  const res = useResource(() => api.scopeMembers(kind, id), [kind, id]);
  // Asked only to say what a removal takes away. Somebody who is not in the workspace may not read its people.
  const around = useResource(() => api.scopeMembers("workspace", workspace?.id ?? ""), [workspace?.id], !workspace || !editable);
  const roles = kind === "workspace" ? WS_ROLES : PROJECT_ROLES;
  const [addUser, setAddUser] = useState("");
  const [addRole, setAddRole] = useState<string>("member");
  const [several, setSeveral] = useState(false);
  const [busy, wrap] = useBusy();
  const [box, width] = useWidth<HTMLDivElement>();
  const narrow = width > 0 && width < 420;
  const selection = useRef({ user: addUser, role: addRole });
  const adding = useRef(false);
  const changingRole = useRef(false);
  const chooseUser = (user: string) => { if (!adding.current) { selection.current.user = user; setAddUser(user); } };
  const chooseRole = (role: string) => { if (!adding.current) { selection.current.role = role; setAddRole(role); } };

  return (
    <Async res={res} rows={3} isEmpty={(d) => !d.length && !editable} empty={<EmptyState icon="users" title="No members yet" sub="Nobody has been added here." />}>
      {(members) => {
        const available = s.people.filter((p) => p.status === "active" && !members.some((m) => m.userId === p.userId));
        const list = (m: ScopeMember[] = members) => m.map((x) => ({ userId: x.userId, role: x.role }));
        const change = (done: string, name: string, one: () => Promise<ScopeMember[] | null>, all: () => { userId: string; role: string }[]) =>
          wrap(async () => {
            const ok = await run({ done, fail: (e) => accessChangedFirst(e, name) }, async () => (await one()) ?? api.putScopeMembers(kind, id, all()), async () => { await res.reload(); await onChanged?.(); });
            // The list may be older than what refused it.
            if (!ok) await res.reload();
            return ok;
          });
        const setRole = async (m: ScopeMember, role: string) => {
          if (changingRole.current || adding.current || !canRemove() || m.role === role) return;
          changingRole.current = true;
          try {
            await change(`${m.name} is now ${role}`, m.name, () => api.addScopeMember(kind, id, m.userId, role, m.role),
              () => list().map((x) => (x.userId === m.userId ? { ...x, role } : x)));
          } finally { changingRole.current = false; }
        };
        const remove = async (m: ScopeMember) => {
          if (!canRemove()) return;
          const lead = m.userId === leadUserId ? ` They stop being its lead.` : "";
          const loses = workspace && stillOpens(m, workspace.name, around.data, s.people.find((p) => p.userId === m.userId)?.role) || `They lose access to this ${kind} straight away.`;
          if (!(await confirmDialog({ title: `Remove ${m.name}?`, body: `${loses}${lead} They stay in the organisation.`, confirmLabel: "Remove", signal: removal.signal })) || !canRemove()) return;
          await wrap(() => run({ done: `${m.name} removed`, signal: removal.signal, fail: (e) => { void res.reload(); return accessChangedFirst(e, m.name); } }, async () => {
            const removed = await api.removeScopeMember(kind, id, m.userId, m.role);
            if (!canRemove()) {
              removal.abort();
              return;
            }
            if (removed === null) await api.putScopeMembers(kind, id, list().filter(x => x.userId !== m.userId));
          }, async () => { if (canRemove()) { await res.reload(); await onChanged?.(); } }));
        };
        const add = async () => {
          if (adding.current || changingRole.current || busy || !editable) return;
          const { user, role } = selection.current;
          const p = available.find((x) => x.userId === user);
          if (!p) return;
          adding.current = true;
          try {
            if (await change(`${p.name || p.email || "Person"} added`, p.name || p.email || "Person", () => api.addScopeMember(kind, id, user, role, null), () => [...list(), { userId: user, role }])) {
              selection.current.user = "";
              setAddUser("");
            }
          } finally { adding.current = false; }
        };
        // Another workspace takes part in the project and chose them: that side changes or removes them.
        const roleOf = (m: ScopeMember) => editable && !m.fromWorkspace
          ? <Select label="" ariaLabel={`${m.name}'s role`} width={150} value={m.role} options={ROLE_OPTIONS(roles)} disabled={busy} onChange={(r) => void setRole(m, r)} />
          : <span style={{ textTransform: "capitalize" }}>{m.role}</span>;
        const removeButton = (m: ScopeMember) => !m.fromWorkspace && <IconButton icon="trash" label={`Remove ${m.name}`} disabled={busy} onClick={() => void remove(m)} />;
        return (
          <Rows as="div" rows="tbody > tr, :scope > .portal-addseat" keys={[...members.map((m) => m.userId), "add"]} style={{ display: "flex", flexDirection: "column", gap: "var(--sp-25)" }}>
            {members.length > 0 && (
              <div ref={box} class="pt-lead-col"><Table compact rows={members} label={`${kind === "workspace" ? "Workspace" : "Project"} members`} columns={narrow ? [
                { key: "who", title: "Person", render: (m) => (
                  <div class="pt-stack">
                    <Person m={m} lead={m.userId === leadUserId} />
                    <div class="pt-stack-row">{roleOf(m)}{editable && <span class="pt-headacts">{removeButton(m)}</span>}</div>
                  </div>) },
              ] : [
                { key: "who", title: "Person", render: (m) => <Person m={m} lead={m.userId === leadUserId} /> },
                { key: "role", title: "Role", width: 150, render: roleOf },
                ...(editable ? [{ key: "rm", title: <span class="sr-only">Remove</span>, width: 40, align: "right" as const, render: removeButton }] : []),
              ]} /></div>
            )}
            {members.length === 0 && <div class="muted" style={{ fontSize: "var(--pt-fs-sm)" }}>{editable && available.length > 0 ? "No members yet. Choose the first person below." : "No members yet."}</div>}
            {workspace && <div class="hint">Everyone in {workspace.name} can open this project.{editable && available.length > 0 && ` Add a person to give them a role here, or to let in somebody from outside ${workspace.name}.`}</div>}
            {editable && !available.length && <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>Everyone in the organisation is already here.{kind === "workspace" && can(s.role, "members.manage") && <>{" "}<LinkButton size="inline" onClick={() => s.go("members", { invite: "1", inviteTo: id, at: String(Date.now()) })}>Invite someone new</LinkButton></>}</div>}
            {editable && available.length > 0 && (
              <div class="adm-add portal-addseat">
                <Select label="Add a person" value={addUser} options={[{ value: "", label: "Choose a person" }, ...available.map((p) => ({ value: p.userId, label: p.title ? `${p.name || p.email}, ${p.title}` : p.name || p.email }))]} onChange={chooseUser} disabled={busy} />
                <Select label="Role" width={130} value={addRole} options={ROLE_OPTIONS(roles)} onChange={chooseRole} disabled={busy} />
                <Button kind="primary" disabled={!addUser || busy} title={addUser ? undefined : "Choose a person first"} onClick={() => void add()}>Add</Button>
                {available.length > 1 && <Button disabled={busy} onClick={() => setSeveral(true)}>Add several…</Button>}
              </div>
            )}
            {several && editable && <AddPeople kind={kind} id={id} free={available} onClose={() => setSeveral(false)} onChanged={async () => { await res.reload(); await onChanged?.(); }} />}
          </Rows>
        );
      }}
    </Async>
  );
}

/** What removing somebody from a project does not take away: its workspace's people and the organisation's admins still open it.
    `undefined` when they do lose it. `around` is the workspace's people, or `undefined` when they could not be read. */
export function stillOpens(m: Pick<ScopeMember, "userId" | "name" | "role">, place: string, around: readonly Pick<ScopeMember, "userId" | "role">[] | undefined, orgRole?: string): string | undefined {
  const there = around?.find((x) => x.userId === m.userId);
  // A viewer here only reads, though the workspace lets its members change things: without that role, they can again.
  const more = m.role === "viewer" && there?.role === "member" && !["owner", "admin", "guest"].includes(orgRole ?? "") ? ", and change it again" : "";
  if (there) return `${m.name} is also in ${place}, so they can still open this project${more}.`;
  if (orgRole === "owner" || orgRole === "admin") return `${m.name} is an admin of the organisation, so they can still open this project.`;
  return around ? undefined : `They lose their role in this project straight away. Somebody who is also in ${place} can still open it.`;
}

/** Name and email, with the lead marked on the name line: it is shorter than the email, so the role column keeps its width. */
function Person({ m, lead }: { m: ScopeMember; lead: boolean }) {
  return (
    <span class="pt-who">
      <Avatar name={m.name} size={24} />
      <span class="pt-who-words">
        <span style={{ display: "flex", alignItems: "center", gap: "var(--sp-15)" }}><span class="pt-who-name" title={m.name}>{m.name}</span>{lead && <Pill kind="progress">Lead</Pill>}</span>
        <span class="muted pt-who-sub" title={m.email}>{m.fromWorkspace ? `From ${m.fromWorkspace}` : m.email}</span>
      </span>
    </span>
  );
}
