// One person: what they say about themselves, title, who they report to, who reports to them, what is between them and the reader, and their teams. Org owners and admins set the title and
// the manager; anyone sets their own title. A manager that would make a loop is refused by the portal in plain words,
// shown here as it comes.
import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, ErrorNote, Field, KV, Pill, Section, Select, Sheet } from "@mini/kit";
import * as api from "../portal";
import { Avatar, CopyButton, toast, useResource } from "../kitx";
import { chainAbove, managerChoices } from "../orgchart";
import { ROLE_LABEL, canOpenSection } from "../perms";
import { mayStart } from "../answerHere";
import { meOf } from "./answerParts";
import type { Profile } from "../profile";
import * as profileApi from "../profileApi";
import { useSession } from "../session";
import { isNow, ofPerson } from "../timeAway";
import { useTimeAway } from "../useTimeAway";
import { bare, fmtDate } from "../util";
import type { OrgTask, Person } from "../types";
import { AwayOnSheet } from "./AwayNote";
import { BetweenYou } from "./BetweenYou";
import { EditProfile } from "./EditProfile";
import { GiveThanks } from "./GiveThanks";
import { ProfileThanks, useProfileThanks } from "./ProfileThanks";
import { ProfileCard } from "./ProfileCard";
import { openBoard } from "./Projects";
import { StatusSays } from "./StatusSays";

export const TITLE_MAX = 80;

