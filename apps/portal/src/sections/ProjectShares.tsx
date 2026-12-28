// A project two workspaces take part in (../projectShares.ts). On the project's own page: who takes part, and offering it. On Home and
// on Projects: what another workspace offers this person, and what takes part with their workspace. Nothing shows when there is nothing.
import { useEffect, useMemo, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, ErrorNote, Field, ListRow, Pill, Section, Select, TextArea, ago } from "@mini/kit";
import { toPortalError } from "../host";
import { Async, MoreMenu, confirmDialog, run, useBusy, useResource } from "../kitx";
import { Rows } from "../moves";
import * as api from "../projectShares";
import type { ProjectRow } from "../projects";
import { useSession } from "../session";
import { bare, plural } from "../util";
import "./addPeople.css";

type Picks = ReadonlyMap<string, api.ShareLevel>;

/** "Other workspaces" on a project's page. */
export function SharedWith({ row, onChanged }: { row: ProjectRow; onChanged: () => Promise<unknown> }) {
  const s = useSession(), project = row.projectId ?? "", me = bare(s.me.user.id);
  const res = useResource(() => api.sharesOf(project), [s.account, project], false, ["tree", "members"]);
  const [offering, setOffering] = useState(false);
  const [people, setPeople] = useState<api.ProjectShare | null>(null);
  const [busy, wrap] = useBusy();
  const data = res.data;
  // An older Portal, or a project nobody shares and this person cannot: not a word about it.
  if (!data || (!data.shares.length && !data.canOffer)) return null;
  const after = async () => { await res.reload(); await onChanged(); };
  const act = (done: string, call: () => Promise<unknown>) => wrap(() => run({ done }, call, after));
  const stop = async (x: api.ProjectShare) => {
    const from = x.managesProject ? x.workspaceName ?? "the other workspace" : row.name;
    if (x.status === "active" && !(await confirmDialog(x.managesProject
      ? { title: `Stop sharing with ${from}?`, body: `${plural(x.people.length, "person", "people")} from ${from} can no longer open ${row.name}. What they wrote stays in the project.`, confirmLabel: "Stop sharing", danger: true }
      : { title: `Stop taking part in ${from}?`, body: `Nobody ${x.workspaceName ?? "your workspace"} brought in can open it any more. What they wrote stays in the project.`, confirmLabel: "Stop taking part", danger: true }))) return;
    await act(x.status === "active" ? x.managesProject ? `No longer shared with ${from}` : `${x.workspaceName ?? "Your workspace"} no longer takes part` : "Offer taken back", () => api.endShare(x.id));
  };
  const leave = async (x: api.ProjectShare) => {
    if (await confirmDialog({ title: `Leave ${row.name}?`, body: `You can no longer open it. Somebody who looks after ${x.workspaceName ?? "your workspace"} can bring you back.`, confirmLabel: "Leave" })) await act(`You left ${row.name}`, () => api.removeSharePerson(x.id, me));
  };
  return (
    <Section title={data.shares.length ? "Shared with" : "Other workspaces"} sub={data.shares.length ? undefined : "Share just this project. Nothing else in this workspace shows."}
      right={data.canOffer && <Button size="sm" icon="plus" onClick={() => setOffering(true)}>Share…</Button>}>
      {data.shares.length > 0 && <Rows keys={data.shares.map((x) => x.id)} class="portal-list gap" role="list" aria-label={`Workspaces ${row.name} is shared with`}>
        {data.shares.map((x) => <li key={x.id}>
          <ListRow icon="layers" wrap title={api.shareTitle(x)} sub={api.shareLine(x)}
            meta={x.status === "offered" ? <Pill kind="progress">Waiting</Pill> : x.status === "declined" ? <Pill kind="neutral">Declined</Pill> : undefined}
            trail={<MoreMenu label={`More for ${api.shareTitle(x)}`} items={[
              ...(x.choosesPeople && x.status === "active" ? [{ label: "Choose people…", icon: "users", onClick: () => setPeople(x) }] : []),
              ...(x.managesProject && x.status !== "declined" ? [{ label: x.role === "member" ? "Let them view only" : "Let them edit", icon: x.role === "member" ? "eye" : "edit",
                onClick: () => { if (!busy) void act(`${x.workspaceName ?? "They"} ${x.role === "member" ? "can now only view" : "can now edit"} ${row.name}`, () => api.setShareLevel(x.id, x.role === "member" ? "viewer" : "member")); } }] : []),
              ...(x.status !== "declined" && !x.managesProject && x.people.some((p) => p.userId === me) ? [{ label: "Leave this project", icon: "logout", onClick: () => void leave(x) }] : []),
              ...(x.status !== "declined" && (x.managesProject || x.choosesPeople) ? [{ label: x.status === "offered" ? "Take back the offer" : x.managesProject ? "Stop sharing" : "Stop taking part", icon: "x", danger: true, sep: true, onClick: () => { if (!busy) void stop(x); } }] : []),
            ]} />} />
        </li>)}
      </Rows>}
      {offering && <OfferDialog row={row} onClose={() => setOffering(false)} onDone={after} />}
      {people && <PeopleDialog share={people} onClose={() => setPeople(null)} onDone={after} />}
    </Section>
  );
}

