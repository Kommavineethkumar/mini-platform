// Workspace and project membership editor (PA4 right side, Workspaces page).
import { useState } from "preact/hooks";
import { Button, IconButton, Select, Table, Who } from "@mini/kit";
import * as api from "../portal";
import { Async, EmptyState, confirmDialog, run, useBusy, useResource } from "../kitx";
import { PROJECT_ROLES, WS_ROLES } from "../perms";
import { useSession } from "../session";
import { ROLE_OPTIONS } from "./common";

export function MembershipEditor({ kind, id, editable }: { kind: api.MemberScopeKind; id: string; editable: boolean }) {
  const s = useSession();
  const res = useResource(() => api.scopeMembers(kind, id), [kind, id]);
  const roles = kind === "workspace" ? WS_ROLES : PROJECT_ROLES;
  const [addUser, setAddUser] = useState("");
  const [addRole, setAddRole] = useState<string>("member");
  const [busy, wrap] = useBusy();

  const save = (list: { userId: string; role: string }[], done: string) => wrap(() => run({ done }, () => api.putScopeMembers(kind, id, list), res.reload));

  return (
    <Async res={res} rows={3} isEmpty={(d) => !d.length && !editable} empty={<EmptyState icon="users" title="No members yet" sub="Nobody has been added here." />}>
      {(members) => {
        const available = s.people.filter((p) => p.status === "active" && !members.some((m) => m.userId === p.userId));
        const toList = (m = members) => m.map((x) => ({ userId: x.userId, role: x.role }));
        return (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {members.length > 0 && (
              <Table compact rows={members} columns={[
                { key: "who", title: "Person", render: (m) => <Who name={m.name} sub={m.email} /> },
                { key: "role", title: "Role", width: 150, render: (m) => editable
                  ? <Select label="" value={m.role} options={ROLE_OPTIONS(roles)} disabled={busy} onChange={(r) => save(toList().map((x) => (x.userId === m.userId ? { ...x, role: r } : x)), `${m.name} is now ${r}`)} />
                  : <span style={{ textTransform: "capitalize" }}>{m.role}</span> },
                ...(editable ? [{ key: "rm", title: "", width: 40, align: "right" as const, render: (m: typeof members[number]) => <IconButton icon="trash" label={`Remove ${m.name}`} disabled={busy} onClick={async () => {
                  if (!(await confirmDialog({ title: `Remove ${m.name}?`, body: `They lose access to this ${kind} straight away. They stay in the organisation.`, confirmLabel: "Remove" }))) return;
                  await save(toList().filter((x) => x.userId !== m.userId), `${m.name} removed`);
                }} /> }] : []),
              ]} />
            )}
            {members.length === 0 && <div class="muted" style={{ fontSize: 12.5 }}>No members yet.</div>}
            {editable && (
              <div style={{ display: "flex", gap: 8, alignItems: "flex-end", flexWrap: "wrap" }}>
                <Select label="Add a person" width={240} value={addUser} options={[{ value: "", label: available.length ? "Choose a person" : "Everyone is already here" }, ...available.map((p) => ({ value: p.userId, label: p.name || p.email }))]} onChange={setAddUser} disabled={!available.length} />
                <Select label="Role" width={130} value={addRole} options={ROLE_OPTIONS(roles)} onChange={setAddRole} />
                <Button kind="primary" disabled={!addUser || busy} onClick={async () => { const p = s.people.find((x) => x.userId === addUser); if (await save([...toList(), { userId: addUser, role: addRole }], `${p?.name ?? "Person"} added`)) setAddUser(""); }}>Add</Button>
              </div>
            )}
          </div>
        );
      }}
    </Async>
  );
}
