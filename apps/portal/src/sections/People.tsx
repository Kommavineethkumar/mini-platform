import { useState } from "preact/hooks";
import { Select, Table, Who } from "@mini/kit";
import * as api from "../portal";
import { Async, EmptyState, Page, SearchBox, StatusPill, useDebounced, useResource, PageHead } from "../kitx";
import { ORG_ROLES, ROLE_LABEL } from "../perms";
import { useSession } from "../session";
import { bare, fmtDate, plural } from "../util";

export function People() {
  const s = useSession();
  const [q, setQ] = useState("");
  const [role, setRole] = useState("");
  const dq = useDebounced(q);
  const res = useResource(() => api.members(bare(s.org.id), { q: dq, role }), [s.org.id, dq, role]);
  const visible = (res.data ?? []).filter((m) => m.status !== "removed");
  return (
    <Page>
      <PageHead title="People" sub={res.data ? `${plural(visible.length, "person", "people")} in ${s.org.name}` : s.org.name} />
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <SearchBox value={q} onInput={setQ} placeholder="Search by name or email" />
        <Select label="" width={160} value={role} options={[{ value: "", label: "All roles" }, ...ORG_ROLES.map((r) => ({ value: r, label: ROLE_LABEL[r] }))]} onChange={setRole} />
      </div>
      <Async res={res} isEmpty={() => visible.length === 0} empty={<EmptyState icon="users" title={q || role ? "Nobody matches" : "No people yet"} sub={q || role ? "Try a different search or role." : "People appear here once they join."} />}>
        {() => (
          <Table rows={visible} columns={[
            { key: "who", title: "Person", render: (m) => <Who name={m.name || m.email} sub={m.email} /> },
            { key: "role", title: "Role", width: 130, render: (m) => ROLE_LABEL[m.role as keyof typeof ROLE_LABEL] ?? m.role },
            { key: "status", title: "Status", width: 130, render: (m) => <StatusPill status={m.status} /> },
            { key: "joined", title: "Joined", width: 130, render: (m) => <span class="muted">{fmtDate(m.joinedAt)}</span> },
          ]} />
        )}
      </Async>
    </Page>
  );
}
