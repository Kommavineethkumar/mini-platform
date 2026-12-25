// Who a name on an event can be: the people of this place, as the Board lists them, whether or not their Schedule is open. Without
// them "Ben" was only a word on the event until Ben had opened the schedule once. They are asked for while an event is written, and
// PeopleHere offers them under the People field, so that nobody has to spell a name.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, actionsHere } from "@mini/kit";
import { mini } from "@mini/sdk";
import { parsePeople } from "./form";
import type { Person } from "./model";

const PEOPLE = "teamboard.project.people.v1";
/** The people of a workspace change rarely. */
const FRESH = 10 * 60_000;
/** As many as fit in a line or two. Typing the start of a name finds the others. */
const SHOWN = 5;

const readPeople = (answer: unknown): Person[] => {
  const list = (answer as { people?: unknown } | null)?.people;
  return Array.isArray(list) ? list.flatMap((p: { id?: unknown; name?: unknown } | null) => (typeof p?.id === "string" && p.id && typeof p.name === "string" && p.name.trim() ? [{ id: p.id, name: p.name.trim() }] : [])) : [];
};

/** The people of this place while `on`; none where nobody else is, or without the Board to say who. */
export function useTeammates(on: boolean): Person[] {
  const context = mini.context, place = JSON.stringify([context?.account, context?.org, context?.workspace, context?.project]);
  const [team, setTeam] = useState<{ of: string; people: Person[] }>({ of: "", people: [] });
  const asked = useRef({ of: "", at: 0 });
  useEffect(() => {
    if (!on || (asked.current.of === place && Date.now() - asked.current.at < FRESH)) return;
    const mine = { of: place, at: Date.now() };
    asked.current = mine;
    void (async () => {
      const can = await actionsHere<{ actions?: { id?: string }[] } | null>(mini);
      if (!can?.actions?.some((a) => a.id === PEOPLE)) return;
      const people = readPeople(await mini.call(PEOPLE, {}, context ? { context } : {}));
      if (asked.current === mine) setTeam({ of: place, people });
    })().catch(() => { if (asked.current === mine) asked.current = { of: "", at: 0 }; });
  }, [on, place]);
  return team.of === place ? team.people : NOBODY;
}
const NOBODY: Person[] = [];

/** The people a name may mean: those already known here, and the rest of the team. */
export const withTeam = (known: Person[], team: Person[]): Person[] => {
  const ids = new Set(known.map((p) => p.id)), more = team.filter((p) => !ids.has(p.id));
  return more.length ? [...known, ...more] : known;
};

/** Who can still be added, and the field with one of them in it. A name being typed at its end narrows them and gives way to the one picked. */
export function peopleToAdd(typed: string, team: Person[], host: Person): { person: Person; people: string }[] {
  const parts = typed.split(","), last = (parts[parts.length - 1] ?? "").trim(), before = parts.slice(0, -1).map((s) => s.trim()).filter(Boolean);
  const on = new Set(parsePeople(typed, team).map((p) => p.id)), naming = last !== "" && !parsePeople(last, team).some((p) => team.some((t) => t.id === p.id));
  const starts = (p: Person) => p.name.toLowerCase().split(/\s+/).some((w) => w.startsWith(last.toLowerCase())) || p.name.toLowerCase().startsWith(last.toLowerCase());
  const had = naming || !last ? before : [...before, last];
  return team.filter((p) => p.id !== host.id && !on.has(p.id) && !p.name.includes(",") && (!naming || starts(p))).slice(0, SHOWN).map((person) => ({ person, people: [...had, person.name].join(", ") }));
}

export function PeopleHere({ typed, team, host, onPick }: { typed: string; team: Person[]; host: Person; onPick: (people: string) => void }) {
  const offered = peopleToAdd(typed, team, host);
  if (!offered.length) return null;
  return (
    <fieldset class="people-here" aria-label="People here">
      {offered.map(({ person, people }) => <Button key={person.id} type="button" size="sm" kind="ghost" icon="plus" label={`Add ${person.name}`} onClick={() => onPick(people)}>{person.name}</Button>)}
    </fieldset>
  );
}