function OfferDialog({ row, onClose, onDone }: { row: ProjectRow; onClose: () => void; onDone: () => Promise<unknown> }) {
  const s = useSession();
  const [to, setTo] = useState(""), [role, setRole] = useState<api.ShareLevel>("member"), [note, setNote] = useState("");
  const [busy, wrap] = useBusy(), [problem, setProblem] = useState("");
  const people = s.people.filter((p) => p.status === "active" && p.role !== "guest" && bare(p.userId) !== bare(s.me.user.id));
  const name = people.find((p) => p.userId === to)?.name || "them";
  const send = () => wrap(async () => {
    setProblem("");
    try { await api.offerProject(row.projectId ?? "", { userId: bare(to), role, note: note.trim() }); }
    catch (e) { setProblem(toPortalError(e).message || "It could not be offered. Try again."); return; }
    onClose();
    await run({ done: `Offered to ${name}` }, async () => {}, onDone);
  });
  return (
    <Dialog title={`Share ${row.name}`} sub="Another workspace takes part in this project alone." width={480} typed={[to, role, note]} onClose={() => { if (!busy) onClose(); }}
      footer={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button kind="primary" busy={busy} disabled={!to || busy} title={to ? undefined : "Choose a person first"} onClick={() => void send()}>Send offer</Button></>}>
      <Select label="Who looks after the other workspace" value={to} disabled={busy} onChange={setTo} hint="They choose the workspace, and who from it takes part."
        options={[{ value: "", label: "Choose a person" }, ...people.map((p) => ({ value: p.userId, label: p.title ? `${p.name || p.email}, ${p.title}` : p.name || p.email }))]} />
      <Select label="What they can do" value={role} disabled={busy} onChange={setRole} options={api.LEVEL_OPTIONS} hint={role === "member" ? "Add and change tasks, files and check-ins in this project." : "Read everything in this project, and change nothing."} />
      <TextArea label="Note" rows={3} value={note} maxLength={api.NOTE_MAX} disabled={busy} onInput={setNote} placeholder="What you would like to do together" />
      <p class="muted" style={{ margin: 0 }}>They see this project, its board, files, history and people. Nothing else in {row.workspaceName} shows. You can stop sharing at any time.</p>
      <ErrorNote error={problem} />
    </Dialog>
  );
}

