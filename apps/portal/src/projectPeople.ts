// "People" on a project's Home: who leads it, who is on it, who is away until when and who covers, and who to ask about what. Pure:
// sections/ProjectPeople.tsx reads the rooms and draws.
//
// Who is here comes from the Portal. What people say of themselves and who to ask were written by a teammate's Mini and are checked
// where they are read (statuses.ts, @mini/types/whoToAsk); a name the Portal gives goes before the one that stands there.
import type { CoreEntry } from "@mini/types/coreRoom";
import { aboutWords, parseAsk, topicsOf, type Topic } from "@mini/types/whoToAsk";
import { coverOf, statusLine, type Status } from "./statuses";
import { awayWords, cap, coverWords, current, isNow, ofPerson, type Away } from "./timeAway";
import type { ScopeMember } from "./types";
import { bare } from "./util";

/** Rows before "Show all". */
export const PEOPLE_LIMIT = 5;

export interface PersonRow {
  id: string; name: string; me: boolean; lead: boolean;
  /** What they are here and what to ask them: "Lead · Ask about Billing". */
  about: string;
  /** "Away until Monday. Ravi covers.", or what they say of themselves; "" when there is nothing to say. */
  now: string;
  away: boolean;
}

export const topicsIn = (entries: readonly CoreEntry[]): Topic[] => entries.flatMap((e) => parseAsk(e)?.topics ?? []);

export interface PeopleInput {
  /** Null: not known, or not this person's to read. */
  members: readonly ScopeMember[] | null;
  lead: { id: string; name: string } | null;
  topics: readonly Topic[];
  said: ReadonlyMap<string, Status>;
  away: readonly Away[];
  /** The Portal's people, for the names of who covers and who to ask. */
  people: readonly { userId: string; name: string; email?: string; status?: string }[];
  me: string; workspace: string; now: Date;
}

const ROLE: Record<string, string> = { manager: "Project manager", viewer: "Can view", guest: "Guest" };

export function peopleRows(i: PeopleInput): PersonRow[] {
  const me = bare(i.me), named = new Map<string, { name: string; role: string }>();
  const nameOf = (id: string) => i.people.find((p) => bare(p.userId) === id)?.name || "";
  for (const m of i.members ?? []) if (m.userId) named.set(bare(m.userId), { name: m.name || nameOf(bare(m.userId)) || "A teammate", role: m.role });
  const lead = i.lead && bare(i.lead.id);
  if (i.lead && lead && !named.has(lead)) named.set(lead, { name: i.lead.name || nameOf(lead) || "A teammate", role: "" });
  // Somebody to ask is worth a row even when they are not on the project themselves. One who left is not.
  for (const t of i.topics) if (!named.has(t.who.id) && nameOf(t.who.id)) named.set(t.who.id, { name: nameOf(t.who.id), role: "" });
  return [...named].map(([id, { name, role }]): PersonRow => {
    const asks = aboutWords(topicsOf(i.topics, id)), isLead = id === lead;
    const off = current(ofPerson(i.away, id), i.now)[0], gone = off && isNow(off, i.now) ? off : undefined, status = i.said.get(id);
    const cover = status && coverOf(status, me, () => i.people, i.workspace);
    const now = gone ? [`${cap(awayWords(gone, i.now))}.`, coverWords(gone, me)].filter(Boolean).join(" ")
      : status ? [`${statusLine(status, i.now.getTime())}${cover ? "." : ""}`, cover && `${cover.name} ${cover.id === me ? "cover" : "covers"}.`].filter(Boolean).join(" ")
      : off ? `${cap(awayWords(off, i.now))}.` : "";
    return { id, name, me: id === me, lead: isLead, about: [isLead ? "Lead" : ROLE[role] ?? "", asks && `Ask about ${asks}`].filter(Boolean).join(" · "), now, away: !!gone || !!cover };
  // Whoever leads, then who is not there, because that changes what one does next, then who knows something.
  }).sort((a, b) => Number(b.lead) - Number(a.lead) || Number(b.away) - Number(a.away) || Number(b.about.includes("Ask about")) - Number(a.about.includes("Ask about")) || a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
}

/** Beside the title: "6 · 1 away". */
export const peopleSub = (rows: readonly PersonRow[]): string => { const n = rows.filter((r) => r.away).length; return [String(rows.length), n && `${n} away`].filter(Boolean).join(" · "); };
