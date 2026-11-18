// Everyone in the organisation, as a list or as an org chart (who reports to whom), and a sheet per person.
import { useMemo, useState } from "preact/hooks";
import { Segmented, Select, Table, Who } from "@mini/kit";
import * as api from "../portal";
import { Async, EmptyState, Note, Page, SearchBox, StatusPill, useDebounced, useResource, useWidth, PageHead } from "../kitx";
import { buildChart } from "../orgchart";
import { ORG_ROLES, ROLE_LABEL } from "../perms";
import { useLive, useSession } from "../session";
import { bare, fmtDate, plural } from "../util";
import { OrgChart } from "./OrgChart";
import { PersonSheet } from "./PersonSheet";
import type { Member, Person } from "../types";

type View = "list" | "chart";

export function People() {
  const s = useSession();
  const org = bare(s.org.id);
  const guest = s.role === "guest";
  const [view, setView] = useState<View>(s.nav.params.view === "chart" && !guest ? "chart" : "list");
  const [q, setQ] = useState("");
  const [role, setRole] = useState("");
  const dq = useDebounced(q);
  const res = useResource(() => api.members(org, { q: dq, role }), [org, dq, role]);
  // The directory carries titles, managers and teams (`null` from a portal without it); a guest gets names only.
  const dir = useResource(() => (guest ? Promise.resolve(null) : api.people(org)), [org, guest]);
  useLive(["members", "tree"], () => Promise.all([res.reload(), dir.reload()]));
  const [openId, setOpenId] = useState<string | null>(null);
  const people = useMemo(() => dir.data ?? [], [dir.data]);
  const chart = useMemo(() => buildChart(people), [people]);
  const visible = (res.data ?? []).filter((m) => m.status !== "removed");
  const hasChart = !guest && dir.data !== null;
  const open = people.find((p) => p.userId === openId) ?? null;
  const reload = async () => { await Promise.all([dir.reload(), res.reload(), s.reloadPeople()]); };
  // In a narrow pane the list keeps the person (with their title) and the role, so nothing scrolls sideways.
  const [boxRef, width] = useWidth<HTMLDivElement>();
  const narrow = width > 0 && width < 600;
  const toPerson = (m: Member): Person => people.find((p) => p.userId === m.userId) ?? { userId: m.userId, name: m.name || m.email, email: m.email, role: String(m.role), title: m.title, managerUserId: m.managerUserId, teams: [] };

  return (
    <Page>
      <PageHead title="People" sub={res.data ? `${plural(visible.length, "person", "people")} in ${s.org.name}` : s.org.name}
        right={hasChart ? <Segmented<View> label="View" value={view} onChange={setView} items={[{ value: "list", label: "List" }, { value: "chart", label: "Org chart" }]} /> : undefined} />
      <div class="portal-toolbar" role="search">
        <SearchBox value={q} onInput={setQ} placeholder={view === "chart" ? "Search by name, title or team" : "Search by name or email"} />
        {view === "list" && <Select label="" width={160} value={role} options={[{ value: "", label: "All roles" }, ...ORG_ROLES.map((r) => ({ value: r, label: ROLE_LABEL[r] }))]} onChange={setRole} />}
      </div>
      {guest && <Note>Guests see who is in the organisation. Titles, teams and reporting lines are for members.</Note>}
      <div ref={boxRef} style={{ minWidth: 0 }}>
      {view === "chart" && hasChart ? (
        <Async res={dir} isEmpty={(d) => !d?.length} empty={<EmptyState icon="users" title="No people yet" sub="People appear here once they join." />}>
          {() => (
            <>
              {!q && people.length > 1 && !people.some((p) => p.managerUserId) && (
                <Note>Nobody reports to anyone yet. {s.isAdmin ? "Open a person to set their manager." : "An admin sets who reports to whom."}</Note>
              )}
              <OrgChart roots={chart} q={dq} meId={s.me.user.id} onOpen={(p) => setOpenId(p.userId)} />
            </>
          )}
        </Async>
      ) : (
        <Async res={res} isEmpty={() => visible.length === 0} empty={<EmptyState icon="users" title={q || role ? "Nobody matches" : "No people yet"} sub={q || role ? "Try a different search or role." : "People appear here once they join."} />}>
          {() => (
            <Table rows={visible} label="People" onRowClick={hasChart ? (m) => setOpenId(m.userId) : undefined} columns={[
              { key: "who", title: "Person", render: (m) => <Who name={m.name || m.email} sub={narrow ? m.title || m.email : m.email} /> },
              ...(hasChart && !narrow ? [{ key: "title", title: "Title", render: (m: Member) => m.title ? <span class="ell">{m.title}</span> : <span class="faint">—</span> },
                { key: "manager", title: "Reports to", width: 150, render: (m: Member) => m.managerUserId ? <span class="ell">{s.nameOf(m.managerUserId)}</span> : <span class="faint">—</span> }] : []),
              { key: "role", title: "Role", width: narrow ? 90 : 120, render: (m) => ROLE_LABEL[m.role as keyof typeof ROLE_LABEL] ?? m.role },
              ...(narrow ? [] : [
                { key: "status", title: "Status", width: 120, render: (m: Member) => <StatusPill status={m.status} /> },
                { key: "joined", title: "Joined", width: 120, render: (m: Member) => <span class="muted">{fmtDate(m.joinedAt)}</span> },
              ]),
            ]} />
          )}
        </Async>
      )}
      </div>
      {openId && (open ?? visible.some((m) => m.userId === openId)) && (
        <PersonSheet key={openId} person={open ?? toPerson(visible.find((m) => m.userId === openId)!)} people={people} onOpen={(p) => setOpenId(p.userId)} onClose={() => setOpenId(null)} onSaved={reload} />
      )}
    </Page>
  );
}
