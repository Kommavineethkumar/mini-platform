// Everyone in the organisation, as a list, as an org chart (who reports to whom) or as the network of people and their
// bots (who hands work to whom), who is away in the coming weeks (TimeAway.tsx), and a sheet per person.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Segmented, Select, Table, Who } from "@mini/kit";
import * as api from "../portal";
import { toPortalError } from "../host";
import { useNarrow } from "../fitTable";
import { Async, EmptyState, Note, Page, SearchBox, StatusPill, copyText, toast, useDebounced, useResource, PageHead } from "../kitx";
import { fetchNetwork } from "../network";
import type { NetFilter, NetworkData, Selection } from "../network";
import { buildChart } from "../orgchart";
import { firstTags, foundWords, namesFirst } from "../profile";
import * as profileApi from "../profileApi";
import { ORG_ROLES, ROLE_LABEL } from "../perms";
import { useLive, useSession } from "../session";
import { statusLine } from "../statuses";
import { current, isNow, ofPerson } from "../timeAway";
import { useStatuses } from "../useStatuses";
import { useTimeAway } from "../useTimeAway";
import { isoDay } from "../projects";
import { bare, fmtDate, plural } from "../util";
import { AwayTag } from "./AwayNote";
import { EditProfile } from "./EditProfile";
import { NetworkCanvas, NetworkToolbar } from "./Network";
import { NetworkPanel } from "./NetworkPanel";
import { OrgChart } from "./OrgChart";
import { openBoard } from "./Projects";
import { PersonSheet } from "./PersonSheet";
import { TimeCell } from "./ProfileCard";
import { ProfileAsk } from "./ProfileAsk";
import { TimeAway } from "./TimeAway";
import type { Member, Person } from "../types";
import { Panel } from "../moves";

type View = "list" | "chart" | "network" | "away";

const VIEWS: { value: View; label: string }[] = [{ value: "list", label: "List" }, { value: "chart", label: "Org chart" }, { value: "network", label: "Network" }];
const AWAY_VIEW: { value: View; label: string } = { value: "away", label: "Time away" };

/** The view a link asks for; guests only get the list. */
export function initialView(param: string | undefined, guest: boolean): View {
  return !guest && (param === "chart" || param === "network" || param === "away") ? param : "list";
}

/**
 * One reload at a time: a trigger while a reload runs asks for exactly one more after it, however many arrive, so a
 * burst of live changes costs at most two fetches.
 */
export function coalesce(run: () => Promise<unknown>): () => Promise<void> {
  let running: Promise<void> | null = null;
  let again = false;
  const trigger = (): Promise<void> => {
    if (running) { again = true; return running; }
    running = (async () => {
      try {
        do { again = false; await run().catch(() => undefined); } while (again);
      } finally { running = null; }
    })();
    return running;
  };
  return trigger;
}

/** Every team someone is in, by name, for the Team filter. */
export function teamsOf(people: readonly Person[]): { value: string; label: string }[] {
  const teams = new Map<string, string>();
  for (const p of people) for (const t of p.teams ?? []) teams.set(t.workspaceId, t.name);
  return [...teams].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
}

/** The workspace whose board holds a task the network shows: the bot that worked it, or the bot a link handed it to. */
export function taskWorkspace(data: NetworkData, taskId: string): string | null {
  const bot = data.bots.find((b) => b.workspaceId && b.recent.some((t) => t.taskId === taskId))
    ?? data.bots.find((b) => b.workspaceId && data.links.some((l) => l.latest?.taskId === taskId && l.to === b.address));
  return bot?.workspaceId ?? null;
}