/** Ticks people of one workspace, each with what they may do. */
function ChoosePeople({ workspace, most, picks, onPicks, disabled }: { workspace: string; most: api.ShareLevel; picks: Picks; onPicks: (next: Picks) => void; disabled: boolean }) {
  const s = useSession();
  const res = useResource(() => api.peopleToChoose(workspace), [s.account, workspace]);
  const [find, setFind] = useState("");
  const all = res.data;
  // An organisation's admin looks after workspaces they are not in themselves: nobody is picked who cannot be ticked.
  useEffect(() => { if (all && [...picks.keys()].some((id) => !all.some((p) => p.userId === id))) onPicks(new Map([...picks].filter(([id]) => all.some((p) => p.userId === id)))); }, [all]);
  const set = (id: string, role: api.ShareLevel | null) => { const next = new Map(picks); if (role) next.set(id, role); else next.delete(id); onPicks(next); };
  const options = api.upTo(most);
  return (
    <Async res={res} rows={3}>
      {(all) => {
        const q = find.trim().toLowerCase(), rows = all.filter((p) => !q || `${p.name} ${p.email}`.toLowerCase().includes(q));
        return <>
          {all.length > 8 && <Field label="Find" value={find} onInput={setFind} placeholder="A name or an email" disabled={disabled} />}
          <fieldset class="add-people" disabled={disabled}>
            <legend class="sr-only">Who takes part</legend>
            {rows.map((p) => {
              const role = picks.get(p.userId);
              return (
                <div class="add-people-row" key={p.userId}>
                  <Checkbox checked={!!role} disabled={disabled} onChange={(on) => set(p.userId, on ? most : null)} label={p.name} sub={p.name === p.email ? undefined : p.email} />
                  {role && options.length > 1 && <Select label="" ariaLabel={`What ${p.name} can do`} width={120} value={role} options={options} disabled={disabled} onChange={(r) => set(p.userId, r)} />}
                </div>
              );
            })}
            {!rows.length && <p class="muted" style={{ margin: 0 }}>{q ? `Nobody here matches “${find.trim()}”.` : "This workspace has nobody to choose yet."}</p>}
          </fieldset>
        </>;
      }}
    </Async>
  );
}

function AcceptDialog({ offer, onClose, onDone }: { offer: api.ShareOffer; onClose: () => void; onDone: () => Promise<unknown> }) {
  const s = useSession(), me = bare(s.me.user.id);
  const [ws, setWs] = useState(offer.workspaces[0]?.id ?? "");
  // Whoever says yes nearly always wants to open it too.
  const [picks, setPicks] = useState<Picks>(() => new Map([[me, offer.role]]));
  const [busy, wrap] = useBusy(), [problem, setProblem] = useState("");
  const name = offer.workspaces.find((w) => w.id === ws)?.name ?? "Your workspace";
  const accept = () => wrap(async () => {
    setProblem("");
    try { await api.takePart(offer.id, ws, [...picks].map(([userId, role]) => ({ userId, role }))); }
    catch (e) { setProblem(toPortalError(e).message || "It could not be accepted. Try again."); return; }
    onClose();
    await run({ done: `${name} takes part in ${offer.projectName}` }, async () => {}, onDone);
  });
  return (
    <Dialog title={`Take part in ${offer.projectName}`} sub={`${offer.offeredBy} offers it from ${offer.ownerWorkspaceName}. ${offer.role === "member" ? "Your people can edit it." : "Your people can view it."}`} width={480} onClose={() => { if (!busy) onClose(); }}
      footer={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button kind="primary" busy={busy} disabled={!picks.size || busy} title={picks.size ? undefined : "Tick somebody first"} onClick={() => void accept()}>{picks.size ? `Take part with ${plural(picks.size, "person", "people")}` : "Take part"}</Button></>}>
      {offer.workspaces.length > 1 && <Select label="Workspace" value={ws} disabled={busy} onChange={(id) => { setWs(id); setPicks(new Map([[me, offer.role]])); }} options={offer.workspaces.map((w) => ({ value: w.id, label: w.name }))} />}
      <ChoosePeople key={ws} workspace={ws} most={offer.role} picks={picks} onPicks={setPicks} disabled={busy} />
      <p class="muted" style={{ margin: 0 }}>Only the people you tick can open it. {offer.ownerWorkspaceName} sees their names, and nothing else in {name}.</p>
      <ErrorNote error={problem} />
    </Dialog>
  );
}

