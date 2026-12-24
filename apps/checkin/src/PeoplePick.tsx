// Names to choose from, for whoever asks for help with a blocker or says who else may know: chips, with a box to find a name when
// there are many. See askHelp.ts.
import { useEffect, useState } from "preact/hooks";
import { Chip, ChipGroup, Field } from "@mini/kit";
import { SHOWN, shownPeople } from "./askHelp";
import { todayHere, type DaysAway } from "./away";
import type { Person } from "./round";

/** `people`: undefined while they are being read. `chosen`: left out when one press is the whole choice. `none`: said when there is nobody. */
export function PeoplePick({ label, people, place, chosen, none, away, onPick }: { label: string; people: readonly Person[] | undefined; place: string; chosen?: readonly string[]; none: string; /** Said on their name. */ away?: DaysAway; onPick(p: Person): void }) {
  const [find, setFind] = useState("");
  useEffect(() => away?.want?.(), [away?.want]);
  if (!people) return <p class="muted lab-small ask-note" role="status">Reading who is in {place}…</p>;
  if (!people.length) return <p class="muted lab-small ask-note">{none}</p>;
  const { list, more } = shownPeople(people, chosen ?? [], find);
  return <div class="pick">
    {people.length > SHOWN && <Field ariaLabel={`Find a name in ${place}`} placeholder="Find a name" icon="search" value={find} onInput={setFind} />}
    {list.length > 0 && <ChipGroup label={label}>{list.map(p => <Chip key={p.id} pressed={chosen?.includes(p.id)} title={p.name} onClick={() => onPick(p)}>{p.name}{away?.on(p.id, todayHere()) && " · away"}</Chip>)}</ChipGroup>}
    <span class="muted lab-small" role="status">{!list.length ? `Nobody called “${find.trim()}” can be asked.` : more > 0 ? `${more} more. Type a name to find it.` : ""}</span>
  </div>;
}