export function People() {
  const s = useSession();
  const org = bare(s.org.id);
  const guest = s.role === "guest";
  const [picked, setView] = useState<View>(initialView(s.nav.params.view, guest));
  // A link that names a view opens it on a page that is already there too.
  useEffect(() => { if (s.nav.params.view) setView(initialView(s.nav.params.view, guest)); }, [s.nav.params.view, s.nav.params.at]);
  // Who is away: an extra under the names, and a view of its own where the portal has it (null from one that does not).
  const time = useTimeAway(s), hasAway = !guest && !!time.data, view: View = picked === "away" && time.data === null ? "list" : picked;
  const awayNow = useMemo(() => { const by = new Map<string, ReturnType<typeof current>[number]>(); for (const a of current(time.data?.away ?? [], time.now).filter((x) => x.from <= isoDay(time.now))) if (!by.has(bare(a.userId))) by.set(bare(a.userId), a); return by; }, [time.data, Math.floor(time.now.getTime() / 60_000)]);
  const [q, setQ] = useState("");
  const [role, setRole] = useState("");
  const [team, setTeam] = useState("");
  const dq = useDebounced(q);
  // Both lists follow member and workspace changes live (the Portal announces them to whoever may read the list).
  const filterKey = JSON.stringify([s.account, org, dq, role]);
  const memberRead = useResource(async () => ({ filterKey, rows: await api.members(org, { q: dq, role, ...(dq && !guest && { within: "profile" as const }) }) }), [filterKey], false, ["members", "tree"]);
  const settling = q !== dq;
  const res = {
    ...memberRead,
    data: !settling && memberRead.data?.filterKey === filterKey ? memberRead.data.rows : undefined,
    error: settling ? null : memberRead.error,
    set: (rows: Member[]) => memberRead.set({ filterKey, rows }),
  };
  // The directory carries titles, managers and teams (`null` from a portal without it); a guest gets names only.
  const dir = useResource(() => (guest ? Promise.resolve(null) : api.people(org)), [org, guest], false, ["members", "tree"]);
  // Mini's search opens one person here (launcherOpen.ts). A guest sees names only, so there is no sheet to open for them.
  const asked = guest ? undefined : s.nav.params.person;
  const [openId, setOpenId] = useState<string | null>(asked ?? null);
  useEffect(() => { if (asked) setOpenId(asked); }, [asked, s.nav.params.at]);
  // What people say about themselves: an extra, so the list never waits for it and a portal without it shows the list as it was.
  const says = useResource(() => profileApi.profiles(s.account, org), [s.account, org], false, ["members"]);
  const [editing, setEditing] = useState(false);
  const profiles = says.data;
  const me = s.me.user.id;
  const people = useMemo(() => dir.data ?? [], [dir.data]);
  const chart = useMemo(() => buildChart(people), [people]);
  // The directory says who is in which team, so picking one asks the portal nothing.
  const teams = useMemo(() => teamsOf(people), [people]);
  const inTeam = useMemo(() => new Set(people.filter((p) => p.teams?.some((t) => t.workspaceId === team)).map((p) => p.userId)), [people, team]);
  // Somebody whose name was typed comes before those a title or a skill brought up.
  const visible = namesFirst((res.data ?? []).filter((m) => m.status !== "removed" && (!team || inTeam.has(m.userId))), dq);
  // No matches from an earlier read do not settle a pending or failed check.
  const visibleList = !visible.length && (res.loading || res.error) ? { ...res, data: undefined } : res;
  const hasChart = !guest && dir.data !== null;
  const listCount = (view === "list" || !hasChart) && res.data && !res.loading && !res.error
    ? plural(visible.length, dq || role || team ? "matching person shown" : "person shown", dq || role || team ? "matching people shown" : "people shown")
    : undefined;
  const emails = listCount ? visible.map((m) => m.email).filter(Boolean) : [];
  const copyAddresses = async () => {
    const ok = await copyText(emails.join(", "));
    toast(ok ? `Copied ${plural(emails.length, "email address", "email addresses")}` : "Could not copy. Select the addresses and copy them by hand.", ok ? "ok" : "error");
  };
  const open = people.find((p) => p.userId === openId) ?? null;
  // Someone who left since the search: say so once, instead of a list that seems to ignore the press.
  const gone = !!asked && openId === asked && !open && dir.data !== undefined && !!res.data && !dir.loading && !res.loading && !res.data.some((m) => m.userId === asked);
  useEffect(() => { if (gone) { setOpenId(null); toast("That person is not in the organisation any more.", "error"); } }, [gone]);
  const reload = async () => { await Promise.all([dir.reload(), res.reload(), says.reload(), s.reloadPeople(), view === "network" ? netReload() : undefined]); };
  // What each says of themselves, under their name: an extra that the list never waits for.
  const { said, now } = useStatuses(s, visible.map((m) => m.userId), view === "list" || !hasChart);
  // In a narrow pane the list keeps the person (with their title) and the role, so nothing scrolls sideways.
  const [boxRef, narrow] = useNarrow();
  const shownProfiles = guest ? [] : visible.flatMap((m) => profiles?.get(m.userId) ?? []);
  const skills = shownProfiles.some((p) => p.help.length), times = shownProfiles.some((p) => p.zone || (p.notedZone && p.userId !== me)), rich = skills || times;
  const compactIdentity = (m: Member) => JSON.stringify([m.name?.trim(), m.title?.trim(), m.role]);
  const compactAddresses = new Map<string, Set<string>>();
  if (narrow && !guest && !res.loading && !res.error) {
    // Only a current loaded collision needs the same address already shown on a wide list.
    for (const person of visible) {
      if (!person.name?.trim() || !person.title?.trim() || !person.email?.trim()) continue;
      const key = compactIdentity(person);
      const addresses = compactAddresses.get(key);
      if (addresses) addresses.add(person.email);
      else compactAddresses.set(key, new Set([person.email]));
    }
  }
  // The network loads only while it is open, and follows task and membership changes one reload at a time.
  const net = useResource(() => fetchNetwork(org), [org], view !== "network" || guest);
  const netEmpty = (data: NetworkData | null | undefined) => !data || (data.people.length === 0 && data.bots.length === 0);
  // A cached empty or unsupported response is not a verdict about a pending or failed check.
  const visibleNet = (net.loading || net.error) && netEmpty(net.data) ? { ...net, data: undefined } : net;
  const netReload = useRef(coalesce(() => net.reload())).current;
  useLive(["tasks", "members"], () => (view === "network" ? netReload() : undefined));
  const [selected, setSelected] = useState<Selection>(null);
  const [filter, setFilter] = useState<NetFilter>("all");
  const [netQ, setNetQ] = useState("");
  const personName = (id: string | null) => (id ? net.data?.people.find((p) => p.userId === id)?.name ?? s.nameOf(id) : "nobody");
  const reassign = async (userId: string, managerUserId: string | null) => {
    try {
      await api.patchMember(org, userId, { managerUserId });
    } catch (e) {
      // The portal's own words, a reporting loop included; rethrown so the canvas puts the person back.
      toast(toPortalError(e).message, "error");
      throw e;
    }
    toast(managerUserId ? `${personName(userId)} now reports to ${personName(managerUserId)}.` : `${personName(userId)} now reports to nobody.`);
    await Promise.all([netReload(), dir.reload(), s.reloadPeople()]);
  };
  const openTask = (taskId: string) => {
    const ws = net.data ? taskWorkspace(net.data, taskId) : null;
    if (ws) openBoard(s, { workspaceId: ws, task: taskId });
    else s.go("projects");
  };
  const toPerson = (m: Member): Person => people.find((p) => p.userId === m.userId) ?? { userId: m.userId, name: m.name || m.email, email: m.email, role: String(m.role), title: m.title, managerUserId: m.managerUserId, teams: [] };

  // The network body: toolbar over a row of canvas and, when something is picked, its panel.
  const networkView = (data: NetworkData) => (
    <>
      <NetworkToolbar data={data} filter={filter} onFilter={setFilter} query={netQ} onQuery={setNetQ} />
      <div style={{ display: "flex", minWidth: 0, height: "max(480px, calc(100dvh - 230px))", border: "1px solid var(--hair)", borderRadius: "var(--r-xl)", overflow: "hidden" }}>
        <div style={{ flex: 1, minWidth: 0, display: "flex" }}>
          <NetworkCanvas data={data} selected={selected} onSelect={setSelected} onReassign={reassign} onOpenTask={openTask} filter={filter} query={netQ} />
        </div>
        {selected && (
          <NetworkPanel data={data} selected={selected} onSelect={setSelected} onClose={() => setSelected(null)}
            onChangeManager={(userId) => setOpenId(userId)} onOpenTask={openTask}
            onAssign={({ workspaceId, userId }) => {
              const ws = workspaceId ?? data.people.find((p) => p.userId === userId)?.teams[0]?.id;
              if (ws) openBoard(s, { workspaceId: ws }); else s.go("projects");
            }}
            onBotSettings={() => s.go("teambots")} />
        )}
      </div>
    </>
  );

  return (
    <Page>
      <PageHead title="People" sub={view === "away" ? s.org.name : listCount ? `${s.org.name} · ${listCount}` : s.org.name}
        right={hasChart ? <Segmented<View> label="View" value={view} onChange={setView} items={hasAway || view === "away" ? [...VIEWS, AWAY_VIEW] : VIEWS} /> : undefined}
        more={(narrow && profiles) || (view !== "away" && emails.length > 1) ? [...(narrow && profiles ? [{ label: "Your profile", icon: "edit", onClick: () => setEditing(true) }] : []), ...((view !== "away" && emails.length > 1) ? [{ label: `Copy ${plural(emails.length, "email address", "email addresses")}`, icon: "copy", onClick: () => void copyAddresses() }] : [])] : undefined} />
      <Panel shows={view}>
      {view === "away" && !guest ? (
        <TimeAway res={time} now={time.now} people={people} teams={teams} onPerson={(id) => setOpenId(people.find((p) => bare(p.userId) === id)?.userId ?? id)} asked={s.nav.params.add ? s.nav.params.at ?? "1" : undefined} />
      ) : view === "network" && hasChart ? (
        <Async res={visibleNet} rows={6} isEmpty={netEmpty}
          empty={net.data === null
            ? <EmptyState icon="users" title="Network isn't available" sub="This portal doesn't have the network yet. Use the list or the org chart." />
            : <EmptyState icon="users" title="Nobody here yet" sub="People and their bots appear here once they join." />}>
          {(d) => d && networkView(d)}
        </Async>
      ) : (<>
      <div class="portal-toolbar pt-people-bar" role="search">
        <SearchBox value={q} onInput={setQ} placeholder={view === "chart" ? "Search by name, title or team" : guest ? "Search by name" : "Search by name, title or skill"} page />
        {view === "list" && <Select ariaLabel="Role" width={160} value={role} options={[{ value: "", label: "All roles" }, ...ORG_ROLES.map((r) => ({ value: r, label: ROLE_LABEL[r] }))]} onChange={setRole} />}
        {view === "list" && teams.length > 1 && <Select ariaLabel="Team" width={160} value={team} options={[{ value: "", label: "All teams" }, ...teams]} onChange={setTeam} />}
        {profiles && !narrow && <><span style={{ flex: 1 }} /><Button icon="edit" onClick={() => setEditing(true)}>Your profile</Button></>}
      </div>
      {guest && <Note>Guests see who is in the organisation. Titles, teams and reporting lines are for members.</Note>}
      <div ref={boxRef} style={{ minWidth: 0 }}>
      {view === "chart" && hasChart ? (
        <Async res={dir} isEmpty={(d) => !d?.length} empty={<EmptyState icon="users" title="No people yet" sub="People appear here once they join." />}>
          {() => (
            <>
              {!q && people.length > 1 && !people.some((p) => p.managerUserId) && (
                <div style={{ marginBottom: "var(--sp-25)" }}><Note>Nobody reports to anyone yet. {s.isAdmin ? "Open a person to set their manager." : "An admin sets who reports to whom."}</Note></div>
              )}
              <OrgChart roots={chart} q={q} meId={s.me.user.id} onOpen={(p) => setOpenId(p.userId)} />
            </>
          )}
        </Async>
      ) : (
        <Async res={visibleList} isEmpty={() => visible.length === 0} empty={<EmptyState icon="users" title={q || role || team ? "Nobody matches" : "No people yet"} sub={q || role || team ? "Try a different name, skill, role or team." : "People appear here once they join."}
          action={q || role || team ? <Button onClick={() => { setQ(""); setRole(""); setTeam(""); }}>Show everyone</Button> : undefined} />}>
          {() => (
            <>
            {!guest && !q && !role && !team && profiles && !profiles.get(me)?.updatedAt && !says.loading && <ProfileAsk account={s.account} org={org} onOpen={() => setEditing(true)} />}
            <Table rows={visible} label="People" onRowClick={hasChart ? (m) => setOpenId(m.userId) : undefined} columns={[
              { key: "who", title: "Person", render: (m) => {
                const addresses = compactAddresses.get(compactIdentity(m));
                const sub = addresses?.has(m.email) && addresses.size > 1
                  ? <>{m.title}<span style={{ display: "block", whiteSpace: "normal", overflowWrap: "anywhere" }}>{m.email}</span></>
                  : narrow ? <span style={{ display: "block", whiteSpace: "normal", overflowWrap: "anywhere" }}>{m.title || m.email}</span> : m.email;
                // Found by what they can help with or speak: said here where no column shows it.
                const why = m.found && (narrow || m.found.kind === "language") ? <span class="pt-prof-why">{foundWords(m.found)}</span> : null;
                const status = said.get(bare(m.userId)), off = awayNow.get(bare(m.userId)), tag = off && <AwayTag away={off} now={time.now} />;
                return <Who name={m.name || m.email} sub={status ? <>{sub}{tag}<span class="ell" title={statusLine(status, now)} style={{ display: "block", maxWidth: "32ch" }}>{statusLine(status, now)}</span>{why}</> : tag || why ? <>{sub}{tag}{why}</> : sub} />;
              } },
              // A column that nobody has a word in is a row of dashes: it comes with the first title, and the first manager.
              ...(hasChart && !narrow && people.some((p) => p.title) ? [{ key: "title", title: "Title", render: (m: Member) => m.title ? <span class="ell pt-cell" title={m.title}>{m.title}</span> : <span class="faint">—</span> }] : []),
              ...(hasChart && !narrow && !skills && people.some((p) => p.managerUserId) ? [{ key: "manager", title: "Reports to", width: 150, render: (m: Member) => m.managerUserId ? <span class="ell pt-cell" title={s.nameOf(m.managerUserId)}>{s.nameOf(m.managerUserId)}</span> : <span class="faint">—</span> }] : []),
              ...(skills && !narrow ? [{ key: "help", title: "Can help with", render: (m: Member) => {
                const { show, more } = firstTags(profiles?.get(m.userId)?.help ?? [], m.found, 2);
                return show.length ? <span class="pt-prof-few">{show.map((t) => <span key={t} class="pt-prof-tag" data-found={m.found?.text === t || undefined}>{t}</span>)}{more > 0 && <span class="muted" title={profiles?.get(m.userId)?.help.join(", ")}>+{more}</span>}</span> : <span class="faint">—</span>;
              } }] : []),
              ...(times ? [{ key: "time", title: "Local time", width: narrow ? 110 : 125, render: (m: Member) => <TimeCell profile={profiles?.get(m.userId)} now={now} self={m.userId === me} away={ofPerson(time.data?.away, m.userId).some((a) => isNow(a, time.now))} days={time.data?.away} /> }] : []),
              { key: "role", title: "Role", width: narrow ? 90 : 120, render: (m) => ROLE_LABEL[m.role as keyof typeof ROLE_LABEL] ?? m.role },
              // With what people say about themselves in the list, the plain facts give way: who they report to and when they joined are in their sheet.
              ...(narrow || (rich && visible.every((m) => m.status === "active")) ? [] : [{ key: "status", title: "Status", width: 120, render: (m: Member) => <StatusPill status={m.status} /> }]),
              ...(narrow || rich ? [] : [{ key: "joined", title: "Joined", width: 120, render: (m: Member) => <span class="muted">{fmtDate(m.joinedAt)}</span> }]),
            ]} />
            </>
          )}
        </Async>
      )}
      </div>
      </>)}
      </Panel>
      {openId && (open ?? visible.some((m) => m.userId === openId)) && (
        <PersonSheet key={openId} person={open ?? toPerson(visible.find((m) => m.userId === openId)!)} people={people} brief={profiles?.get(openId)} joinedAt={visible.find((m) => m.userId === openId)?.joinedAt} onOpen={(p) => setOpenId(p.userId)} onClose={() => setOpenId(null)} onSaved={reload} />
      )}
      {editing && <EditProfile title={dir.data ? people.find((p) => p.userId === me)?.title ?? "" : undefined} others={profiles} onClose={() => setEditing(false)} onSaved={async () => { await Promise.all([says.reload(), res.reload(), dir.reload()]); }} />}
    </Page>
  );
}