/** Who from the workspace taking part may open the project, for whoever looks after that workspace. */
function PeopleDialog({ share, onClose, onDone }: { share: api.ProjectShare; onClose: () => void; onDone: () => Promise<unknown> }) {
  const [picks, setPicks] = useState<Picks>(() => new Map(share.people.map((p) => [p.userId, p.role])));
  const [before, setBefore] = useState(share.people);
  const [busy, wrap] = useBusy(), [problem, setProblem] = useState("");
  const { put, out } = useMemo(() => api.shareChanges(before, picks), [before, picks]);
  const save = () => wrap(async () => {
    setProblem("");
    try {
      for (const p of put) { await api.putSharePerson(share.id, p.userId, p.role); setBefore((now) => [...now.filter((x) => x.userId !== p.userId), { ...p, name: "", email: "" }]); }
      for (const id of out) { await api.removeSharePerson(share.id, id); setBefore((now) => now.filter((x) => x.userId !== id)); }
    } catch (e) { setProblem(toPortalError(e).message || "Not everything was saved. Try again."); await onDone().catch(() => {}); return; }
    onClose();
    await run({ done: `Saved who takes part in ${share.projectName}` }, async () => {}, onDone);
  });
  return (
    <Dialog title={`Who takes part in ${share.projectName}`} sub={`From ${share.workspaceName ?? "your workspace"}. ${share.role === "member" ? "They can edit it, or only view it." : "It is shared to view only."}`} width={480} onClose={() => { if (!busy) onClose(); }}
      footer={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button kind="primary" busy={busy} disabled={busy || !picks.size || !(put.length + out.length)} title={picks.size ? undefined : "Keep somebody, or stop taking part"} onClick={() => void save()}>Save people</Button></>}>
      <ChoosePeople workspace={share.workspaceId ?? ""} most={share.role} picks={picks} onPicks={setPicks} disabled={busy} />
      <ErrorNote error={problem} />
    </Dialog>
  );
}

/** What another workspace offers this person, until they answer; with `all`, also what takes part with their workspace but is not open to them. */
export function ProjectOffers({ all, onChanged }: { all?: boolean; onChanged?: () => Promise<unknown> }) {
  const s = useSession(), org = bare(s.org.id);
  const res = useResource(() => api.myShares(org), [s.account, org], false, ["tree"]);
  const [taking, setTaking] = useState<api.ShareOffer | null>(null);
  const [people, setPeople] = useState<api.ProjectShare | null>(null);
  const [busy, wrap] = useBusy();
  const offers = res.data?.offers ?? [], ours = all ? api.outOfReach(res.data?.takingPart ?? [], s.org.workspaces) : [];
  const after = async () => { await res.reload(); await (onChanged?.() ?? s.reloadMe()); };
  const decline = async (o: api.ShareOffer) => {
    if (await confirmDialog({ title: `Say no to ${o.projectName}?`, body: `${o.offeredBy} sees that you said no. They can offer it again.`, confirmLabel: "Say no" })) await wrap(() => run({ done: `Said no to ${o.projectName}` }, () => api.declineOffer(o.id), after));
  };
  if (!offers.length && !ours.length) return null;
  return (
    <Section title="Shared projects">
      <Rows keys={[...offers, ...ours].map((x) => x.id)} class={`portal-list gap${offers.length ? " project-offers" : ""}`} role="list">
        {offers.map((o) => <li key={o.id}>
          <ListRow class="decide-row" icon="layers" wrap title={`${o.offeredBy} offers you ${o.projectName}`}
            sub={<>{o.note && <span style={{ display: "block" }}>“{o.note}”</span>}From {o.ownerWorkspaceName} · {api.LEVEL_WORDS[o.role]}{o.createdAt ? ` · ${ago(o.createdAt)}` : ""}{!o.workspaces.length && ". You need to look after a workspace to take part."}</>}
            actions={<><Button disabled={busy} onClick={() => void decline(o)}>No, thanks</Button>{o.workspaces.length > 0 && <Button kind="primary" disabled={busy} onClick={() => setTaking(o)}>Take part…</Button>}</>} />
        </li>)}
        {ours.map((x) => <li key={x.id}>
          <ListRow class="decide-row" icon="folder" wrap title={x.projectName} sub={`${x.ownerWorkspaceName} shares it with ${x.workspaceName ?? "your workspace"} · ${plural(x.people.length, "person", "people")}`}
            actions={<Button disabled={busy} onClick={() => setPeople(x)}>Choose people…</Button>} />
        </li>)}
      </Rows>
      {taking && <AcceptDialog offer={taking} onClose={() => setTaking(null)} onDone={after} />}
      {people && <PeopleDialog share={people} onClose={() => setPeople(null)} onDone={after} />}
    </Section>
  );
}
