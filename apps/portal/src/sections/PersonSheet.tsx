// One person: title, who they report to, who reports to them and their teams. Org owners and admins set the title and
// the manager; anyone sets their own title. A manager that would make a loop is refused by the portal in plain words,
// shown here as it comes.
import { useState } from "preact/hooks";
import { Button, ErrorNote, Field, KV, Pill, Section, Select, Sheet } from "@mini/kit";
import * as api from "../portal";
import { toast, useBusy } from "../kitx";
import { chainAbove, managerChoices } from "../orgchart";
import { ROLE_LABEL } from "../perms";
import { useSession } from "../session";
import { bare } from "../util";
import type { Person } from "../types";

export const TITLE_MAX = 80;

export function PersonSheet({ person, people, onOpen, onClose, onSaved }: { person: Person; people: Person[]; onOpen: (p: Person) => void; onClose: () => void; onSaved: () => Promise<void> }) {
  const s = useSession();
  const self = person.userId === s.me.user.id;
  const mayTitle = s.isAdmin || self;
  const mayManager = s.isAdmin;
  const [title, setTitle] = useState(person.title ?? "");
  const [manager, setManager] = useState(person.managerUserId ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, wrap] = useBusy();
  const above = chainAbove(people, person.userId);
  const reports = people.filter((p) => p.managerUserId === person.userId).sort((a, b) => a.name.localeCompare(b.name));
  const body: { title?: string | null; managerUserId?: string | null } = {};
  if (mayTitle && title.trim() !== (person.title ?? "")) body.title = title.trim() || null;
  if (mayManager && manager !== (person.managerUserId ?? "")) body.managerUserId = manager || null;
  const changed = Object.keys(body).length > 0;
  const tooLong = title.trim().length > TITLE_MAX;

  const save = () => wrap(async () => {
    setError(null);
    try {
      await api.patchMember(bare(s.org.id), person.userId, body);
      toast(`Saved ${person.name}`);
      await onSaved();
    } catch (e) {
      setError((e as Error).message);
    }
  });

  const link = (p: Person) => <button type="button" class="portal-linkbtn" onClick={() => onOpen(p)}>{p.name}</button>;
  return (
    <Sheet title={person.name} sub={[person.title, person.role ? ROLE_LABEL[person.role as keyof typeof ROLE_LABEL] ?? person.role : null].filter(Boolean).join(" · ")} width={460} onClose={onClose}
      footer={mayTitle ? <><span style={{ flex: 1 }} /><Button onClick={onClose}>Close</Button><Button kind="primary" disabled={busy || !changed || tooLong} onClick={save}>Save {self ? "your details" : person.name}</Button></> : <Button onClick={onClose}>Close</Button>}>
      <KV keyWidth={110} rows={[
        ...(person.email ? [["Email", <span class="ell">{person.email}</span>] as [string, any]] : []),
        ["Reports to", above.length ? <span>{above.map((p, i) => <>{i > 0 && <span class="muted"> › </span>}{link(p)}</>)}</span> : <span class="muted">Nobody</span>],
        ["Reports", reports.length ? <span style={{ display: "flex", flexWrap: "wrap", gap: "var(--sp-05) var(--sp-25)" }}>{reports.map(link)}</span> : <span class="muted">None</span>],
      ]} />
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
          <Field label="Title" value={title} onInput={(v) => { setTitle(v); setError(null); }} placeholder="For example Staff engineer" onEnter={() => changed && !tooLong && void save()}
            error={tooLong ? `A title is at most ${TITLE_MAX} characters.` : undefined} />
          {mayManager && (
            <Select label="Manager" value={manager} onChange={(v) => { setManager(v); setError(null); }}
              hint="People who report to this person are not offered."
              options={[{ value: "", label: "No manager" }, ...managerChoices(people, person.userId).map((p) => ({ value: p.userId, label: p.title ? `${p.name}, ${p.title}` : p.name }))]} />
          )}
          <ErrorNote error={error} />
        </Section>
      )}
    </Sheet>
  );
}