export function PersonSheet({ person, people, onOpen, onClose, onSaved, access, leaving, brief, joinedAt }: { person: Person; people: Person[]; onOpen: (p: Person) => void; onClose: () => void; onSaved: () => Promise<void>;
  /** What an admin sees and changes of this person's access, under who they are. Members gives it; the People page has none. */ access?: ComponentChildren;
  /** The button that starts their leaving, on its own at the start of the footer. */ leaving?: ComponentChildren;
  /** What the list already knows of their profile, drawn until their own words are read. */ brief?: Profile; /** When they joined, where the caller knows it. */ joinedAt?: number }) {
  const s = useSession();
  const self = person.userId === s.me.user.id;
  const org = bare(s.org.id);
  // A guest is told nothing of others here, so nothing is asked.
  const own = useResource(() => profileApi.profile(s.account, org, person.userId), [s.account, org, person.userId], s.role === "guest" && !self, ["members"]);
  const time = useTimeAway(s, s.role !== "guest");
  const [editing, setEditing] = useState(false), [thanking, setThanking] = useState(false);
  const thanked = useProfileThanks(person, s.role !== "guest" || self);
  const canThank = !self && !!thanked.page?.canGive && s.people.some((p) => p.userId === person.userId);
  const mayTitle = s.isAdmin || self;
  const mayManager = s.isAdmin;
  const savedTitle = person.title ?? "";
  const savedManager = person.managerUserId ?? "";
  const [title, setTitle] = useState(savedTitle);
  const [manager, setManager] = useState(savedManager);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const draft = useRef({ title, manager });
  const composingTitle = useRef(false);
  const baseline = useRef({ title: savedTitle, manager: savedManager });
  useLayoutEffect(() => {
    const previous = baseline.current;
    baseline.current = { title: savedTitle, manager: savedManager };
    if (!composingTitle.current && draft.current.title.trim() === previous.title.trim() && draft.current.title !== savedTitle) {
      draft.current.title = savedTitle;
      setTitle(savedTitle);
    }
    if (draft.current.manager === previous.manager && draft.current.manager !== savedManager) {
      draft.current.manager = savedManager;
      setManager(savedManager);
    }
  }, [savedTitle, savedManager]);
  const saving = useRef(false);
  const closed = useRef(false);
  const leave = (action: () => void) => {
    if (closed.current) return;
    closed.current = true;
    action();
  };
  const above = chainAbove(people, person.userId);
  const reports = people.filter((p) => p.managerUserId === person.userId).sort((a, b) => a.name.localeCompare(b.name));
  const changes = (title: string, manager: string) => {
    const body: { title?: string | null; managerUserId?: string | null } = {};
    if (mayTitle && title.trim() !== savedTitle.trim()) body.title = title.trim() || null;
    if (mayManager && manager !== savedManager) body.managerUserId = manager || null;
    return body;
  };
  const changed = Object.keys(changes(title, manager)).length > 0;
  const tooLong = title.trim().length > TITLE_MAX;

  const save = async () => {
    if (closed.current || saving.current || composingTitle.current || !mayTitle) return;
    const { title, manager } = draft.current;
    if (title.trim().length > TITLE_MAX) return;
    const body = changes(title, manager);
    if (!Object.keys(body).length) return;
    saving.current = true;
    setBusy(true);
    setError(null);
    try {
      await api.patchMember(bare(s.org.id), person.userId, body);
      toast(`Saved ${person.name}`);
      await onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };

  const editTitle = (value: string) => {
    if (closed.current || saving.current) return;
    draft.current.title = value;
    setTitle(value);
    setError(null);
  };
  const close = () => leave(onClose);
  const canMessage = !self && canOpenSection("messages", s.role, s.isOperator) && mayStart(meOf(s));
  /** Opens a new message to this person in Messages. An address names one person where a name may not; nothing is sent until it is written. */
  const message = () => leave(() => { onClose(); s.go("messages", { to: person.email || person.name }); });
  /** The board opens and the sheet stays, so a title being written is still there on the way back. */
  const openTask = (t: OrgTask) => { if (!closed.current) openBoard(s, { workspaceId: bare(t.workspaceId), projectId: t.projectId ? bare(t.projectId) : null, task: t.id }); };
  const link = (p: Person) => <button type="button" class="portal-linkbtn" onClick={() => leave(() => onOpen(p))}>{p.name}</button>;
  const cover = (c: { id: string; name: string }) => { const p = people.find((x) => bare(x.userId) === c.id); return p ? link(p) : c.name; };
  return (
    <>
    <Sheet title={<span class="pt-sheet-who"><Avatar name={person.name} size={36} />{person.name}</span>} label={person.name} sub={[person.title, person.role ? ROLE_LABEL[person.role as keyof typeof ROLE_LABEL] ?? person.role : null].filter(Boolean).join(" · ")} width={460} onClose={close}
      footer={mayTitle ? <>{leaving}<span style={{ flex: 1 }} /><Button onClick={close}>Close</Button><Button kind="primary" disabled={busy || !changed || tooLong} onClick={save}>Save {self ? "your details" : "changes"}</Button></> : <Button onClick={close}>Close</Button>}>
      <StatusSays s={s} id={person.userId} name={person.name} people={people} cover={cover} />
      <ProfileCard profile={own.data ?? brief} self={self} loading={own.loading && !!brief?.updatedAt} away={ofPerson(time.data?.away, person.userId).some((a) => isNow(a, time.now))} />
      <AwayOnSheet s={s} id={person.userId} cover={(who) => cover({ id: bare(who.userId), name: who.name })} onOwn={(add) => leave(() => { onClose(); s.go("people", { view: "away", ...(add ? { add: "1" } : {}) }); })} />
      {(canMessage || canThank || person.email || (self && own.data)) && (
        <div class="portal-toolbar">
          {self && own.data && <Button size="sm" icon="edit" onClick={() => setEditing(true)}>Edit your profile</Button>}
          {canMessage && <Button size="sm" icon="mail" onClick={message}>Message</Button>}
          {canThank && <Button size="sm" icon="star" onClick={() => setThanking(true)}>Say thanks</Button>}
          {person.email && <CopyButton text={person.email} label="Copy email address" />}
        </div>
      )}
      <KV keyWidth={110} rows={[
        ...(person.email ? [["Email", person.email] as [string, string]] : []),
        ["Reports to", above.length ? <span>{above.map((p, i) => <>{i > 0 && <span class="muted"> › </span>}{link(p)}</>)}</span> : <span class="muted">Nobody</span>],
        ...(reports.length ? [["Reports", <span style={{ display: "flex", flexWrap: "wrap", gap: "var(--sp-05) var(--sp-25)" }}>{reports.map(link)}</span>] as [string, ComponentChildren]] : []),
        ...(joinedAt ? [["Joined", fmtDate(joinedAt)] as [string, string]] : []),
      ]} />
      {access}
      {/* Your own work is on Home, and a guest is given names only. */}
      {!self && s.role !== "guest" && <BetweenYou person={person} people={people} onOpen={openTask} />}
      <ProfileThanks list={thanked} name={person.name} self={self} />
      <Section title="Teams">
        {(person.teams ?? []).length === 0 ? <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>Not in a team you can see.</div> : (
          <ul class="portal-list" aria-label={`${person.name}'s teams`}>
            {(person.teams ?? []).map((t) => (
              <li key={t.workspaceId} class="portal-row">
                <span class="ell" style={{ flex: 1 }}>{t.name}</span>
                {t.lead && <Pill kind="progress">Lead</Pill>}
                <span class="muted" style={{ textTransform: "capitalize", fontSize: "var(--fs-meta)" }}>{t.role}</span>
              </li>
            ))}
          </ul>
        )}
      </Section>
      {mayTitle && (
        <Section title={self && !s.isAdmin ? "Your title" : "Role in the company"}>
          <Field label="Title" value={title} onInput={editTitle}
            onCompositionStart={() => { if (!closed.current && !saving.current) composingTitle.current = true; }}
            onCompositionEnd={value => { editTitle(value); composingTitle.current = false; }}
            placeholder="For example Staff engineer" onEnter={save}
            error={tooLong ? `A title is at most ${TITLE_MAX} characters.` : undefined} />
          {mayManager && (
            <Select label="Manager" value={manager} onChange={(v) => { draft.current.manager = v; setManager(v); setError(null); }}
              hint="People who report to this person are not offered."
              options={[{ value: "", label: "No manager" }, ...managerChoices(people, person.userId).map((p) => ({ value: p.userId, label: p.title ? `${p.name}, ${p.title}` : p.name }))]} />
          )}
          <ErrorNote error={error} />
        </Section>
      )}
    </Sheet>
    {thanking && <GiveThanks start={{ to: [person.userId] }} onClose={() => setThanking(false)} onGiven={() => void thanked.reload()} />}
    {editing && <EditProfile onClose={() => setEditing(false)} onSaved={async (p) => { own.set(p); await onSaved(); }} />}
    </>
  );
}
