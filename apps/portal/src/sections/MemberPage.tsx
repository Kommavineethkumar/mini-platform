// One person opened from the Members table: the same sheet People shows, over the table it was opened from. The directory it
// needs (who reports to whom, teams) is read when somebody is opened, not with the page.
import { Button, Sheet } from "@mini/kit";
import { useState } from "preact/hooks";
import * as api from "../portal";
import { Async, useResource } from "../kitx";
import type { Member, Person } from "../types";
import { PersonSheet } from "./PersonSheet";

export function MemberPage({ org, member, onClose, onSaved }: { org: string; member: Member; onClose: () => void; onSaved: () => Promise<unknown> }) {
  const [id, setId] = useState(member.userId);
  const dir = useResource(() => api.people(org), [org]);
  const people = dir.data ?? [];
  const alone: Person = { userId: member.userId, name: member.name || member.email, email: member.email, role: String(member.role), title: member.title, managerUserId: member.managerUserId, teams: [] };
  const person = people.find((p) => p.userId === id) ?? alone;
  if (dir.data === undefined) return (
    <Sheet title={alone.name} width={460} onClose={onClose} footer={<Button onClick={onClose}>Close</Button>}>
      <Async res={dir} rows={4}>{() => null}</Async>
    </Sheet>
  );
  return <PersonSheet key={person.userId} person={person} people={people} onOpen={(p) => setId(p.userId)} onClose={onClose} onSaved={async () => { await Promise.all([dir.reload(), onSaved()]); }} />;
}
